import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, ExternalLink, KeyRound, Mail, ShieldCheck, UserRound } from "lucide-react";
import { toast } from "sonner";
import assistantMark from "@/assets/nukhba-assistant.svg";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { createMockJwt } from "@/integrations/supabase/mock";
import { lovable } from "@/integrations/lovable/index";
import { rememberAuthDestination } from "@/lib/auth-navigation";
import { upsertUserProfileFromUser } from "@/lib/supabase-profile-sync";

function isSupabaseConfiguredInBrowser(): boolean {
  return Boolean(
    import.meta.env["VITE_SUPABASE_URL"] && import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
  );
}

function isEmbeddedInIframe(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function getOAuthPopupFeatures(): string {
  const width = Math.min(540, Math.max(420, Math.round(window.screen.width * 0.42)));
  const height = Math.min(680, Math.max(520, Math.round(window.screen.height * 0.72)));
  const left = Math.round((window.screen.width - width) / 2);
  const top = Math.round((window.screen.height - height) / 2);
  return `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;
}

function parseCooldownSeconds(message: string): number | null {
  const match = message.match(/after\s+(\d+)\s+second/i);
  if (!match?.[1]) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function extractRawErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return String(err);
}

function translateEmailAuthError(
  raw: string,
  mode: "signin" | "signup",
): { message: string; cooldownSeconds?: number; switchToSignin?: boolean } {
  const cooldown = parseCooldownSeconds(raw);
  if (cooldown !== null) {
    return {
      cooldownSeconds: cooldown,
      message: `لأسباب أمنية، يرجى الانتظار ${cooldown} ثانية قبل إرسال طلب جديد، أو سجّل الدخول مباشرة إذا تم إنشاء الحساب مسبقاً.`,
    };
  }

  if (/rate limit|too many requests|over_email_send_rate_limit/i.test(raw)) {
    return {
      cooldownSeconds: 60,
      message: "تم تجاوز الحد المسموح للطلبات المتتالية. يرجى الانتظار دقيقة ثم المحاولة مجدداً.",
    };
  }

  if (/user already registered|already been registered|already exists/i.test(raw)) {
    return {
      switchToSignin: true,
      message:
        "هذا البريد الإلكتروني مسجّل بالفعل. تم تحويلك إلى «تسجيل الدخول» — أدخل كلمة المرور للدخول.",
    };
  }

  if (/email not confirmed/i.test(raw)) {
    return {
      message:
        "يرجى تأكيد بريدك الإلكتروني أولاً عبر رابط التفعيل المرسل إليك، ثم أعد تسجيل الدخول.",
    };
  }

  if (/invalid login credentials/i.test(raw)) {
    return {
      message: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    };
  }

  if (/password.*at least|weak_password|password should be/i.test(raw)) {
    return {
      message: "كلمة المرور يجب أن تتكوّن من 6 أحرف على الأقل وتكون أكثر قوة.",
    };
  }

  if (/[\u0600-\u06FF]/.test(raw)) {
    return {
      message: raw,
      switchToSignin: /مسجّل بالفعل/.test(raw),
      ...(/محاولات كثيرة/.test(raw) ? { cooldownSeconds: 60 } : {}),
    };
  }

  return {
    message:
      mode === "signin" ? "تعذّر تسجيل الدخول بالبريد وكلمة المرور." : "تعذّر إنشاء الحساب الجديد.",
  };
}

function translateGoogleAuthError(rawMessage: string): string {
  if (/cancel|closed/i.test(rawMessage)) {
    return "تم إغلاق نافذة تسجيل الدخول بحساب Google قبل إتمام العملية.";
  }
  if (/unsupported provider|provider is not enabled/i.test(rawMessage)) {
    return "موفّر Google غير مفعّل في إعدادات Supabase Auth.";
  }
  if (/popup|blocked/i.test(rawMessage)) {
    return "قام المتصفح بحظر نافذة تسجيل الدخول المنبثقة. استخدم زر الفتح المباشر أدناه.";
  }
  return "تعذّر إتمام تسجيل الدخول بحساب Google.";
}

export function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[18px] shrink-0">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75z"
      />
    </svg>
  );
}

type GoogleAuthGateProps = {
  destination?: string;
  initialError?: string | null;
  initialRawError?: string | null;
  onAuthenticated?: () => void | Promise<void>;
};

const PREVIEW_GOOGLE_ACCOUNTS = [
  {
    id: "google-owner-account",
    email: "ebraheemadelkopati@gmail.com",
    fullName: "إبراهيم عادل (مالك الشركة)",
    label: "حساب مالك الشركة (Google)",
    hint: "ebraheemadelkopati@gmail.com",
  },
  {
    id: "google-visitor-account",
    email: "visitor.outside@gmail.com",
    fullName: "زائر خارجي",
    label: "حساب زائر خارجي (Google)",
    hint: "visitor.outside@gmail.com",
  },
] as const;

export function GoogleAuthGate({
  destination = "/",
  initialError = null,
  initialRawError = null,
  onAuthenticated,
}: GoogleAuthGateProps) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [previewGoogleEmail, setPreviewGoogleEmail] = useState<string>(
    PREVIEW_GOOGLE_ACCOUNTS[0].email,
  );
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [rawError, setRawError] = useState<string | null>(initialRawError);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(0);
  const [oauthFallbackUrl, setOauthFallbackUrl] = useState<string | null>(null);
  const popupCleanupRef = useRef<(() => void) | null>(null);
  const supabaseConfigured = isSupabaseConfiguredInBrowser();

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    return () => {
      popupCleanupRef.current?.();
      popupCleanupRef.current = null;
    };
  }, []);

  const clearErrors = () => {
    setError(null);
    setRawError(null);
    setNotice(null);
  };

  const attachPopupOAuthListeners = (popup: Window | null) => {
    popupCleanupRef.current?.();

    let settled = false;
    let pollTimer: number | null = null;
    let closeCheckTimer: number | null = null;
    let channel: BroadcastChannel | null = null;

    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (closeCheckTimer !== null) window.clearTimeout(closeCheckTimer);
      try {
        channel?.close();
      } catch {
        // Ignore BroadcastChannel cleanup errors
      }
      popupCleanupRef.current = null;
    };

    const completeWithTokens = async (tokens: { access_token: string; refresh_token: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        const { data: sessionData, error: sessionErr } = await supabase.auth.setSession(tokens);
        if (sessionErr) throw sessionErr;
        await upsertUserProfileFromUser(sessionData.session?.user);
        setOauthFallbackUrl(null);
        clearErrors();
        toast.success("تم تسجيل الدخول بحساب Google بنجاح");
        await onAuthenticated?.();
      } catch (err) {
        console.error("[Nukhba Google Auth Callback Finalize Error]", err);
        setError("تعذّر تفعيل جلسة Google بعد العودة.");
        setRawError(extractRawErrorMessage(err));
      } finally {
        setLoading(null);
      }
    };

    const failWithRawError = (raw: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      console.error("[Nukhba Google Auth Error]", raw);
      setError(translateGoogleAuthError(raw));
      setRawError(raw);
      setLoading(null);
    };

    const handlePayload = (data: unknown) => {
      if (!data || typeof data !== "object") return;
      const msg = data as {
        type?: string;
        access_token?: string;
        refresh_token?: string;
        error?: string;
      };
      if (msg.type === "nukhba-oauth-complete" && msg.access_token && msg.refresh_token) {
        void completeWithTokens({
          access_token: msg.access_token,
          refresh_token: msg.refresh_token,
        });
      } else if (msg.type === "nukhba-oauth-error") {
        failWithRawError(msg.error || "Google OAuth callback error");
      }
    };

    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin) return;
      handlePayload(event.data);
    };
    window.addEventListener("message", onMessage);

    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel("nukhba-auth");
        channel.onmessage = (event) => handlePayload(event.data);
      } catch {
        // Ignore BroadcastChannel unavailability
      }
    }

    if (popup) {
      pollTimer = window.setInterval(() => {
        if (!popup.closed || settled) return;
        if (pollTimer !== null) window.clearInterval(pollTimer);
        closeCheckTimer = window.setTimeout(() => {
          if (settled) return;
          void supabase.auth.getSession().then(async ({ data }) => {
            if (settled) return;
            if (data.session) {
              settled = true;
              cleanup();
              await upsertUserProfileFromUser(data.session.user);
              setOauthFallbackUrl(null);
              clearErrors();
              toast.success("تم تسجيل الدخول بحساب Google بنجاح");
              await onAuthenticated?.();
              setLoading(null);
            } else {
              failWithRawError("Sign in window was closed before authentication completed");
            }
          });
        }, 300);
      }, 400);
    }

    popupCleanupRef.current = cleanup;
  };

  const handleGoogleSignIn = async (overrideAccount?: {
    id: string;
    email: string;
    fullName: string;
  }) => {
    clearErrors();
    setOauthFallbackUrl(null);
    setLoading("google");
    rememberAuthDestination(destination);

    try {
      if (!supabaseConfigured) {
        const chosenEmail = (overrideAccount?.email || previewGoogleEmail).trim().toLowerCase();
        const preset = PREVIEW_GOOGLE_ACCOUNTS.find((a) => a.email === chosenEmail);
        const sub =
          overrideAccount?.id ??
          preset?.id ??
          `google-${chosenEmail.replace(/[^a-z0-9]/g, "-").slice(0, 24)}`;
        const name =
          overrideAccount?.fullName ??
          preset?.fullName ??
          (chosenEmail.split("@")[0] || "مستخدم Google");

        const { data: sessionData, error: sessionErr } = await supabase.auth.setSession({
          access_token: createMockJwt({
            sub,
            email: chosenEmail,
            fullName: name,
          }),
          refresh_token: `mock-google-refresh-${sub}`,
        });
        if (sessionErr) throw sessionErr;
        await upsertUserProfileFromUser(sessionData.session?.user);
        toast.success(`تم تسجيل الدخول بحساب Google (${chosenEmail})`);
        await onAuthenticated?.();
        setLoading(null);
        return;
      }

      const result = await lovable.auth.signInWithOAuth("google", {
        redirect_uri: `${window.location.origin}/auth/callback`,
      });
      if (result.error) throw result.error;
      if (result.redirected) return;
      await upsertUserProfileFromUser((await supabase.auth.getSession()).data.session?.user);
      await onAuthenticated?.();
      setLoading(null);
    } catch (err) {
      console.error("[Nukhba Google Auth Error]", err);
      const raw = extractRawErrorMessage(err);
      setError(translateGoogleAuthError(raw));
      setRawError(raw);
      setLoading(null);
    }
  };

  const submitEmail = async (event: FormEvent) => {
    event.preventDefault();
    if (cooldownSeconds > 0) return;

    clearErrors();
    setLoading("email");
    rememberAuthDestination(destination);
    try {
      if (mode === "signin") {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (signInError) throw signInError;
        toast.success("تم تسجيل الدخول بنجاح");
        await onAuthenticated?.();
      } else {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName },
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (signUpError) throw signUpError;
        if (!data.session) throw new Error("تعذّر إنشاء الحساب الجديد.");
        toast.success("تم إنشاء حسابك وتسجيل دخولك بنجاح");
        await onAuthenticated?.();
      }
    } catch (err) {
      console.error("[Nukhba Email Auth Error]", err);
      const raw = extractRawErrorMessage(err);
      const translated = translateEmailAuthError(raw, mode);
      if (translated.cooldownSeconds) {
        setCooldownSeconds(translated.cooldownSeconds);
      }
      if (translated.switchToSignin) {
        setMode("signin");
      }
      setError(translated.message);
      setRawError(raw);
    } finally {
      setLoading(null);
    }
  };

  const handleForgotPassword = async () => {
    clearErrors();
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      const msg = "أدخل بريدك الإلكتروني أولاً ثم اضغط «نسيت كلمة المرور».";
      setError(msg);
      return;
    }

    setLoading("reset");
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/auth/reset`,
      });
      if (resetError) throw resetError;
      setNotice("تم إرسال رابط استعادة كلمة المرور إلى بريدك الإلكتروني.");
      toast.success("تم إرسال رابط استعادة كلمة المرور");
    } catch (err) {
      console.error("[Nukhba Password Reset Error]", err);
      const raw = extractRawErrorMessage(err);
      const cooldown = parseCooldownSeconds(raw);
      if (cooldown !== null) {
        setCooldownSeconds(cooldown);
      }
      setError("تعذّر إرسال رابط استعادة كلمة المرور.");
      setRawError(raw);
    } finally {
      setLoading(null);
    }
  };

  return (
    <main className="min-h-screen bg-background pb-16" dir="rtl">
      <header className="bg-hero text-primary-foreground">
        <div className="mx-auto max-w-4xl px-5 py-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-4xl font-bold leading-relaxed tracking-normal">نخبة</h1>
              <p className="mt-2 text-sm opacity-90">
                منصة فرز السير الذاتية وتأهيل الموظفين الجدد بالذكاء الاصطناعي
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-xl bg-primary-foreground/10 px-4 py-2 text-xs">
              <ShieldCheck className="size-4" />
              دخول محمي ومقيّد بصلاحيات الشركة
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto -mt-6 max-w-lg px-5">
        <section className="space-y-5 rounded-2xl border bg-card p-6 shadow-soft sm:p-8">
          <div className="flex items-start gap-3">
            <img src={assistantMark} alt="نخبة" className="size-12 shrink-0 rounded-2xl" />
            <div>
              <h2 className="font-display text-xl font-bold leading-relaxed tracking-normal sm:text-2xl">
                تسجيل الدخول إلى نخبة
              </h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                للوصول إلى مساحة عمل الشركة، السير الذاتية، أو إدارة السياسات يرجى تسجيل الدخول
                بحسابك.
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            size="lg"
            className="w-full border-[#747775] bg-[#FFFFFF] font-medium text-[#1F1F1F] hover:bg-[#F2F2F2]"
            onClick={() => void handleGoogleSignIn()}
            disabled={loading !== null}
          >
            <GoogleMark />
            {loading === "google"
              ? "جارٍ تسجيل الدخول بحساب Google..."
              : "تسجيل الدخول بحساب Google"}
          </Button>

          {oauthFallbackUrl && (
            <Button asChild variant="secondary" size="sm" className="w-full">
              <a href={oauthFallbackUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" />
                فتح تسجيل الدخول بحساب Google في نافذة جديدة
              </a>
            </Button>
          )}

          {!supabaseConfigured && (
            <div className="space-y-2.5 rounded-xl border border-dashed bg-muted/40 p-3.5">
              <p className="text-xs font-semibold text-foreground">
                حسابات Google التجريبية للمعاينة (مالك الشركة مقابل زائر خارجي):
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {PREVIEW_GOOGLE_ACCOUNTS.map((acct) => (
                  <Button
                    key={acct.id}
                    type="button"
                    variant={previewGoogleEmail === acct.email ? "secondary" : "outline"}
                    size="sm"
                    disabled={loading !== null}
                    onClick={() => {
                      setPreviewGoogleEmail(acct.email);
                      void handleGoogleSignIn(acct);
                    }}
                    className="h-auto justify-start py-2 text-right"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold">{acct.label}</div>
                      <div className="truncate text-[10px] text-muted-foreground" dir="ltr">
                        {acct.hint}
                      </div>
                    </div>
                  </Button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            أو بالبريد الإلكتروني وكلمة المرور
            <span className="h-px flex-1 bg-border" />
          </div>

          <div role="tablist" aria-label="نوع الدخول" className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
            {(
              [
                { id: "signin", label: "تسجيل الدخول" },
                { id: "signup", label: "إنشاء حساب جديد" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={mode === tab.id}
                onClick={() => {
                  setMode(tab.id);
                  clearErrors();
                }}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  mode === tab.id
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <form onSubmit={submitEmail} className="flex flex-col gap-4" noValidate={false}>
            {mode === "signup" && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="auth-full-name">الاسم الكامل</Label>
                <div className="relative">
                  <UserRound className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="auth-full-name"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="مثال: سارة العتيبي"
                    className="pr-9"
                    maxLength={120}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="auth-email">البريد الإلكتروني</Label>
              <div className="relative">
                <Mail className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="auth-email"
                  type="email"
                  dir="ltr"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="pr-9 text-left"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="auth-password">كلمة المرور</Label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="auth-password"
                  type="password"
                  dir="ltr"
                  required
                  minLength={mode === "signup" ? 8 : 1}
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pr-9 text-left"
                />
              </div>
              {mode === "signup" && (
                <p className="text-xs text-muted-foreground">8 أحرف على الأقل. لا يلزم تأكيد البريد — تدخل مباشرة بعد الإنشاء.</p>
              )}
            </div>

            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={loading !== null || cooldownSeconds > 0}
            >
              {loading === "email"
                ? mode === "signin"
                  ? "جارٍ تسجيل الدخول..."
                  : "جارٍ إنشاء الحساب..."
                : cooldownSeconds > 0
                  ? `يرجى الانتظار ${cooldownSeconds} ثانية`
                  : mode === "signin"
                    ? "تسجيل الدخول"
                    : "إنشاء الحساب والدخول"}
            </Button>
          </form>

          {notice && (
            <p role="status" className="rounded-lg border bg-muted/50 p-3 text-sm text-foreground">
              {notice}
            </p>
          )}

            {(error || rawError) && (
              <div
                role="alert"
                className="space-y-1.5 rounded-lg border border-destructive bg-destructive/10 p-3.5 text-sm text-destructive"
              >
                <div className="flex items-start gap-2 font-medium">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>{error ?? rawError}</span>
                </div>
                {rawError && rawError !== error && (
                  <p
                    dir="ltr"
                    className="rounded border border-destructive/30 bg-background/70 px-2.5 py-1.5 text-left font-mono text-xs text-destructive"
                  >
                    {rawError}
                  </p>
                )}
              </div>
            )}
        </section>
      </div>
    </main>
  );
}
