import crypto from "node:crypto";
import postgres from "postgres";

export const LOCAL_USER_ID_PREFIX = "local-";
const TOKEN_ISSUER = "nukhba-local";
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;
const MIN_PASSWORD_LENGTH = 8;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 10;
const SIGNING_SECRET_KEY = "token_signing_secret";

type LocalUserRecord = {
  id: string;
  email: string;
  fullName: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
};

type LocalUserRow = {
  id: string;
  email: string;
  full_name: string;
  salt: string;
  password_hash: string;
  created_at: Date | string;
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
  __nukhbaLocalAuthSql?: postgres.Sql;
  __nukhbaLocalAuthSecret?: Promise<string> | undefined;
  __nukhbaLocalAuthAttempts?: Map<string, number[]>;
};

function getSql(): postgres.Sql {
  if (!globalForLocalAuth.__nukhbaLocalAuthSql) {
    const connectionString = process.env["POSTGRES_URL"]?.trim();
    if (!connectionString) {
      throw new LocalAuthError("قاعدة بيانات الحسابات غير مهيأة على الخادم (POSTGRES_URL).", 503);
    }
    globalForLocalAuth.__nukhbaLocalAuthSql = postgres(connectionString, {
      ssl: "require",
      max: 5,
      idle_timeout: 20,
      prepare: false,
    });
  }
  return globalForLocalAuth.__nukhbaLocalAuthSql;
}

function rowToUser(row: LocalUserRow): LocalUserRecord {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    salt: row.salt,
    passwordHash: row.password_hash,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

async function findUserByEmail(email: string): Promise<LocalUserRecord | null> {
  const rows = await getSql()<LocalUserRow[]>`
    select id, email, full_name, salt, password_hash, created_at
    from public.nukhba_local_users
    where email = ${email}
    limit 1
  `;
  return rows[0] ? rowToUser(rows[0]) : null;
}

async function loadSigningSecret(): Promise<string> {
  const fromEnv = process.env["NUKHBA_SIGNING_SECRET"]?.trim();
  if (fromEnv) return fromEnv;

  const sql = getSql();
  await sql`
    insert into public.nukhba_local_auth_config (key, value)
    values (${SIGNING_SECRET_KEY}, ${crypto.randomBytes(32).toString("hex")})
    on conflict (key) do nothing
  `;
  const rows = await sql<{ value: string }[]>`
    select value from public.nukhba_local_auth_config where key = ${SIGNING_SECRET_KEY}
  `;
  if (!rows[0]?.value) throw new Error("Missing local auth signing secret");
  return rows[0].value;
}

function getTokenSecret(): Promise<string> {
  if (!globalForLocalAuth.__nukhbaLocalAuthSecret) {
    globalForLocalAuth.__nukhbaLocalAuthSecret = loadSigningSecret().catch((err) => {
      globalForLocalAuth.__nukhbaLocalAuthSecret = undefined;
      throw err;
    });
  }
  return globalForLocalAuth.__nukhbaLocalAuthSecret;
}

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

async function sign(data: string): Promise<string> {
  return crypto.createHmac("sha256", await getTokenSecret()).update(data).digest("base64url");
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

async function issueToken(user: LocalUserRecord): Promise<LocalAuthResult> {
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
    accessToken: `${unsigned}.${await sign(unsigned)}`,
    expiresAt,
    user: { id: user.id, email: user.email, fullName: user.fullName, createdAt: user.createdAt },
  };
}

export async function registerLocalUser(input: {
  email: string;
  password: string;
  fullName?: string | undefined;
}): Promise<LocalAuthResult> {
  const email = normalizeEmail(input.email);
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new LocalAuthError(`كلمة المرور يجب أن تتكوّن من ${MIN_PASSWORD_LENGTH} أحرف على الأقل.`, 400);
  }
  if (isReservedOwnerEmail(email)) {
    throw new LocalAuthError("هذا البريد محجوز لمالك المنصة. يرجى تسجيل الدخول بحساب Google.", 403);
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const id = `${LOCAL_USER_ID_PREFIX}${crypto.randomUUID()}`;
  const fullName = input.fullName?.trim() || email.split("@")[0] || "مستخدم نخبة";
  const passwordHash = hashPassword(input.password, salt);

  const rows = await getSql()<LocalUserRow[]>`
    insert into public.nukhba_local_users (id, email, full_name, salt, password_hash)
    values (${id}, ${email}, ${fullName}, ${salt}, ${passwordHash})
    on conflict (email) do nothing
    returning id, email, full_name, salt, password_hash, created_at
  `;
  if (!rows[0]) {
    throw new LocalAuthError("هذا البريد الإلكتروني مسجّل بالفعل. سجّل الدخول بكلمة المرور.", 409);
  }
  return issueToken(rowToUser(rows[0]));
}

export async function authenticateLocalUser(input: { email: string; password: string }): Promise<LocalAuthResult> {
  const user = await findUserByEmail(normalizeEmail(input.email));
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

export async function verifyLocalAccessToken(token: string): Promise<LocalTokenClaims | null> {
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
  if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) return null;

  const expected = Buffer.from(await sign(`${parts[0]}.${parts[1]}`), "utf8");
  const actual = Buffer.from(parts[2], "utf8");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;

  const user = await findUserByEmail(normalizeEmail(claims.email ?? ""));
  if (!user || user.id !== claims.sub) return null;
  return claims;
}
