"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Languages, Lock, Moon, ShieldCheck, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useAdmin } from "@/components/providers";
import { isAdminRole } from "@/lib/format";
import { useHydrated } from "@/lib/use-hydrated";

export default function AdminLoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { ar, toggleLocale, session, authLoading, refreshAuth } = useAdmin();
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useHydrated();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);

  useEffect(() => {
    fetch("/api/v1/auth/setup/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.setup_required) setSetupRequired(true);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!authLoading && session && isAdminRole(session.role)) {
      const nextRaw = searchParams?.get("next") || "/";
      const safeNext = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/";
      router.replace(safeNext);
    }
  }, [authLoading, session, router, searchParams]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          data?.message ||
            (ar ? "بيانات الدخول غير صحيحة." : "Invalid email or password."),
        );
        return;
      }
      const user = await refreshAuth();
      if (!user || !isAdminRole(user.role)) {
        setError(
          ar
            ? "هذا الحساب لا يملك صلاحية admin أو super_admin."
            : "This account does not have admin or super_admin privileges.",
        );
        return;
      }
      const nextRaw = searchParams?.get("next") || "/";
      const safeNext = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/";
      router.replace(safeNext);
    } catch {
      setError(ar ? "تعذّر الاتصال بالخادم." : "Unable to reach the server.");
    } finally {
      setSubmitting(false);
    }
  }

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <header className="flex h-14 items-center justify-between px-4 sm:px-6">
        <span className="inline-flex items-center gap-2 text-sm font-semibold">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <ShieldCheck className="size-4" />
          </span>
          <span>{ar ? "ممكن · الإدارة العليا" : "Momken Super Admin"}</span>
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleLocale}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground sm:min-h-[36px]"
          >
            <Languages className="size-3.5" />
            {ar ? "EN" : "عربي"}
          </button>
          <button
            type="button"
            onClick={() => setTheme(isDark ? "light" : "dark")}
            aria-label={ar ? "تبديل المظهر" : "Toggle color theme"}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-muted hover:text-foreground sm:min-h-[36px] sm:min-w-[36px]"
          >
            {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm space-y-6">
          <div className="space-y-2 text-center">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {ar ? "تسجيل دخول المشرف" : "Administrator sign in"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {ar
                ? "إدارة مركزية للمستخدمين والصلاحيات والبنية التحتية والسياسات."
                : "Central management for users, access policies, infrastructure, and audits."}
            </p>
          </div>

          {setupRequired && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
              {ar
                ? "لم يتم إنشاء حساب المشرف الأول بعد. أكمل الإعداد الأولي من تطبيق الويب (/setup) ثم عد لتسجيل الدخول."
                : "Initial administrator setup has not been completed yet. Finish setup in the main web app (/setup) first."}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="space-y-4 rounded-2xl border border-border bg-card p-6"
          >
            <div className="space-y-1.5">
              <label htmlFor="admin-email" className="block text-xs font-medium text-foreground">
                {ar ? "البريد الإلكتروني" : "Email address"}
              </label>
              <input
                id="admin-email"
                type="email"
                required
                autoComplete="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@example.com"
                className="min-h-[44px] w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition-colors focus:border-foreground focus:ring-2 focus:ring-ring/30"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="admin-password" className="block text-xs font-medium text-foreground">
                {ar ? "كلمة المرور" : "Password"}
              </label>
              <input
                id="admin-password"
                type="password"
                required
                autoComplete="current-password"
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••"
                className="min-h-[44px] w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition-colors focus:border-foreground focus:ring-2 focus:ring-ring/30"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              <Lock className="size-4" />
              {submitting
                ? ar
                  ? "جارٍ التحقق..."
                  : "Signing in..."
                : ar
                  ? "دخول إلى لوحة الإدارة"
                  : "Sign in to console"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
