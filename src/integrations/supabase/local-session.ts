import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js";

const STORAGE_KEY = "nukhba_local_auth_session";
export const LOCAL_AUTH_PROVIDER = "nukhba-local";

type LocalAuthResponse = {
  accessToken: string;
  expiresAt: number;
  user: { id: string; email: string; fullName: string; createdAt: string };
};

type Listener = (event: AuthChangeEvent, session: Session | null) => void;
const listeners = new Set<Listener>();

function buildSession(res: LocalAuthResponse): Session {
  const user: User = {
    id: res.user.id,
    aud: "authenticated",
    email: res.user.email,
    created_at: res.user.createdAt,
    app_metadata: { provider: LOCAL_AUTH_PROVIDER, providers: [LOCAL_AUTH_PROVIDER] },
    user_metadata: { full_name: res.user.fullName },
  };
  return {
    access_token: res.accessToken,
    refresh_token: "",
    token_type: "bearer",
    expires_at: res.expiresAt,
    expires_in: Math.max(0, res.expiresAt - Math.floor(Date.now() / 1000)),
    user,
  };
}

export function isLocalAuthUser(user: User | null | undefined): boolean {
  return user?.app_metadata?.["provider"] === LOCAL_AUTH_PROVIDER;
}

export function readLocalSession(): Session | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as Session;
    if (!session.expires_at || session.expires_at * 1000 < Date.now()) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

function notify(event: AuthChangeEvent, session: Session | null) {
  for (const listener of listeners) {
    try {
      listener(event, session);
    } catch {
      // A failing listener must not block the others
    }
  }
}

export function onLocalAuthStateChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function clearLocalSession(): boolean {
  if (typeof window === "undefined") return false;
  const hadSession = localStorage.getItem(STORAGE_KEY) !== null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Blocked storage: nothing to clear
  }
  if (hadSession) notify("SIGNED_OUT", null);
  return hadSession;
}

export async function localPasswordAuth(params: {
  action: "signin" | "signup";
  email: string;
  password: string;
  fullName?: string | undefined;
}): Promise<{ session: Session | null; user: User | null; error: Error | null }> {
  try {
    const response = await fetch("/api/auth/local", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    const payload = (await response.json().catch(() => ({}))) as Partial<LocalAuthResponse> & {
      error?: string;
    };
    if (!response.ok || !payload.accessToken || !payload.user || !payload.expiresAt) {
      return { session: null, user: null, error: new Error(payload.error || "تعذّر تسجيل الدخول.") };
    }
    const session = buildSession(payload as LocalAuthResponse);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    notify("SIGNED_IN", session);
    return { session, user: session.user, error: null };
  } catch (err) {
    return {
      session: null,
      user: null,
      error: err instanceof Error ? err : new Error("تعذّر الاتصال بالخادم."),
    };
  }
}
