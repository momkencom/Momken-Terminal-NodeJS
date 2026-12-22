"use client";

import { type FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import {
  Eye,
  EyeOff,
  Globe2,
  Moon,
  ShieldCheck,
  Sun,
  TerminalSquare,
} from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { useAppConfig } from "@/components/app-config-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { getPostLoginDestination } from "@/lib/post-login-navigation";
import { useLocale } from "@/lib/preferences";
import { shouldShowSunIcon, useHydrated } from "@/lib/theme-hydration";

const copy = {
  ar: {
    subtitle: "مساحة عمل لإدارة الأجهزة عبر Connector Agent، والمراقبة، وبوابة MCP.",
    meta: "تشفير وحماية · OAuth 2.1 · MCP",
    checkingSetup: "جارٍ التحقق من حالة النظام…",
    email: "البريد الإلكتروني",
    password: "كلمة المرور",
    passwordHint: "استخدم البريد وكلمة المرور المرتبطين بحسابك.",
    showPassword: "إظهار كلمة المرور",
    hidePassword: "إخفاء كلمة المرور",
    loginError: "تعذر تسجيل الدخول",
    loginSuccess: "تم تسجيل الدخول بنجاح",
    submitting: "جارٍ التحقق…",
    submit: "تسجيل الدخول",
    footerNote: "جلسة آمنة · بيانات اعتماد مشفّرة · وصول محكوم الصلاحيات",
    registerPrompt: "ليس لديك حساب؟ إنشاء حساب جديد",
    languageToggle: "English",
    themeToggle: "تغيير المظهر",
  },
  en: {
    subtitle:
      "Infrastructure workspace for Connector Agent devices, monitoring, jobs, and MCP.",
    meta: "Encrypted Vault · OAuth 2.1 · MCP",
    checkingSetup: "Checking workspace status…",
    email: "Email address",
    password: "Password",
    passwordHint: "Sign in with the email and password linked to your account.",
    showPassword: "Show password",
    hidePassword: "Hide password",
    loginError: "Sign in failed",
    loginSuccess: "Signed in successfully",
    submitting: "Verifying…",
    submit: "Sign in",
    footerNote: "Zero-trust session · Encrypted credentials · Scoped access",
    registerPrompt: "Need an account? Create one",
    languageToggle: "العربية",
    themeToggle: "Toggle theme",
  },
} as const;

export default function LoginPage() {
  const { locale, isRTL, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const themeMounted = useHydrated();
  const appConfig = useAppConfig();
  const t = copy[locale];

  const [checkingSetup, setCheckingSetup] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [registrationEnabled, setRegistrationEnabled] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkState() {
      try {
        const setupRes = await fetch("/api/v1/auth/setup/status", {
          cache: "no-store",
        });
        if (setupRes.ok) {
          const status = (await setupRes.json()) as {
            setup_required?: boolean;
          };
          if (active && status?.setup_required === true) {
            window.location.replace("/setup");
            return;
          }
        }
      } catch {
        // Fall through to normal sign-in view if check fails temporarily
      }

      if (!active) return;
      setCheckingSetup(false);

      fetch("/api/v1/auth/registration", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((result) => {
          if (active && result?.enabled === true) setRegistrationEnabled(true);
        })
        .catch(() => undefined);
    }

    void checkState();
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errorMsg =
          (typeof result?.message === "string" ? result.message : "") ||
          (typeof result?.error === "string" ? result.error : "") ||
          t.loginError;
        throw new Error(errorMsg);
      }
      const destination = getPostLoginDestination(window.location.search);
      toast.success(t.loginSuccess);
      window.location.replace(destination);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : t.loginError;
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main
      dir={isRTL ? "rtl" : "ltr"}
      className="flex min-h-svh flex-col bg-background text-foreground"
    >
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between bg-background/85 px-5 backdrop-blur-md sm:px-8">
        <Link
          href="/marketing"
          className="inline-flex items-center gap-2 whitespace-nowrap text-sm font-semibold tracking-tight text-foreground"
        >
          <span className="grid size-7 place-items-center rounded-lg bg-foreground text-background">
            <TerminalSquare className="size-3.5" />
          </span>
          {appConfig.name}
        </Link>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10 rounded-xl sm:size-9"
            aria-label={t.themeToggle}
            onClick={() =>
              setTheme(resolvedTheme === "dark" ? "light" : "dark")
            }
          >
            {shouldShowSunIcon(themeMounted, resolvedTheme) ? (
              <Sun className="size-4" />
            ) : (
              <Moon className="size-4" />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-10 gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-medium sm:min-h-9"
            onClick={toggleLocale}
          >
            <Globe2 className="size-3.5" />
            <span>{t.languageToggle}</span>
          </Button>
        </div>
      </header>

      <div className="grid flex-1 place-items-center px-4 py-10 sm:p-8">
        <div className="w-full max-w-[400px] space-y-6">
          <div className="flex flex-col items-center space-y-2.5 text-center">
            <div className="grid size-11 place-items-center rounded-2xl bg-foreground text-background">
              <TerminalSquare className="size-5" />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {appConfig.name}
            </h1>
            <p className="max-w-sm text-sm leading-6 text-muted-foreground">
              {t.subtitle}
            </p>
          </div>

          <Card className="w-full gap-0 overflow-hidden rounded-2xl border-border bg-card py-0 shadow-none">
            <CardHeader className="sr-only">
              <CardTitle>{appConfig.name}</CardTitle>
              <CardDescription>{t.meta}</CardDescription>
            </CardHeader>
            <CardContent className="px-6 py-6 sm:px-7">
              {checkingSetup ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                  <Spinner />
                  <span>{t.checkingSetup}</span>
                </div>
              ) : (
                <form onSubmit={submit}>
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="login-email">{t.email}</FieldLabel>
                      <InputGroup className="h-10 rounded-xl dark:bg-[#2f2f2f]">
                        <InputGroupInput
                          id="login-email"
                          type="email"
                          dir="ltr"
                          autoComplete="username"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          placeholder="name@example.com"
                          required
                        />
                      </InputGroup>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="login-password">{t.password}</FieldLabel>
                      <InputGroup className="h-10 rounded-xl dark:bg-[#2f2f2f]">
                        <InputGroupInput
                          id="login-password"
                          type={showPassword ? "text" : "password"}
                          dir="ltr"
                          autoComplete="current-password"
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          placeholder="••••••••••••"
                          required
                        />
                        <InputGroupAddon align="inline-end">
                          <InputGroupButton
                            type="button"
                            aria-label={
                              showPassword ? t.hidePassword : t.showPassword
                            }
                            onClick={() => setShowPassword((value) => !value)}
                          >
                            {showPassword ? <EyeOff /> : <Eye />}
                          </InputGroupButton>
                        </InputGroupAddon>
                      </InputGroup>
                      <FieldDescription>{t.passwordHint}</FieldDescription>
                    </Field>
                    {error && (
                      <Alert variant="destructive" className="rounded-xl">
                        <AlertTitle>{t.loginError}</AlertTitle>
                        <AlertDescription>
                          <FieldError>{error}</FieldError>
                        </AlertDescription>
                      </Alert>
                    )}
                    <Button type="submit" size="lg" className="mt-2 w-full" disabled={busy}>
                      {busy ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <ShieldCheck data-icon="inline-start" />
                      )}
                      {busy ? t.submitting : t.submit}
                    </Button>
                  </FieldGroup>
                </form>
              )}
            </CardContent>
            <CardFooter className="flex-col justify-center gap-2 border-t border-border bg-muted/25 px-6 py-4 sm:px-7">
              <p className="text-center text-xs text-muted-foreground">
                {t.footerNote}
              </p>
              {registrationEnabled && (
                <Link
                  href="/register"
                  className="text-sm font-medium text-foreground underline underline-offset-4 hover:text-foreground/75"
                >
                  {t.registerPrompt}
                </Link>
              )}
            </CardFooter>
          </Card>
        </div>
      </div>
    </main>
  );
}
