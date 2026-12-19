"use client";

import { type FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { Globe2, Moon, Sun, TerminalSquare, UserPlus } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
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
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { getPostLoginDestination } from "@/lib/post-login-navigation";
import { useLocale } from "@/lib/preferences";
import { shouldShowSunIcon, useHydrated } from "@/lib/theme-hydration";

type RegistrationInfo = {
  mode: "open" | "invite_only" | "closed";
  enabled: boolean;
  invite_required: boolean;
};

const copy = {
  ar: {
    title: "إنشاء حساب Momken Terminal",
    description: "حساب شخصي مستقل لإدارة أجهزتك واتصالاتك.",
    checking: "جارٍ التحقق من إمكانية التسجيل…",
    disabledTitle: "التسجيل غير متاح حاليًا",
    inviteDisabled: "التسجيل بالدعوات غير مهيأ حاليًا. تواصل مع مسؤول الخدمة.",
    closedDisabled: "تم إيقاف إنشاء الحسابات الجديدة حاليًا.",
    name: "الاسم",
    namePlaceholder: "اسمك",
    email: "البريد الإلكتروني",
    password: "كلمة المرور",
    passwordHint: "12 حرفًا على الأقل.",
    inviteCode: "رمز الدعوة",
    errorTitle: "تعذر إنشاء الحساب",
    success: "تم إنشاء الحساب بنجاح",
    submitting: "جارٍ إنشاء الحساب…",
    submit: "إنشاء الحساب",
    loginPrompt: "لديك حساب بالفعل؟ تسجيل الدخول",
    languageToggle: "English",
    themeToggle: "تغيير المظهر",
  },
  en: {
    title: "Create Momken Terminal account",
    description: "A dedicated account to manage your devices and connections.",
    checking: "Checking registration availability…",
    disabledTitle: "Registration is currently unavailable",
    inviteDisabled:
      "Invite-only registration is not configured. Contact your administrator.",
    closedDisabled: "New account registration is currently closed.",
    name: "Display name",
    namePlaceholder: "Your name",
    email: "Email address",
    password: "Password",
    passwordHint: "Minimum 12 characters.",
    inviteCode: "Invite code",
    errorTitle: "Could not create account",
    success: "Account created successfully",
    submitting: "Creating account…",
    submit: "Create account",
    loginPrompt: "Already have an account? Sign in",
    languageToggle: "العربية",
    themeToggle: "Toggle theme",
  },
} as const;

export default function RegisterPage() {
  const { locale, isRTL, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const themeMounted = useHydrated();
  const t = copy[locale];

  const [info, setInfo] = useState<RegistrationInfo | null>(null);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/auth/registration", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Registration unavailable");
        return (await response.json()) as RegistrationInfo;
      })
      .then((result) => {
        if (active) setInfo(result);
      })
      .catch(() => {
        if (active) {
          setInfo({ mode: "closed", enabled: false, invite_required: false });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          display_name: displayName,
          password,
          invite_code: inviteCode,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? t.errorTitle);
      toast.success(t.success);
      window.location.replace(getPostLoginDestination(window.location.search));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t.errorTitle);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main
      dir={isRTL ? "rtl" : "ltr"}
      className="flex min-h-svh flex-col bg-background text-foreground"
    >
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-border/80 bg-card/85 px-4 backdrop-blur-md sm:px-8">
        <Link
          href="/marketing"
          className="text-sm font-semibold tracking-tight text-foreground whitespace-nowrap"
        >
          Momken Terminal
        </Link>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10 rounded-lg sm:size-9"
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
            variant="outline"
            size="sm"
            className="min-h-10 gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs sm:min-h-9"
            onClick={toggleLocale}
          >
            <Globe2 className="size-3.5" />
            <span>{t.languageToggle}</span>
          </Button>
        </div>
      </header>

      <div className="grid flex-1 place-items-center p-4 sm:p-8">
        <Card className="w-full max-w-md gap-0 overflow-hidden rounded-lg border-border shadow-none">
          <CardHeader className="gap-3 border-b border-border px-6 py-6 sm:px-8">
            <div className="flex items-center gap-3">
              <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                <TerminalSquare className="size-5" />
              </div>
              <CardTitle className="text-xl font-semibold tracking-tight">
                {t.title}
              </CardTitle>
            </div>
            <CardDescription className="text-sm leading-6">
              {t.description}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-6 py-6 sm:px-8">
            {info === null ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                <Spinner /> {t.checking}
              </div>
            ) : !info.enabled ? (
              <Alert>
                <AlertTitle>{t.disabledTitle}</AlertTitle>
                <AlertDescription>
                  {info.mode === "invite_only"
                    ? t.inviteDisabled
                    : t.closedDisabled}
                </AlertDescription>
              </Alert>
            ) : (
              <form onSubmit={submit} className="space-y-4">
                <Field>
                  <FieldLabel htmlFor="register-name">{t.name}</FieldLabel>
                  <Input
                    id="register-name"
                    autoComplete="name"
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder={t.namePlaceholder}
                    maxLength={80}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="register-email">{t.email}</FieldLabel>
                  <Input
                    id="register-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@example.com"
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="register-password">{t.password}</FieldLabel>
                  <Input
                    id="register-password"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    minLength={12}
                    maxLength={72}
                    required
                  />
                  <FieldDescription>{t.passwordHint}</FieldDescription>
                </Field>
                {info.invite_required && (
                  <Field>
                    <FieldLabel htmlFor="register-invite">
                      {t.inviteCode}
                    </FieldLabel>
                    <Input
                      id="register-invite"
                      autoComplete="one-time-code"
                      value={inviteCode}
                      onChange={(event) => setInviteCode(event.target.value)}
                      required
                    />
                  </Field>
                )}
                {error && (
                  <Alert variant="destructive">
                    <AlertTitle>{t.errorTitle}</AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <Button type="submit" className="w-full" disabled={busy}>
                  {busy ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <UserPlus data-icon="inline-start" />
                  )}
                  {busy ? t.submitting : t.submit}
                </Button>
              </form>
            )}
          </CardContent>
          <CardFooter className="justify-center border-t border-border bg-muted/30 px-6 py-4 sm:px-8">
            <Link
              href="/login"
              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              {t.loginPrompt}
            </Link>
          </CardFooter>
        </Card>
      </div>
    </main>
  );
}
