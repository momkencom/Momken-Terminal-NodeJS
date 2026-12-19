"use client";

import { type FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Eye,
  EyeOff,
  Globe2,
  KeyRound,
  Moon,
  Server,
  ShieldCheck,
  Sparkles,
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
import { Spinner } from "@/components/ui/spinner";
import { getPostLoginDestination } from "@/lib/post-login-navigation";
import { useLocale } from "@/lib/preferences";
import { shouldShowSunIcon, useHydrated } from "@/lib/theme-hydration";

interface DemoAccountCard {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user" | "auditor";
  defaultPassword: string;
  title: {
    en: string;
    ar: string;
  };
  description: {
    en: string;
    ar: string;
  };
  badge: string;
  badgeAr: string;
  avatarInitials: string;
  infrastructureSummary: {
    en: string;
    ar: string;
  };
}

const DEFAULT_DEMO_ACCOUNTS: DemoAccountCard[] = [
  {
    id: "admin",
    email: "admin@momken.local",
    name: "Momken Admin",
    role: "admin",
    defaultPassword: "MomkenDemo#2026!",
    title: {
      en: "Infrastructure Administrator",
      ar: "مدير البنية التحتية والأنظمة",
    },
    description: {
      en: "Full administrative control, production bastions, secrets vault, and MCP authorization.",
      ar: "تحكم إداري كامل، خوادم القفز للإنتاج، خزينة الأسرار المشفرة، وتفويض بروتوكول MCP.",
    },
    badge: "Admin",
    badgeAr: "مسؤول",
    avatarInitials: "AD",
    infrastructureSummary: {
      en: "2 Bastions · 2 Secrets · Local MCP · Audit Stream",
      ar: "خادما قفز · سران مشفران · مسبار MCP · سجلات التدقيق",
    },
  },
  {
    id: "devops",
    email: "devops@momken.local",
    name: "DevOps Lead",
    role: "user",
    defaultPassword: "MomkenDemo#2026!",
    title: {
      en: "DevOps & Platform Engineer",
      ar: "مهندس العمليات والمنصات",
    },
    description: {
      en: "Container orchestration, CI/CD runners, automated remote jobs, and agent sessions.",
      ar: "إدارة الحاويات، بيئات التكامل المستمر، تشغيل المهام المؤتمتة، وجلسات الوكيل.",
    },
    badge: "DevOps",
    badgeAr: "عمليات",
    avatarInitials: "DO",
    infrastructureSummary: {
      en: "2 CI Runners · Docker Sandbox · 2 Automated Jobs",
      ar: "بيئتا اختبار · عقدة دوكر · مهمتان مؤتمتتان",
    },
  },
  {
    id: "auditor",
    email: "auditor@momken.local",
    name: "Compliance Auditor",
    role: "auditor",
    defaultPassword: "MomkenDemo#2026!",
    title: {
      en: "Security & Compliance Auditor",
      ar: "مدقق الأمن والامتثال الرقمي",
    },
    description: {
      en: "Audit trail inspection, host-key verification history, compliance review, and governance.",
      ar: "فحص سجلات التدقيق، سجل موثوقية مفاتيح المضيفين، مراجعة الامتثال، والحوكمة.",
    },
    badge: "Auditor",
    badgeAr: "امتثال",
    avatarInitials: "AU",
    infrastructureSummary: {
      en: "PCI-DSS Node · Trusted Host Key History · ISO Logs",
      ar: "عقدة PCI-DSS · سجل موثوقية المفاتيح · تقارير ISO",
    },
  },
];

const copy = {
  ar: {
    subtitle: "مساحة مؤسسية لإدارة الأجهزة واتصالات SSH والملفات والطرفيات.",
    meta: "تشفير وحماية · OAuth 2.1 · MCP",
    email: "البريد الإلكتروني",
    password: "كلمة المرور",
    passwordHint: "استخدم البريد وكلمة المرور المرتبطين بحسابك.",
    showPassword: "إظهار كلمة المرور",
    hidePassword: "إخفاء كلمة المرور",
    loginError: "تعذر تسجيل الدخول",
    demoError: "تعذر تسجيل دخول الديمو",
    loginSuccess: "تم تسجيل الدخول بنجاح",
    demoSuccess: "تم تسجيل الدخول بحساب الديمو",
    submitting: "جارٍ التحقق…",
    submit: "تسجيل الدخول",
    demoSectionTitle: "حسابات العرض التجريبي الجاهزة",
    demoSectionDesc:
      "اختر دوراً مهيأً مسبقاً لاستكشاف البنية التحتية والمهام وسجلات التدقيق فوراً:",
    oneClickLogin: "دخول فوري بنقرة",
    oneClickLoginAdmin: "دخول تجريبي فوري (المسؤول)",
    quickFill: "تعبئة الحقول",
    passwordCopied: "تم نسخ كلمة المرور",
    defaultPasswordNote: "كلمة المرور المشتركة:",
    footerNote: "جلسة آمنة · بيانات اعتماد مشفّرة · وصول محكوم الصلاحيات",
    registerPrompt: "ليس لديك حساب؟ إنشاء حساب جديد",
    languageToggle: "English",
    themeToggle: "تغيير المظهر",
    demoDisclaimer:
      "جميع الحسابات التجريبية مزودة ببيانات بيئة حقيقية ومستقلة لتجربة كافة إمكانيات المنصة.",
  },
  en: {
    subtitle:
      "Enterprise infrastructure workspace for remote devices, SSH, files, and MCP.",
    meta: "Encrypted Vault · OAuth 2.1 · MCP",
    email: "Email address",
    password: "Password",
    passwordHint: "Sign in with the email and password linked to your account.",
    showPassword: "Show password",
    hidePassword: "Hide password",
    loginError: "Sign in failed",
    demoError: "Demo sign in failed",
    loginSuccess: "Signed in successfully",
    demoSuccess: "Signed in with demo account",
    submitting: "Verifying…",
    submit: "Sign in",
    demoSectionTitle: "Interactive Demo Personas",
    demoSectionDesc:
      "Select a pre-seeded role to explore infrastructure, automated jobs, and audit logs:",
    oneClickLogin: "1-Click Sign In",
    oneClickLoginAdmin: "Instant Demo Sign In (Admin)",
    quickFill: "Quick Fill",
    passwordCopied: "Password copied",
    defaultPasswordNote: "Shared password:",
    footerNote: "Zero-trust session · Encrypted credentials · Scoped access",
    registerPrompt: "Need an account? Create one",
    languageToggle: "العربية",
    themeToggle: "Toggle theme",
    demoDisclaimer:
      "All demo accounts are pre-seeded with isolated infrastructure state and zero-trust credentials.",
  },
} as const;

export default function LoginPage() {
  const { locale, isRTL, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const themeMounted = useHydrated();
  const t = copy[locale];

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeSigningInId, setActiveSigningInId] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [registrationEnabled, setRegistrationEnabled] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountCard[]>(DEFAULT_DEMO_ACCOUNTS);
  const [demoEnabled, setDemoEnabled] = useState(true);

  useEffect(() => {
    let active = true;

    // Check registration availability
    fetch("/api/v1/auth/registration", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((result) => {
        if (active && result?.enabled === true) setRegistrationEnabled(true);
      })
      .catch(() => undefined);

    // Fetch demo accounts metadata
    fetch("/api/v1/auth/demo-accounts", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((result) => {
        if (!active) return;
        if (result?.enabled === false) {
          setDemoEnabled(false);
        } else if (Array.isArray(result?.accounts) && result.accounts.length > 0) {
          // Merge dynamic seeds if available
          setDemoAccounts((prev) => {
            const merged = [...prev];
            for (const item of result.accounts) {
              const idx = merged.findIndex((m) => m.id === item.id);
              if (idx >= 0) {
                merged[idx] = {
                  ...merged[idx],
                  email: item.email || merged[idx].email,
                  name: item.name || merged[idx].name,
                  role: item.role || merged[idx].role,
                  defaultPassword: item.defaultPassword || merged[idx].defaultPassword,
                };
              }
            }
            return merged;
          });
        }
      })
      .catch(() => undefined);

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
      const result = await response.json();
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

  async function handleDemoLogin(account: string, emailTarget: string) {
    setActiveSigningInId(account);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/demo-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, email: emailTarget }),
      });
      const result = await response.json();
      if (!response.ok) {
        const errorMsg =
          (typeof result?.message === "string" ? result.message : "") ||
          (typeof result?.error === "string" ? result.error : "") ||
          t.demoError;
        throw new Error(errorMsg);
      }
      toast.success(t.demoSuccess);
      window.location.replace(getPostLoginDestination(window.location.search));
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : t.demoError;
      setError(msg);
      toast.error(msg);
    } finally {
      setActiveSigningInId(null);
      setBusy(false);
    }
  }

  function handleQuickFill(accEmail: string, accPass: string) {
    setEmail(accEmail);
    setPassword(accPass);
    toast.info(
      locale === "ar"
        ? `تم ملء بيانات ${accEmail}`
        : `Filled credentials for ${accEmail}`,
    );
  }

  function handleCopyPassword(pass: string) {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(pass);
      toast.success(t.passwordCopied);
    }
  }

  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;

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

      <div className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Main Login Card */}
          <Card className="w-full gap-0 overflow-hidden rounded-lg border-border shadow-none lg:col-span-5">
            <CardHeader className="gap-3 border-b border-border px-6 py-6 sm:px-8">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                  <TerminalSquare className="size-5" />
                </div>
                <div className="min-w-0">
                  <CardTitle className="text-xl font-semibold tracking-tight">
                    Momken Terminal
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">{t.meta}</p>
                </div>
              </div>
              <CardDescription className="text-sm leading-6">
                {t.subtitle}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-6 py-6 sm:px-8">
              <form onSubmit={submit}>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="login-email">{t.email}</FieldLabel>
                    <InputGroup>
                      <InputGroupInput
                        id="login-email"
                        type="email"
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
                    <InputGroup>
                      <InputGroupInput
                        id="login-password"
                        type={showPassword ? "text" : "password"}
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
                    <Alert variant="destructive">
                      <AlertTitle>{t.loginError}</AlertTitle>
                      <AlertDescription>
                        <FieldError>{error}</FieldError>
                      </AlertDescription>
                    </Alert>
                  )}
                  <Button type="submit" className="mt-2 w-full" disabled={busy}>
                    {busy && activeSigningInId === null ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <ShieldCheck data-icon="inline-start" />
                    )}
                    {busy && activeSigningInId === null ? t.submitting : t.submit}
                  </Button>
                </FieldGroup>
              </form>
            </CardContent>
            <CardFooter className="flex-col justify-center gap-2 border-t border-border bg-muted/30 px-6 py-4 sm:px-8">
              <p className="text-center text-xs text-muted-foreground">
                {t.footerNote}
              </p>
              {registrationEnabled && (
                <Link
                  href="/register"
                  className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                >
                  {t.registerPrompt}
                </Link>
              )}
            </CardFooter>
          </Card>

          {/* Interactive Demo Accounts Section */}
          {demoEnabled && (
            <Card className="w-full gap-0 overflow-hidden rounded-lg border-border shadow-none lg:col-span-7">
              <CardHeader className="gap-2 border-b border-border bg-card px-6 py-6 sm:px-8">
                <div className="flex items-center gap-2 text-primary">
                  <Sparkles className="size-4" />
                  <CardTitle className="text-base font-semibold tracking-tight text-foreground">
                    {t.demoSectionTitle}
                  </CardTitle>
                </div>
                <CardDescription className="text-xs leading-5">
                  {t.demoSectionDesc}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 px-6 py-6 sm:px-8">
                {demoAccounts.map((account) => {
                  const isAccountBusy = busy && activeSigningInId === account.id;
                  const roleLabel = locale === "ar" ? account.badgeAr : account.badge;
                  const accountTitle =
                    locale === "ar" ? account.title.ar : account.title.en;
                  const accountDesc =
                    locale === "ar" ? account.description.ar : account.description.en;
                  const infraSummary =
                    locale === "ar"
                      ? account.infrastructureSummary.ar
                      : account.infrastructureSummary.en;

                  return (
                    <div
                      key={account.id}
                      className="group relative rounded-lg border border-border bg-card/60 p-4 transition-all duration-150 hover:border-primary/40 hover:bg-muted/15"
                    >
                      {/* Top Header: Initials, Name, Role Tag, Title */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-muted font-mono text-xs font-semibold text-foreground">
                            {account.avatarInitials}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-foreground">
                                {account.name}
                              </span>
                              <span className="text-[11px] font-medium tracking-wide text-muted-foreground">
                                · {roleLabel}
                              </span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {accountTitle}
                            </p>
                          </div>
                        </div>

                        {/* Credentials copy widget */}
                        <button
                          type="button"
                          className="flex items-center gap-1.5 rounded border border-border/80 bg-muted/40 px-2 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                          title={t.passwordCopied}
                          onClick={() => handleCopyPassword(account.defaultPassword)}
                        >
                          <KeyRound className="size-3 text-muted-foreground" />
                          <span>{account.defaultPassword}</span>
                          <Copy className="size-2.5 opacity-60" />
                        </button>
                      </div>

                      {/* Middle: Description & Pre-seeded topology info */}
                      <p className="mt-2.5 text-xs leading-5 text-muted-foreground">
                        {accountDesc}
                      </p>

                      <div className="mt-2 flex items-center gap-2 text-[11px] text-primary/85">
                        <Server className="size-3 shrink-0" />
                        <span className="font-mono">{infraSummary}</span>
                      </div>

                      {/* Bottom: Action Buttons */}
                      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
                        <div className="font-mono text-xs text-muted-foreground">
                          {account.email}
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 text-xs font-normal text-muted-foreground hover:text-foreground"
                            disabled={busy}
                            onClick={() =>
                              handleQuickFill(account.email, account.defaultPassword)
                            }
                          >
                            {t.quickFill}
                          </Button>
                          <Button
                            type="button"
                            variant="default"
                            size="sm"
                            className="h-8 gap-1.5 text-xs font-medium"
                            disabled={busy}
                            onClick={() =>
                              handleDemoLogin(account.id, account.email)
                            }
                          >
                            {isAccountBusy ? (
                              <Spinner data-icon="inline-start" />
                            ) : (
                              <ArrowIcon className="size-3.5" />
                            )}
                            {isAccountBusy ? t.submitting : t.oneClickLogin}
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </CardContent>
              <CardFooter className="flex items-center justify-between gap-3 border-t border-border bg-muted/30 px-6 py-3.5 sm:px-8">
                <p className="text-xs text-muted-foreground">
                  {t.demoDisclaimer}
                </p>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap">
                  <span>{t.defaultPasswordNote}</span>
                  <code className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                    MomkenDemo#2026!
                  </code>
                </div>
              </CardFooter>
            </Card>
          )}
        </div>
      </div>
    </main>
  );
}
