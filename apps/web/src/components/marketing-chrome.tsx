import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Terminal } from "lucide-react";
import { MarketingLocaleLink } from "@/components/marketing-locale-link";

export type MarketingLocale = "ar" | "en";

export function MarketingBrand({ locale = "en" }: { locale?: MarketingLocale }) {
  return (
    <Link
      href={`/marketing?lang=${locale}`}
      aria-label="Momken Terminal"
      className="flex shrink-0 items-center gap-3"
    >
      <span className="grid size-10 place-items-center rounded-xl bg-[#2563eb] text-white shadow-sm shadow-[#2563eb]/30">
        <Terminal size={20} strokeWidth={2.25} />
      </span>
      <span className="leading-tight">
        <span className="block text-[15px] font-bold tracking-tight text-white">momken</span>
        <span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
          TERMINAL
        </span>
      </span>
    </Link>
  );
}

export function MarketingHeader({
  locale,
  basePath = "/marketing",
}: {
  locale: MarketingLocale;
  basePath?: "/marketing" | "/marketing/features" | "/marketing/mcp" | "/marketing/security";
}) {
  const ar = locale === "ar";
  const nextLocale: MarketingLocale = ar ? "en" : "ar";
  const navItems: Array<{ href: typeof basePath; label: string }> = [
    { href: "/marketing", label: ar ? "الرئيسية" : "Overview" },
    { href: "/marketing/features", label: ar ? "الميزات" : "Features" },
    { href: "/marketing/mcp", label: ar ? "MCP ووكلاء AI" : "MCP & Agents" },
    { href: "/marketing/security", label: ar ? "الأمان" : "Security" },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#0a0f1c]/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-8">
        <MarketingBrand locale={locale} />
        <nav
          className="hidden items-center gap-6 md:flex"
          aria-label={ar ? "التنقل الرئيسي" : "Main navigation"}
        >
          {navItems.map((item) => {
            const active = basePath === item.href;
            return (
              <Link
                key={item.href}
                href={`${item.href}?lang=${locale}`}
                aria-current={active ? "page" : undefined}
                className={
                  "text-sm transition-colors " +
                  (active
                    ? "font-semibold text-sky-400"
                    : "text-slate-300 hover:text-white")
                }
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="flex items-center gap-2 sm:gap-3">
          <MarketingLocaleLink
            href={`${basePath}?lang=${nextLocale}`}
            nextLocale={nextLocale}
            label={ar ? "EN" : "عربي"}
            className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/70 px-3 text-xs font-semibold text-slate-200 transition-colors hover:border-slate-700 hover:bg-slate-800 hover:text-white sm:min-h-9"
          />
          <Link
            href="/login"
            className="hidden min-h-9 items-center px-2 text-sm font-medium text-slate-300 transition-colors hover:text-white sm:inline-flex"
          >
            {ar ? "تسجيل الدخول" : "Sign in"}
          </Link>
          <Link
            href="/register"
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#2563eb] px-4 text-xs font-semibold text-white shadow-sm shadow-[#2563eb]/25 transition-colors hover:bg-[#1d4ed8] sm:min-h-9"
          >
            {ar ? "ابدأ الآن" : "Get started"}
            {ar ? <ArrowLeft size={14} /> : <ArrowUpRight size={14} />}
          </Link>
        </div>
      </div>
      <nav
        className="flex items-center gap-2 overflow-x-auto border-t border-slate-800/80 px-4 py-2 md:hidden"
        aria-label={ar ? "تنقل الصفحات" : "Page navigation"}
      >
        {navItems.map((item) => {
          const active = basePath === item.href;
          return (
            <Link
              key={item.href}
              href={`${item.href}?lang=${locale}`}
              aria-current={active ? "page" : undefined}
              className={
                "inline-flex min-h-9 shrink-0 items-center rounded-md px-3 text-xs transition-colors " +
                (active
                  ? "bg-slate-800 font-semibold text-sky-400"
                  : "text-slate-300 hover:bg-slate-900 hover:text-white")
              }
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}

export function MarketingFooter({ locale }: { locale: MarketingLocale }) {
  const ar = locale === "ar";
  return (
    <footer className="relative z-10 border-t border-slate-800/90 bg-[#0a0f1c]">
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 py-8 sm:flex-row sm:items-center sm:px-8">
        <MarketingBrand locale={locale} />
        <p className="text-xs text-slate-400">
          {ar ? "مساحة عمل شخصية لإدارة البنية التحتية." : "A personal infrastructure workspace."} · ©{" "}
          {new Date().getFullYear()} Momken
        </p>
        <div className="flex flex-wrap gap-5 text-xs text-slate-400">
          <Link href={`/marketing/features?lang=${locale}`} className="hover:text-white">
            {ar ? "الميزات" : "Features"}
          </Link>
          <Link href={`/marketing/mcp?lang=${locale}`} className="hover:text-white">
            MCP
          </Link>
          <Link href={`/marketing/security?lang=${locale}`} className="hover:text-white">
            {ar ? "الأمان" : "Security"}
          </Link>
          <Link href="/login" className="hover:text-white">
            {ar ? "تسجيل الدخول" : "Sign in"}
          </Link>
          <Link href="/register" className="hover:text-white">
            {ar ? "أنشئ حسابك" : "Create account"}
          </Link>
        </div>
      </div>
    </footer>
  );
}

export function MarketingBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 opacity-30"
      style={{
        backgroundImage:
          "radial-gradient(circle at 20% 0%, rgba(37, 99, 235, 0.16), transparent 45%), linear-gradient(rgba(148, 163, 184, 0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(148, 163, 184, 0.06) 1px, transparent 1px)",
        backgroundSize: "100% 100%, 48px 48px, 48px 48px",
        maskImage: "linear-gradient(to bottom, black, transparent 80%)",
      }}
    />
  );
}

export function MarketingSuspenseFallback() {
  return (
    <main dir="rtl" lang="ar" className="min-h-screen bg-[#0a0f1c] text-slate-50" aria-busy="true">
      <div className="mx-auto max-w-7xl px-4 py-24 sm:px-8">
        <div className="h-8 w-40 rounded-md bg-slate-800/80" />
        <div className="mt-8 h-16 max-w-xl rounded-md bg-slate-800/80" />
        <div className="mt-4 h-5 max-w-lg rounded-md bg-slate-900" />
      </div>
    </main>
  );
}
