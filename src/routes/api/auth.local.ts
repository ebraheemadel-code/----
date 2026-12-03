import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const bodySchema = z.object({
  action: z.enum(["signin", "signup"]),
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
  fullName: z.string().trim().max(120).optional(),
});

const responseHeaders = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export const Route = createFileRoute("/api/auth/local")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await import("@/lib/local-auth.server");

        let body: z.infer<typeof bodySchema>;
        try {
          body = bodySchema.parse(await request.json());
        } catch {
          return Response.json(
            { error: "يرجى إدخال بريد إلكتروني صالح وكلمة مرور." },
            { status: 400, headers: responseHeaders },
          );
        }

        try {
          const clientIp =
            request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
          auth.assertWithinRateLimit(`${clientIp}:${body.email.toLowerCase()}`);

          const result =
            body.action === "signup"
              ? await auth.registerLocalUser(body)
              : await auth.authenticateLocalUser(body);
          return Response.json(result, { headers: responseHeaders });
        } catch (err) {
          if (err instanceof auth.LocalAuthError) {
            return Response.json({ error: err.message }, { status: err.status, headers: responseHeaders });
          }
          console.error("[Nukhba Local Auth Error]", err);
          return Response.json(
            { error: "حدث خطأ غير متوقع أثناء تسجيل الدخول." },
            { status: 500, headers: responseHeaders },
          );
        }
      },
    },
  },
});
