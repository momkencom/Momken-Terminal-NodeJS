"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  CreditCard,
  Globe,
  KeyRound,
  Languages,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Store,
  Sun,
  Users,
  X,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useAdmin } from "@/components/providers";
import { formatLatencyMs, formatUptime } from "@/lib/format";
import { useHydrated } from "@/lib/use-hydrated";

interface NavItem {
  href: string;
  labelAr: string;
  labelEn: string;
  shortAr: string;
  shortEn: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", labelAr: "نظرة عامة", labelEn: "Overview", shortAr: "الرئيسية", shortEn: "Overview", icon: LayoutDashboard },
  { href: "/users", labelAr: "المستخدمون والجلسات", labelEn: "Users & Sessions", shortAr: "المستخدمون", shortEn: "Users", icon: Users },
  { href: "/fleet", labelAr: "الأجهزة والعمليات", labelEn: "Fleet & Ops", shortAr: "العمليات", shortEn: "Fleet", icon: Server },
  { href: "/plans", labelAr: "الباقات والحصص", labelEn: "Plans & Quotas", shortAr: "الباقات", shortEn: "Plans", icon: CreditCard },
  { href: "/marketplace", labelAr: "متجر التطبيقات", labelEn: "Marketplace", shortAr: "المتجر", shortEn: "Store", icon: Store },
  { href: "/oauth", labelAr: "مزودو OAuth", labelEn: "OAuth Providers", shortAr: "OAuth", shortEn: "OAuth", icon: KeyRound },
  { href: "/gateways", labelAr: "بوابات MCP", labelEn: "MCP Gateways", shortAr: "البوابات", shortEn: "Gateways", icon: Globe },
  { href: "/audit", labelAr: "الأمان والتدقيق", labelEn: "Security & Audit", shortAr: "التدقيق", shortEn: "Audit", icon: ShieldAlert },
];

const MOBILE_BOTTOM_ITEMS = [NAV_ITEMS[0], NAV_ITEMS[1], NAV_ITEMS[2], NAV_ITEMS[7]];

function ThemeToggleButton() {
  const { resolvedTheme, setTheme } = useTheme();
  const { ar } = useAdmin();
  const mounted = useHydrated();

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label={ar ? "تبديل المظهر" : "Toggle color theme"}
      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-border bg-transparent text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-[36px] md:min-w-[36px]"
    >
      {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    ar,
    toggleLocale,
    session,
    authLoading,
    isAuthorized,
    logout,
    systemStatus,
    streamState,
    reconnectStream,
  } = useAdmin();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!authLoading && !session) {
      const next = pathname && pathname !== "/login" ? `?next=${encodeURIComponent(pathname)}` : "";
      router.replace(`/login${next}`);
    }
  }, [authLoading, session, pathname, router]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  if (authLoading) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <RefreshCw className="size-5 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {ar ? "جارٍ التحقق من صلاحيات المشرف..." : "Verifying administrator session..."}
          </p>
        </div>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  if (!isAuthorized) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center">
          <ShieldAlert className="mx-auto size-8 text-amber-600 dark:text-amber-400" />
          <h1 className="mt-4 text-lg font-semibold text-foreground">
            {ar ? "صلاحيات غير كافية" : "Administrator access required"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {ar
              ? `الحساب ${session.email} لا يملك صلاحية admin أو super_admin للوصول إلى لوحة إدارة المنصة.`
              : `The account ${session.email} does not have admin or super_admin privileges for this console.`}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={async () => {
                await logout();
                router.replace("/login");
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary px-5 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              <LogOut className="size-4" />
              {ar ? "تسجيل الخروج" : "Sign out"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeNav = NAV_ITEMS.find((item) =>
    item.href === "/" ? pathname === "/" : pathname?.startsWith(item.href),
  ) ?? NAV_ITEMS[0];

  const isStreamConnected = streamState.status === "connected";
  const dbHealthy = systemStatus?.database.status === "connected";

  const renderSidebarContent = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-sidebar-border px-4">
        <Link
          href="/"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-2.5 text-sidebar-foreground transition-opacity hover:opacity-80"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <ShieldCheck className="size-4" />
          </span>
          <span className="truncate text-sm font-semibold whitespace-nowrap">
            {ar ? "ممكن · الإدارة العليا" : "Momken Admin"}
          </span>
        </Link>
        {onNavigate && (
          <button
            type="button"
            onClick={onNavigate}
            aria-label={ar ? "إغلاق القائمة" : "Close navigation menu"}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground lg:hidden"
          >
            <X className="size-5" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label={ar ? "تنقل الإدارة" : "Admin navigation"}>
        <ul className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/" ? pathname === "/" : Boolean(pathname?.startsWith(item.href));
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-150 lg:min-h-[38px] ${
                    active
                      ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
                      : "font-medium text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                  }`}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="truncate">{ar ? item.labelAr : item.labelEn}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="shrink-0 space-y-3 border-t border-sidebar-border p-4">
        {systemStatus && (
          <div className="space-y-1 text-xs text-muted-foreground">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <Activity
                  className={`size-3.5 ${
                    isStreamConnected && dbHealthy ? "text-[#10a37f]" : "text-amber-600 dark:text-amber-400"
                  }`}
                />
                <span>
                  {isStreamConnected
                    ? ar
                      ? "بث مباشر"
                      : "Live stream"
                    : streamState.status === "reconnecting"
                      ? ar
                        ? `إعادة #${streamState.attempt}`
                        : `Retry #${streamState.attempt}`
                      : ar
                        ? "غير متصل"
                        : "Offline"}
                </span>
              </span>
              <span className="font-mono tabular-nums" dir="ltr">
                {formatLatencyMs(systemStatus.database.latency_ms)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>{systemStatus.database.engine === "postgres" ? "PostgreSQL" : "SQLite"}</span>
              <span className="font-mono tabular-nums" dir={ar ? "rtl" : "ltr"}>
                {formatUptime(systemStatus.uptime_seconds, ar ? "ar" : "en")}
              </span>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-t border-sidebar-border pt-3">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-sidebar-foreground">{session.name}</p>
            <p className="truncate text-start text-[11px] text-muted-foreground" dir="ltr">
              {session.role}
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              onNavigate?.();
              await logout();
              router.replace("/login");
            }}
            aria-label={ar ? "تسجيل الخروج" : "Sign out"}
            className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground lg:min-h-[34px] lg:min-w-[34px]"
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-svh bg-background text-foreground">
      {/* Desktop sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:start-0 lg:z-30 lg:flex lg:w-64 lg:flex-col lg:border-e lg:border-sidebar-border lg:bg-sidebar">
        {renderSidebarContent()}
      </aside>

      {/* Mobile & Tablet drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <button
            type="button"
            aria-label={ar ? "إغلاق القائمة" : "Close backdrop"}
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
          />
          <aside className="fixed inset-y-0 start-0 z-10 w-[min(18rem,84vw)] border-e border-sidebar-border bg-sidebar shadow-xl">
            {renderSidebarContent(() => setMobileMenuOpen(false))}
          </aside>
        </div>
      )}

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col lg:ps-64">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-background/90 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label={ar ? "فتح قائمة التنقل" : "Open navigation menu"}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-foreground hover:bg-muted lg:hidden"
            >
              <Menu className="size-5" />
            </button>
            <h1 className="truncate text-base font-semibold whitespace-nowrap text-foreground">
              {ar ? activeNav.labelAr : activeNav.labelEn}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {!isStreamConnected && (
              <button
                type="button"
                onClick={reconnectStream}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap"
              >
                <RefreshCw className="size-3.5" />
                <span className="hidden sm:inline">
                  {ar ? "إعادة الاتصال" : "Reconnect"}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleLocale}
              aria-label={ar ? "Switch to English" : "التبديل إلى العربية"}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground whitespace-nowrap md:min-h-[36px]"
            >
              <Languages className="size-3.5" />
              <span>{ar ? "EN" : "عربي"}</span>
            </button>
            <ThemeToggleButton />
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-5 pb-24 sm:px-6 sm:pt-6 lg:px-8 lg:pb-10">
          {children}
        </main>

        {/* Mobile bottom thumb-zone bar (<= 15% aggregate sticky height with h-14 header) */}
        <nav
          aria-label={ar ? "تنقل سريع للجوال" : "Mobile quick navigation"}
          className="fixed inset-x-0 bottom-0 z-20 grid h-16 grid-cols-4 border-t border-border bg-background/95 backdrop-blur-md md:hidden"
        >
          {MOBILE_BOTTOM_ITEMS.map((item) => {
            const active =
              item.href === "/" ? pathname === "/" : Boolean(pathname?.startsWith(item.href));
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-1 text-[11px] transition-colors ${
                  active ? "font-semibold text-foreground" : "font-medium text-muted-foreground"
                }`}
              >
                <Icon className={`size-5 ${active ? "text-[#10a37f]" : ""}`} />
                <span className="max-w-full truncate px-1">{ar ? item.shortAr : item.shortEn}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
