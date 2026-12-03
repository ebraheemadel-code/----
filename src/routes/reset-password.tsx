import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/reset-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "استعادة كلمة المرور — نخبة" },
      { name: "description", content: "اختر كلمة مرور جديدة لحسابك في نخبة." },
      { property: "og:title", content: "استعادة كلمة المرور — نخبة" },
      { property: "og:description", content: "تحديث كلمة المرور والعودة إلى سجلاتك الخاصة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setReady(true);
    });
    if (window.location.hash.includes("type=recovery")) setReady(true);
    else {
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session) setReady(true);
        else setError("رابط الاستعادة غير صالح أو منتهي. اطلب رابطاً جديداً.");
      });
    }
    return () => subscription.unsubscribe();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (updateError) {
      setError("تعذّر تحديث كلمة المرور. استخدم 6 أحرف على الأقل وحاول مجدداً.");
      return;
    }
    toast.success("تم تحديث كلمة المرور");
    router.history.push("/records");
  };

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border bg-card p-7 shadow-soft">
        <h1 className="font-display text-2xl">كلمة مرور جديدة</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          اختر كلمة مرور قوية لحماية سجلات المرشحين.
        </p>
        <form className="mt-6 space-y-4" onSubmit={submit}>
          <div className="space-y-2">
            <Label htmlFor="new-password">كلمة المرور الجديدة</Label>
            <Input
              id="new-password"
              type="password"
              dir="ltr"
              className="text-left"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={6}
              required
              autoComplete="new-password"
            />
          </div>
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-destructive bg-destructive/10 p-3 text-sm text-destructive"
            >
              {error}
            </div>
          )}
          <Button className="w-full" type="submit" disabled={!ready || loading}>
            {loading ? "جارٍ الحفظ..." : "حفظ كلمة المرور"}
          </Button>
        </form>
        <Link to="/auth" className="mt-5 inline-block text-sm text-primary hover:underline">
          طلب رابط استعادة جديد
        </Link>
      </section>
    </main>
  );
}
