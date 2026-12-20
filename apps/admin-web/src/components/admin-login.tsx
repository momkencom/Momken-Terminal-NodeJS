"use client";

import { useState } from "react";
import { Globe2, Loader2, Moon, Shield, Sun } from "lucide-react";
import { adminCopy } from "@/lib/admin-i18n";
import type { AdminLocale, AdminUserSession } from "@/lib/admin-types";

export function AdminLogin({
  locale,
  dark,
  onToggleLocale,
  onToggleTheme,
  onSuccess,
}: {
  locale: AdminLocale;
  dark: boolean;
  onToggleLocale: () => void;
  onToggleTheme: () => void;
  onSuccess: (user: AdminUserSession) => void;
}) {
  const t = adminCopy[locale];
  const ar = locale === "ar";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      if (!res.ok) throw new Error(data?.message || data?.error || `HTTP ${res.status}`);
      const meRes = await fetch("/api/v1/auth/me", { cache: "no-store" });
      const me = await meRes.json();
      onSuccess({ id: me.id, name: me.name, email: me.email, role: me.role });
    } catch (err) {
      setError(err instanceof Error ? err.message : ar ? "فشل تسجيل الدخول" : "Sign-in failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoAdmin() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/demo-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account: "admin" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || data?.error || `HTTP ${res.status}`);
      onSuccess({
        id: data.id,
        name: data.name,
        email: data.email,
        role: data.role || "admin",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : ar ? "تعذر الدخول التجريبي" : "Demo sign-in failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div dir={ar ? "rtl" : "ltr"} className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
      <div className="mb-6 flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleLocale}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Globe2 className="size-3.5" />
          {t.langToggle}
        </button>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={t.themeToggle}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
        </button>
      </div>

      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-6 flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
            <Shield className="size-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {t.loginTitle}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t.brand}</p>
          </div>
        </div>
        <p className="mb-6 text-sm text-slate-600 dark:text-slate-400">{t.loginDesc}</p>

        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="admin-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.email}
            </label>
            <input
              id="admin-email"
              type="email"
              required
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-300"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="admin-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.password}
            </label>
            <input
              id="admin-password"
              type="password"
              required
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-slate-300"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            {submitting && <Loader2 className="size-4 animate-spin" />}
            {t.signIn}
          </button>
        </form>

        <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
          <button
            type="button"
            disabled={submitting}
            onClick={handleDemoAdmin}
            className="w-full rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {t.demoAdmin}
          </button>
        </div>
      </div>
    </div>
  );
}
