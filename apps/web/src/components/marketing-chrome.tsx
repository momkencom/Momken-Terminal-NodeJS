import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Terminal } from "lucide-react";
import { MarketingLocaleLink } from "@/components/marketing-locale-link";
import { readServerAppConfig, splitBrandWordmark } from "@/lib/app-config";

export type MarketingLocale = "ar" | "en";

export function MarketingBrand({ locale = "en" }: { locale?: MarketingLocale }) {
  const appConfig = readServerAppConfig();
  const wordmark = splitBrandWordmark(appConfig);
  return (
    <Link
      href={`/marketing?lang=${locale}`}
      aria-label={appConfig.name}
      className="flex shrink-0 items-center gap-2.5"
    >
      <span className="grid size-9 place-items-center rounded-xl bg-white text-[#0d0d0d]">
        <Terminal size={18} strokeWidth={2.25} />
      </span>
      <span className="leading-tight">
        <span className="block text-[15px] font-semibold tracking-tight text-white">
          {wordmark.primary}
        </span>
        {wordmark.secondary && (
          <span className="block text-[10px] font-medium uppercase tracking-[0.18em] text-[#b4b4b4]">
            {wordmark.secondary}
          </span>
        )}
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
    <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0d0d0d]/85 backdrop-blur-md">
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
                    ? "font-medium text-white"
                    : "text-[#b4b4b4] hover:text-white")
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
            className="inline-flex min-h-10 items-center justify-center rounded-xl border border-white/12 bg-white/5 px-3 text-xs font-medium text-[#ececec] transition-colors hover:bg-white/10 hover:text-white sm:min-h-9"
          />
          <Link
            href="/login"
            className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-xs font-semibold text-[#0d0d0d] transition-colors hover:bg-[#ececec] sm:min-h-9"
          >
            {ar ? "تسجيل الدخول" : "Sign in"}
            {ar ? <ArrowLeft size={14} /> : <ArrowUpRight size={14} />}
          </Link>
        </div>
      </div>
      <nav
        className="flex items-center gap-2 overflow-x-auto border-t border-white/10 px-4 py-2 md:hidden"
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
                "inline-flex min-h-9 shrink-0 items-center rounded-lg px-3 text-xs transition-colors " +
                (active
                  ? "bg-white/12 font-medium text-white"
                  : "text-[#b4b4b4] hover:bg-white/5 hover:text-white")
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
  const appConfig = readServerAppConfig();
  return (
    <footer className="relative z-10 border-t border-white/10 bg-[#0d0d0d]">
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 py-8 sm:flex-row sm:items-center sm:px-8">
        <MarketingBrand locale={locale} />
        <p className="text-xs text-[#8e8ea0]">
          {ar ? "مساحة عمل شخصية لإدارة البنية التحتية." : "A personal infrastructure workspace."} · ©{" "}
          {new Date().getFullYear()} {appConfig.company}
        </p>
        <div className="flex flex-wrap gap-5 text-xs text-[#b4b4b4]">
          <Link href={`/marketing/features?lang=${locale}`} className="transition-colors hover:text-white">
            {ar ? "الميزات" : "Features"}
          </Link>
          <Link href={`/marketing/mcp?lang=${locale}`} className="transition-colors hover:text-white">
            MCP
          </Link>
          <Link href={`/marketing/security?lang=${locale}`} className="transition-colors hover:text-white">
            {ar ? "الأمان" : "Security"}
          </Link>
          <Link href="/login" className="transition-colors hover:text-white">
            {ar ? "تسجيل الدخول" : "Sign in"}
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
      className="pointer-events-none fixed inset-0 opacity-25"
      style={{
        backgroundImage:
          "radial-gradient(circle at 50% 0%, rgba(255, 255, 255, 0.08), transparent 50%), linear-gradient(rgba(255, 255, 255, 0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255, 255, 255, 0.04) 1px, transparent 1px)",
        backgroundSize: "100% 100%, 56px 56px, 56px 56px",
        maskImage: "linear-gradient(to bottom, black, transparent 78%)",
      }}
    />
  );
}

export function MarketingSuspenseFallback() {
  return (
    <main dir="rtl" lang="ar" className="min-h-screen bg-[#0d0d0d] text-[#ececec]" aria-busy="true">
      <div className="mx-auto max-w-7xl px-4 py-24 sm:px-8">
        <div className="h-8 w-40 rounded-lg bg-[#2f2f2f]" />
        <div className="mt-8 h-16 max-w-xl rounded-lg bg-[#2f2f2f]" />
        <div className="mt-4 h-5 max-w-lg rounded-lg bg-[#171717]" />
      </div>
    </main>
  );
}
