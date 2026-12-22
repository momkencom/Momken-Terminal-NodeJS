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
import { Input } from "@/components/ui/input";
import { useAppConfig } from "@/components/app-config-provider";
import { Spinner } from "@/components/ui/spinner";
import { replaceBrandName } from "@/lib/app-config";
import { useLocale } from "@/lib/preferences";
import { shouldShowSunIcon, useHydrated } from "@/lib/theme-hydration";

const copy = {
  ar: {
    title: "إعداد حساب المسؤول الأول",
    meta: "الإعداد الأولي · لمرة واحدة",
    description:
      "لم يتم إعداد أي حساب مسؤول بعد. أنشئ حساب المسؤول الأول لتأمين مساحة العمل والبدء في استخدام Momken Terminal.",
    checking: "جارٍ التحقق من حالة الإعداد…",
    alreadyConfigured: "تم إعداد حساب المسؤول مسبقًا. جارٍ التوجيه إلى صفحة تسجيل الدخول…",
    name: "الاسم الكامل",
    namePlaceholder: "مدير النظام",
    email: "البريد الإلكتروني للمسؤول",
    password: "كلمة المرور",
    passwordHint: "12 حرفًا على الأقل (الحد الأقصى 72 بايت).",
    confirmPassword: "تأكيد كلمة المرور",
    showPassword: "إظهار كلمة المرور",
    hidePassword: "إخفاء كلمة المرور",
    passwordMismatch: "كلمتا المرور غير متطابقتين.",
    passwordTooShort: "يجب أن تتكون كلمة المرور من 12 حرفًا على الأقل.",
    errorTitle: "تعذر إكمال الإعداد",
    success: "تم إنشاء حساب المسؤول وتسجيل الدخول بنجاح",
    submitting: "جارٍ إنشاء حساب المسؤول…",
    submit: "إنشاء حساب المسؤول",
    footerNote: "تُقفل صفحة الإعداد تلقائيًا فور إنشاء أول حساب مسؤول نشط.",
    languageToggle: "English",
    themeToggle: "تغيير المظهر",
  },
  en: {
    title: "Set up administrator account",
    meta: "One-time initial setup",
    description:
      "No administrator account has been configured yet. Create the first admin account to secure this workspace and get started with Momken Terminal.",
    checking: "Checking setup status…",
    alreadyConfigured: "An administrator is already configured. Redirecting to sign in…",
    name: "Full name",
    namePlaceholder: "Workspace Administrator",
    email: "Administrator email",
    password: "Password",
    passwordHint: "At least 12 characters (maximum 72 bytes).",
    confirmPassword: "Confirm password",
    showPassword: "Show password",
    hidePassword: "Hide password",
    passwordMismatch: "Passwords do not match.",
    passwordTooShort: "Password must be at least 12 characters.",
    errorTitle: "Setup failed",
    success: "Administrator account created and signed in",
    submitting: "Creating administrator…",
    submit: "Create administrator account",
    footerNote:
      "This setup page locks automatically once the first active administrator account is created.",
    languageToggle: "العربية",
    themeToggle: "Toggle theme",
  },
} as const;

export default function SetupPage() {
  const { locale, isRTL, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const themeMounted = useHydrated();
  const appConfig = useAppConfig();
  const rawCopy = copy[locale];
  const t = {
    ...rawCopy,
    description: replaceBrandName(rawCopy.description, appConfig.name),
  };

  const [checking, setChecking] = useState(true);
  const [alreadyConfigured, setAlreadyConfigured] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/auth/setup/status", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { setup_required?: boolean };
      })
      .then((result) => {
        if (!active) return;
        if (result && result.setup_required === false) {
          setAlreadyConfigured(true);
          window.location.replace("/login");
          return;
        }
        setChecking(false);
      })
      .catch(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (password.length < 12) {
      setError(t.passwordTooShort);
      return;
    }
    if (password !== confirmPassword) {
      setError(t.passwordMismatch);
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/v1/auth/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          display_name: displayName.trim(),
          email: email.trim(),
          password,
          confirm_password: confirmPassword,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409) {
        setAlreadyConfigured(true);
        toast.info(t.alreadyConfigured);
        window.location.replace("/login");
        return;
      }
      if (!response.ok) {
        const errorMsg =
          (typeof result?.message === "string" ? result.message : "") ||
          (Array.isArray(result?.message) ? result.message.join(" ") : "") ||
          (typeof result?.error === "string" ? result.error : "") ||
          t.errorTitle;
        throw new Error(errorMsg);
      }
      toast.success(t.success);
      window.location.replace("/");
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : t.errorTitle;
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
        <div className="w-full max-w-[420px] space-y-6">
          <div className="flex flex-col items-center space-y-2.5 text-center">
            <div className="grid size-11 place-items-center rounded-2xl bg-foreground text-background">
              <TerminalSquare className="size-5" />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {t.title}
            </h1>
            <p className="max-w-sm text-sm leading-6 text-muted-foreground">
              {t.description}
            </p>
          </div>

          <Card className="w-full gap-0 overflow-hidden rounded-2xl border-border bg-card py-0 shadow-none">
            <CardHeader className="sr-only">
              <CardTitle>{t.title}</CardTitle>
              <CardDescription>{t.meta}</CardDescription>
            </CardHeader>

            <CardContent className="px-6 py-6 sm:px-7">
              {checking || alreadyConfigured ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                  <Spinner />
                  <span>{alreadyConfigured ? t.alreadyConfigured : t.checking}</span>
                </div>
            ) : (
              <form onSubmit={submit}>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="setup-name">{t.name}</FieldLabel>
                    <Input
                      id="setup-name"
                      autoComplete="name"
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      placeholder={t.namePlaceholder}
                      maxLength={80}
                      required
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="setup-email">{t.email}</FieldLabel>
                    <Input
                      id="setup-email"
                      type="email"
                      dir="ltr"
                      autoComplete="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="admin@example.com"
                      required
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="setup-password">{t.password}</FieldLabel>
                    <InputGroup className="h-10 rounded-xl dark:bg-[#2f2f2f]">
                      <InputGroupInput
                        id="setup-password"
                        type={showPassword ? "text" : "password"}
                        dir="ltr"
                        autoComplete="new-password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="••••••••••••"
                        minLength={12}
                        maxLength={72}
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

                  <Field>
                    <FieldLabel htmlFor="setup-confirm-password">
                      {t.confirmPassword}
                    </FieldLabel>
                    <InputGroup className="h-10 rounded-xl dark:bg-[#2f2f2f]">
                      <InputGroupInput
                        id="setup-confirm-password"
                        type={showConfirmPassword ? "text" : "password"}
                        dir="ltr"
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(event) =>
                          setConfirmPassword(event.target.value)
                        }
                        placeholder="••••••••••••"
                        minLength={12}
                        maxLength={72}
                        required
                      />
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton
                          type="button"
                          aria-label={
                            showConfirmPassword
                              ? t.hidePassword
                              : t.showPassword
                          }
                          onClick={() =>
                            setShowConfirmPassword((value) => !value)
                          }
                        >
                          {showConfirmPassword ? <EyeOff /> : <Eye />}
                        </InputGroupButton>
                      </InputGroupAddon>
                    </InputGroup>
                  </Field>

                  {error && (
                    <Alert variant="destructive" className="rounded-xl">
                      <AlertTitle>{t.errorTitle}</AlertTitle>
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

          <CardFooter className="justify-center border-t border-border bg-muted/25 px-6 py-4 sm:px-7">
            <p className="text-center text-xs text-muted-foreground">
              {t.footerNote}
            </p>
          </CardFooter>
        </Card>
        </div>
      </div>
    </main>
  );
}
