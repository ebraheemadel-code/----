import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const LOCAL_USER_ID_PREFIX = "local-";
const TOKEN_ISSUER = "nukhba-local";
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;
const MIN_PASSWORD_LENGTH = 8;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 10;

type LocalUserRecord = {
  id: string;
  email: string;
  fullName: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
};

type LocalAuthStore = {
  secret: string;
  users: Record<string, LocalUserRecord>;
};

export type LocalAuthResult = {
  accessToken: string;
  expiresAt: number;
  user: { id: string; email: string; fullName: string; createdAt: string };
};

export class LocalAuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const globalForLocalAuth = globalThis as unknown as {
  __nukhbaLocalAuthStore?: LocalAuthStore;
  __nukhbaLocalAuthAttempts?: Map<string, number[]>;
};

function candidateStorePaths(): string[] {
  const fileName = "nukhba-local-auth.json";
  const fromEnv = process.env["NUKHBA_LOCAL_AUTH_FILE"]?.trim();
  return [
    ...(fromEnv ? [fromEnv] : []),
    path.join(process.cwd(), ".data", fileName),
    path.join(os.tmpdir(), fileName),
  ];
}

function readStoreFromDisk(): LocalAuthStore | null {
  for (const filePath of candidateStorePaths()) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<LocalAuthStore>;
      if (typeof parsed.secret === "string" && parsed.users && typeof parsed.users === "object") {
        return { secret: parsed.secret, users: parsed.users };
      }
    } catch {
      // Missing or unreadable file: try the next location
    }
  }
  return null;
}

function persistStore(store: LocalAuthStore): void {
  for (const filePath of candidateStorePaths()) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(store), { encoding: "utf8", mode: 0o600 });
      return;
    } catch {
      // Read-only filesystem: try the next location, otherwise keep in memory
    }
  }
}

function getStore(): LocalAuthStore {
  if (!globalForLocalAuth.__nukhbaLocalAuthStore) {
    globalForLocalAuth.__nukhbaLocalAuthStore = readStoreFromDisk() ?? {
      secret: crypto.randomBytes(32).toString("hex"),
      users: {},
    };
    persistStore(globalForLocalAuth.__nukhbaLocalAuthStore);
  }
  return globalForLocalAuth.__nukhbaLocalAuthStore;
}

function getTokenSecret(): string {
  return process.env["NUKHBA_SIGNING_SECRET"]?.trim() || getStore().secret;
}

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function sign(data: string): string {
  return crypto.createHmac("sha256", getTokenSecret()).update(data).digest("base64url");
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isReservedOwnerEmail(email: string): boolean {
  const owners = ["ebraheemadelkopati@gmail.com", process.env["NUKHBA_OWNER_EMAIL"]?.trim().toLowerCase()];
  return owners.includes(email);
}

export function assertWithinRateLimit(key: string): void {
  const attempts = (globalForLocalAuth.__nukhbaLocalAuthAttempts ??= new Map());
  const now = Date.now();
  const recent = (attempts.get(key) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_ATTEMPTS) {
    throw new LocalAuthError("محاولات كثيرة متتالية. يرجى الانتظار بضع دقائق ثم المحاولة مجدداً.", 429);
  }
  recent.push(now);
  attempts.set(key, recent);
}

function issueToken(user: LocalUserRecord): LocalAuthResult {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + TOKEN_TTL_SECONDS;
  const header = base64UrlJson({ alg: "HS256", typ: "JWT", kid: TOKEN_ISSUER });
  const payload = base64UrlJson({
    iss: TOKEN_ISSUER,
    sub: user.id,
    aud: "authenticated",
    role: "authenticated",
    email: user.email,
    full_name: user.fullName,
    iat: now,
    exp: expiresAt,
  });
  const unsigned = `${header}.${payload}`;
  return {
    accessToken: `${unsigned}.${sign(unsigned)}`,
    expiresAt,
    user: { id: user.id, email: user.email, fullName: user.fullName, createdAt: user.createdAt },
  };
}

export function registerLocalUser(input: {
  email: string;
  password: string;
  fullName?: string | undefined;
}): LocalAuthResult {
  const email = normalizeEmail(input.email);
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new LocalAuthError(`كلمة المرور يجب أن تتكوّن من ${MIN_PASSWORD_LENGTH} أحرف على الأقل.`, 400);
  }
  if (isReservedOwnerEmail(email)) {
    throw new LocalAuthError("هذا البريد محجوز لمالك المنصة. يرجى تسجيل الدخول بحساب Google.", 403);
  }

  const store = getStore();
  if (store.users[email]) {
    throw new LocalAuthError("هذا البريد الإلكتروني مسجّل بالفعل. سجّل الدخول بكلمة المرور.", 409);
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const user: LocalUserRecord = {
    id: `${LOCAL_USER_ID_PREFIX}${crypto.randomUUID()}`,
    email,
    fullName: input.fullName?.trim() || email.split("@")[0] || "مستخدم نخبة",
    salt,
    passwordHash: hashPassword(input.password, salt),
    createdAt: new Date().toISOString(),
  };
  store.users[email] = user;
  persistStore(store);
  return issueToken(user);
}

export function authenticateLocalUser(input: { email: string; password: string }): LocalAuthResult {
  const user = getStore().users[normalizeEmail(input.email)];
  const candidate = hashPassword(input.password, user?.salt ?? "no-user-salt");
  const expected = Buffer.from(user?.passwordHash ?? "0".repeat(128), "hex");
  const matches = crypto.timingSafeEqual(Buffer.from(candidate, "hex"), expected);
  if (!user || !matches) {
    throw new LocalAuthError("البريد الإلكتروني أو كلمة المرور غير صحيحة.", 401);
  }
  return issueToken(user);
}

export type LocalTokenClaims = {
  sub: string;
  email: string;
  full_name: string;
  iss: string;
  aud: string;
  role: string;
  iat: number;
  exp: number;
};

export function verifyLocalAccessToken(token: string): LocalTokenClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;

  let claims: LocalTokenClaims;
  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as { kid?: string };
    if (header.kid !== TOKEN_ISSUER) return null;
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as LocalTokenClaims;
  } catch {
    return null;
  }
  if (claims.iss !== TOKEN_ISSUER || !claims.sub?.startsWith(LOCAL_USER_ID_PREFIX)) return null;

  const expected = Buffer.from(sign(`${parts[0]}.${parts[1]}`), "utf8");
  const actual = Buffer.from(parts[2], "utf8");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) return null;

  const user = getStore().users[normalizeEmail(claims.email ?? "")];
  if (!user || user.id !== claims.sub) return null;
  return claims;
}
