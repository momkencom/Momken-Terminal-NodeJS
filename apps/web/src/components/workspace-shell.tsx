"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  createReconnectingSseClient,
  type ReconnectingSseClient,
} from "@/lib/sse-reconnect";
import {
  LiveEventsDrawer,
  type LiveFeedEvent,
  type LiveStreamStatus,
} from "@/components/live-events-drawer";
import {
  BellRing,
  ChevronDown,
  Cloud,
  Command,
  Globe2,
  KeyRound,
  LayoutGrid,
  Moon,
  Network,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Store,
  Sun,
  TerminalSquare,
  Variable,
} from "lucide-react";
import { useTheme } from "next-themes";
import type { ReactNode } from "react";
import { useAppConfig } from "@/components/app-config-provider";
import { WorkspacePageHeader } from "@/components/workspace-components";
import { WorkspaceCommandPalette } from "@/components/workspace-command-palette";
import { useWorkspace } from "@/components/workspace-context";
import { type Locale, useLocale } from "@/lib/preferences";
import { getProfileDisplayName, getProfileInitials } from "@/lib/profile";
import { shouldShowSunIcon, useHydrated } from "@/lib/theme-hydration";
import {
  getWorkspaceSectionFromURL,
  primaryWorkspaceSections,
  workspaceRouteBySection,
  type WorkspaceSection,
} from "@/lib/workspace-navigation";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const shellCopy: Record<
  Locale,
  {
    titles: Record<WorkspaceSection, string>;
    descriptions: Record<WorkspaceSection, string>;
    groups: Record<string, string>;
    workspace: string;
    workspaceSubtitle: string;
    language: string;
    appearance: string;
    online: string;
    offline: string;
    encryptedNotice: string;
    signOut: string;
    accountMenu: string;
    primaryNav: string;
    mobileNav: Record<"fleet" | "hosts" | "connect" | "agents" | "settings", string>;
  }
> = {
  en: {
    titles: {
      fleet: "Fleet overview",
      hosts: "Devices",
      connect: "Connect Agent",
      alerts: "Alerts center",
      jobs: "Jobs & Alerts",
      device: "Device overview",
      control: "Device control",
      agents: "MCP access",
      gateway: "MCP Gateway",
      marketplace: "Marketplace",
      secrets: "Secrets Vault",
      environment: "Environment Variables",
      audit: "Audit Log",
      settings: "Settings",
      billing: "Billing & Quotas",
      admin: "Admin Console",
    },
    descriptions: {
      fleet:
        "Real-time CPU, memory, disk, Agent health, and active alerts across all devices.",
      hosts: "Devices connected and managed via Connector Agent.",
      connect:
        "Enroll a device with Connector Agent and track registration and connectivity in one place.",
      alerts:
        "Filter, acknowledge, resolve, and export fleet resource and offline Agent alerts.",
      jobs:
        "Execute bounded remote commands with Vault secret injection and review resource alert history.",
      device:
        "Real-time CPU and memory utilization, host identity and active resource alerts.",
      control:
        "Manage host identity, Connector Agent status, alert thresholds, privileged policy and guarded power actions.",
      agents:
        "Manage MCP access, local integrations and the tool permissions available to agents.",
      gateway:
        "Single control layer routing AI agent calls across upstream MCP servers with encrypted auth, access policies, and unified audit logs.",
      marketplace:
        "Discover, scan, and bind external MCP servers and OpenAPI REST APIs into your unified MCP Gateway with one click.",
      secrets:
        "Manage secrets centrally while keeping stored values write-only in the interface.",
      environment:
        "Organize environment variables and bind them to their authorized scope.",
      audit:
        "Search and export host operations, alerts, and webhook deliveries.",
      settings:
        "Manage account, alert thresholds, webhook alerts, email delivery, workspace preferences and connected applications.",
      billing:
        "Track plan usage limits, review 7-day MCP traffic, compare plans, and manage connected official OAuth accounts.",
      admin:
        "Govern platform users, subscription plans, marketplace catalog, OAuth providers, and active account connections.",
    },
    groups: {
      WORKSPACE: "Workspace",
      AI: "AI & MCP",
      SECURITY: "Security & Vault",
      ACCOUNT: "Account",
    },
    workspace: "Operations Suite",
    workspaceSubtitle: "Devices & infrastructure",
    language: "العربية",
    appearance: "Toggle theme",
    online: "API connected",
    offline: "API unavailable",
    encryptedNotice: "Credentials encrypted at rest.",
    signOut: "Sign out",
    accountMenu: "Account menu",
    primaryNav: "Primary navigation",
    mobileNav: {
      fleet: "Fleet",
      hosts: "Devices",
      connect: "Connect",
      agents: "MCP",
      settings: "Settings",
    },
  },
  ar: {
    titles: {
      fleet: "نظرة عامة على الأسطول",
      hosts: "الأجهزة",
      connect: "ربط Agent",
      alerts: "مركز التنبيهات",
      jobs: "المهام والتنبيهات",
      device: "نظرة عامة على الجهاز",
      control: "التحكم وإدارة الجهاز",
      agents: "وصول MCP",
      gateway: "بوابة MCP الموحدة",
      marketplace: "متجر التطبيقات",
      secrets: "خزنة الأسرار",
      environment: "متغيرات البيئة",
      audit: "سجل التدقيق",
      settings: "الإعدادات",
      billing: "الفوترة والباقات",
      admin: "لوحة الإدارة",
    },
    descriptions: {
      fleet:
        "استهلاك المعالج والذاكرة والقرص وحالة Connector Agent والتنبيهات النشطة لجميع الأجهزة.",
      hosts: "الأجهزة المرتبطة والمدارة عبر Connector Agent.",
      connect:
        "اربط جهازاً عبر Connector Agent، وتابع حالة التسجيل والاتصال من مكان واحد.",
      alerts:
        "تصفية تنبيهات الموارد وانقطاع اتصال Agent والإقرار بها وحلها وتصديرها بصيغة CSV.",
      jobs:
        "تشغيل مهام عن بُعد مع حقن الأسرار من الخزنة ومتابعة سجل التنفيذ والتنبيهات.",
      device: "استهلاك المعالج والذاكرة في الوقت الفعلي وهوية الجهاز والتنبيهات النشطة.",
      control:
        "إدارة هوية الجهاز وحالة Connector Agent وحدود التنبيهات والسياسات المميزة وإجراءات الطاقة المحمية.",
      agents:
        "إدارة وصول MCP والتكاملات المحلية وصلاحيات الأدوات المتاحة للوكلاء.",
      gateway:
        "نقطة تحكم موحدة لتوجيه استدعاءات وكلاء الذكاء الاصطناعي عبر خوادم MCP مع حقن الاعتمادات، وسياسات الوصول، وسجل تدقيق موحد.",
      marketplace:
        "اكتشف وافحص واربط خوادم MCP وواجهات OpenAPI/REST الخارجية ببوابة MCP الموحدة بنقرة واحدة.",
      secrets:
        "إدارة الأسرار مركزياً مع إظهار البيانات الوصفية دون كشف القيم المخزنة.",
      environment: "تنظيم متغيرات البيئة وربطها بنطاق الاستخدام المصرّح به.",
      audit:
        "البحث والتصدير في عمليات الأجهزة والتنبيهات وتسليمات Webhook.",
      settings:
        "إعدادات الحساب وحدود التنبيهات وتنبيهات Webhook وتفضيلات اللغة والمظهر والبريد والتطبيقات المتصلة.",
      billing:
        "متابعة حدود الباقة والاستهلاك الفعلي وحركة MCP خلال 7 أيام ومقارنة الباقات وإدارة الحسابات الرسمية المرتبطة.",
      admin:
        "إدارة مستخدمي المنصة والباقات وتطبيقات المتجر ومزودي OAuth والحسابات المتصلة وسجل التدقيق.",
    },
    groups: {
      WORKSPACE: "مساحة العمل",
      AI: "الذكاء الاصطناعي وMCP",
      SECURITY: "الأمان والأسرار",
      ACCOUNT: "الحساب",
    },
    workspace: "مساحة العمليات",
    workspaceSubtitle: "الأجهزة والبنية التحتية",
    language: "English",
    appearance: "تغيير المظهر",
    online: "واجهة API متصلة",
    offline: "واجهة API غير متاحة",
    encryptedNotice: "يتم تشفير بيانات الاعتماد قبل تخزينها.",
    signOut: "تسجيل الخروج",
    accountMenu: "قائمة الحساب",
    primaryNav: "التنقل الرئيسي",
    mobileNav: {
      fleet: "الأسطول",
      hosts: "الأجهزة",
      connect: "ربط",
      agents: "MCP",
      settings: "الإعدادات",
    },
  },
};

const navGroups: {
  label: string;
  items: { id: WorkspaceSection; icon: typeof Server }[];
}[] = [
  {
    label: "WORKSPACE",
    items: [
      { id: "fleet", icon: LayoutGrid },
      { id: "hosts", icon: Server },
      { id: "connect", icon: Cloud },
      { id: "alerts", icon: BellRing },
      { id: "jobs", icon: TerminalSquare },
    ],
  },
  {
    label: "AI",
    items: [
      { id: "agents", icon: Command },
      { id: "gateway", icon: Network },
      { id: "marketplace", icon: Store },
    ],
  },
  {
    label: "SECURITY",
    items: [
      { id: "secrets", icon: KeyRound },
      { id: "environment", icon: Variable },
      { id: "audit", icon: ShieldAlert },
    ],
  },
  {
    label: "ACCOUNT",
    items: [
      { id: "settings", icon: Settings },
      { id: "admin", icon: Shield },
    ],
  },
];

function NavMenuContent({
  unreadAuditCount,
  onClearUnreadAudit,
}: {
  unreadAuditCount: number;
  onClearUnreadAudit: () => void;
}) {
  const pathname = usePathname();
  const { locale } = useLocale();
  const { hosts, profile } = useWorkspace();
  const isAdminUser = profile.role === "admin" || profile.role === "super_admin";
  const { isMobile, setOpenMobile } = useSidebar();

  const activeSection: WorkspaceSection =
    getWorkspaceSectionFromURL(pathname, "") ?? "fleet";

  const t = shellCopy[locale];

  return (
    <>
      <SidebarHeader className="gap-2 px-3 py-3">
        <Link
          href={workspaceRouteBySection.fleet}
          onClick={() => {
            if (isMobile) setOpenMobile(false);
          }}
          className="flex items-center gap-2.5 px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg"
        >
          <div className="grid size-8 shrink-0 place-items-center rounded-xl bg-foreground text-background">
            <Cloud className="size-4" />
          </div>
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <div className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
              {locale === "ar" ? "منصة مؤمكن" : "Momken Terminal"}
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              {locale === "ar" ? "الأجهزة والبنية التحتية" : "Devices & infrastructure"}
            </div>
          </div>
        </Link>
      </SidebarHeader>
      <SidebarContent className="gap-0.5 px-2.5 py-1">
        {navGroups.map((group) => (
          <SidebarGroup key={group.label} className="py-1">
            <SidebarGroupLabel className="h-6 px-2 text-[11px] font-medium text-muted-foreground">
              {t.groups[group.label] ?? group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items
                  .filter(
                    (item) =>
                      primaryWorkspaceSections.includes(item.id) &&
                      (item.id !== "admin" || isAdminUser),
                  )
                  .map((item) => {
                    const Icon = item.icon;
                    const href = workspaceRouteBySection[item.id];
                    const isActive =
                      activeSection === item.id ||
                      (item.id === "hosts" &&
                        (activeSection === "device" || activeSection === "control")) ||
                      (item.id === "settings" && activeSection === "billing");
                    return (
                      <SidebarMenuItem key={item.id}>
                        <SidebarMenuButton
                          isActive={isActive}
                          tooltip={t.titles[item.id]}
                          render={
                            <Link
                              href={href}
                                onClick={() => {
                                  if (item.id === "audit") onClearUnreadAudit();
                                  if (isMobile) setOpenMobile(false);
                                }}
                            />
                          }
                        >
                          <Icon />
                          <span className="truncate">
                            {t.titles[item.id]}
                          </span>
                        </SidebarMenuButton>
                        {item.id === "hosts" && hosts.length > 0 && (
                          <SidebarMenuBadge className="tabular-nums">
                            {hosts.length}
                          </SidebarMenuBadge>
                        )}
                        {item.id === "audit" &&
                          unreadAuditCount > 0 &&
                          activeSection !== "audit" && (
                            <SidebarMenuBadge className="tabular-nums">
                              {unreadAuditCount}
                            </SidebarMenuBadge>
                          )}
                      </SidebarMenuItem>
                    );
                  })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="gap-2 p-3">
        <div className="flex items-center gap-2 px-2 py-1 text-[11px] text-muted-foreground group-data-[collapsible=icon]:hidden">
          <ShieldCheck className="size-3.5 shrink-0 text-[#10a37f]" />
          <span className="leading-snug">{t.encryptedNotice}</span>
        </div>
        <Separator className="bg-sidebar-border" />
        <div className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-sidebar-accent group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <div className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-[11px] font-semibold text-background">
            {getProfileInitials(profile.name, profile.email)}
          </div>
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <div className="truncate text-xs font-medium text-sidebar-foreground">
              {getProfileDisplayName(profile)}
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              {profile.email || "—"}
            </div>
          </div>
        </div>
      </SidebarFooter>
    </>
  );
}

export function WorkspaceShell({
  children,
  sectionOverride,
}: {
  children: ReactNode;
  sectionOverride?: WorkspaceSection;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, isRTL, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const themeMounted = useHydrated();
  const { apiOnline, profile } = useWorkspace();
  const appConfig = useAppConfig();
  const isAdminUser = profile.role === "admin" || profile.role === "super_admin";

  const activeSection: WorkspaceSection =
    sectionOverride ?? getWorkspaceSectionFromURL(pathname, "") ?? "fleet";
  const watchSecurityAuditStream =
    activeSection === "secrets" || activeSection === "environment";
  const [unreadAuditCount, setUnreadAuditCount] = useState(0);
  const [liveEvents, setLiveEvents] = useState<LiveFeedEvent[]>([]);
  const [unreadLiveCount, setUnreadLiveCount] = useState(0);
  const [streamStatus, setStreamStatus] = useState<LiveStreamStatus>("connecting");
  const drawerOpenRef = useRef(false);
  const sseClientRef = useRef<ReconnectingSseClient | null>(null);
  const lastAuditToastAtRef = useRef(0);
  const isRtlRef = useRef(isRTL);
  const routerRef = useRef(router);
  const watchSecurityAuditRef = useRef(watchSecurityAuditStream);
  useEffect(() => {
    isRtlRef.current = isRTL;
    routerRef.current = router;
    watchSecurityAuditRef.current = watchSecurityAuditStream;
  }, [isRTL, router, watchSecurityAuditStream]);

  useEffect(() => {
    if (typeof EventSource === "undefined") {
      return;
    }

    const pushLiveEvent = (event: LiveFeedEvent) => {
      setLiveEvents((prev) => [event, ...prev].slice(0, 80));
      if (!drawerOpenRef.current) {
        setUnreadLiveCount((count) => Math.min(count + 1, 99));
      }
    };

    const client = createReconnectingSseClient({
      url: "/api/v1/events/stream",
      withCredentials: true,
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      jitterRatio: 0.25,
      onStateChange: (state) => {
        if (state.status === "connected") setStreamStatus("connected");
        else if (state.status === "connecting") setStreamStatus("connecting");
        else if (state.status === "reconnecting") setStreamStatus("reconnecting");
        else if (state.status === "paused") setStreamStatus("paused");
        else setStreamStatus("offline");
      },
      events: {
        "job.updated": (event) => {
          try {
            const payload = JSON.parse(event.data) as {
              jobId?: string;
              source?: string;
              hostId?: string;
              status?: string;
              updatedAt?: string;
            };
            if (!payload || typeof payload.status !== "string") return;
            const ar = isRtlRef.current;
            const statusText = payload.status;
            pushLiveEvent({
              id: `job-${payload.jobId ?? "evt"}-${payload.updatedAt ?? Date.now()}`,
              kind: "job",
              title: ar ? `تحديث مهمة: ${statusText}` : `Job ${statusText}`,
              detail: `${payload.source ?? "remote_job"} · ${payload.jobId ? payload.jobId.slice(0, 8) : "—"}`,
              severity:
                statusText === "failed"
                  ? "error"
                  : statusText === "finished" || statusText === "completed"
                    ? "ok"
                    : "info",
              timestamp: payload.updatedAt || new Date().toISOString(),
              href: workspaceRouteBySection.jobs,
            });
          } catch {
            // ignore malformed frame
          }
        },
        "alert.updated": (event) => {
          try {
            const payload = JSON.parse(event.data) as {
              hostId?: string;
              alertId?: number;
              status?: "active" | "acknowledged" | "resolved";
              severity?: string;
              metric?: string;
              updatedAt?: string;
            };
            if (!payload || typeof payload.status !== "string") return;
            const ar = isRtlRef.current;
            pushLiveEvent({
              id: `alert-${payload.alertId ?? "evt"}-${payload.updatedAt ?? Date.now()}`,
              kind: "alert",
              title: ar
                ? `تنبيه ${payload.metric ?? "موارد"}: ${payload.status}`
                : `${payload.metric ?? "Resource"} alert ${payload.status}`,
              detail: `${payload.severity ?? "warning"} · ${payload.hostId ? payload.hostId.slice(0, 8) : "fleet"}`,
              severity:
                payload.status === "resolved"
                  ? "ok"
                  : payload.severity === "critical"
                    ? "error"
                    : "warning",
              timestamp: payload.updatedAt || new Date().toISOString(),
              href: workspaceRouteBySection.alerts,
            });
          } catch {
            // ignore malformed frame
          }
        },
        "audit.logged": (event) => {
          try {
            const payload = JSON.parse(event.data) as {
              action?: string;
              status?: "ok" | "warning" | "error";
              category?: string;
              actor?: string;
              resourceType?: string;
              createdAt?: string;
            };
            if (!payload || typeof payload.action !== "string") return;
            const ar = isRtlRef.current;
            pushLiveEvent({
              id: `audit-${payload.action}-${payload.createdAt ?? Date.now()}`,
              kind: "audit",
              title: payload.action,
              detail: `${payload.category ?? "audit"} · ${payload.resourceType ?? "workspace"}`,
              severity:
                payload.status === "error"
                  ? "error"
                  : payload.status === "warning"
                    ? "warning"
                    : "ok",
              timestamp: payload.createdAt || new Date().toISOString(),
              href: workspaceRouteBySection.audit,
            });

            setUnreadAuditCount((count) => count + 1);

            if (!watchSecurityAuditRef.current) return;
            const now = Date.now();
            if (now - lastAuditToastAtRef.current < 3_000) return;
            lastAuditToastAtRef.current = now;

            const title = ar
              ? `حدث تدقيق جديد: ${payload.action}`
              : `New audit event: ${payload.action}`;
            const actionOption = {
              label: ar ? "عرض السجل" : "View log",
              onClick: () => {
                setUnreadAuditCount(0);
                routerRef.current.push(workspaceRouteBySection.audit);
              },
            };

            if (payload.status === "error") {
              toast.error(title, { action: actionOption });
            } else if (payload.status === "warning") {
              toast.warning(title, { action: actionOption });
            } else {
              toast.info(title, { action: actionOption });
            }
          } catch {
            // ignore malformed frame
          }
        },
      },
    });
    sseClientRef.current = client;

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      client.pause();
    } else {
      client.connect();
    }

    const handleOnline = () => client.reconnectNow();
    const handleOffline = () => client.pause();
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      client.close();
      sseClientRef.current = null;
    };
  }, []);

  const t = shellCopy[locale];
  const currentTitle = t.titles[activeSection];
  const currentDescription = t.descriptions[activeSection];

  return (
    <div
      dir={isRTL ? "rtl" : "ltr"}
      className="min-h-svh bg-background text-foreground selection:bg-primary/15"
    >
      <SidebarProvider defaultOpen>
        <Sidebar
          side={isRTL ? "right" : "left"}
          variant="sidebar"
          collapsible="icon"
          dir={isRTL ? "rtl" : "ltr"}
        >
          <NavMenuContent
            unreadAuditCount={unreadAuditCount}
            onClearUnreadAudit={() => setUnreadAuditCount(0)}
          />
        </Sidebar>

        <SidebarInset className="min-h-svh min-w-0 bg-background">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border/70 bg-background/85 px-3 backdrop-blur-md supports-[backdrop-filter]:bg-background/75 sm:px-6 lg:px-8">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
              <SidebarTrigger className="size-10 shrink-0 rounded-xl sm:size-9" />
              <Separator
                orientation="vertical"
                className="hidden h-4 sm:block"
              />
              <div className="min-w-0 lg:hidden">
                <p className="truncate text-sm font-semibold text-foreground">
                  {currentTitle}
                </p>
              </div>
              <Breadcrumb className="hidden min-w-0 lg:flex">
                <BreadcrumbList className="min-w-0 flex-nowrap text-xs">
                  <BreadcrumbItem className="shrink-0">
                    <Link
                      href={workspaceRouteBySection.fleet}
                      className="whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {appConfig.name}
                    </Link>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator className="shrink-0" />
                  <BreadcrumbItem className="min-w-0">
                    <BreadcrumbPage className="truncate font-medium text-foreground">
                      {currentTitle}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <LiveEventsDrawer
                events={liveEvents}
                unreadCount={unreadLiveCount}
                status={streamStatus}
                onOpenChange={(open) => {
                  drawerOpenRef.current = open;
                  if (open) setUnreadLiveCount(0);
                }}
                onClear={() => setLiveEvents([])}
                onReconnect={() => sseClientRef.current?.reconnectNow()}
              />
              <WorkspaceCommandPalette />
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-10 rounded-lg sm:size-9"
                      aria-label={t.appearance}
                      onClick={() =>
                        setTheme(resolvedTheme === "dark" ? "light" : "dark")
                      }
                    />
                  }
                >
                  {shouldShowSunIcon(themeMounted, resolvedTheme) ? (
                    <Sun className="size-4" />
                  ) : (
                    <Moon className="size-4" />
                  )}
                </TooltipTrigger>
                <TooltipContent>{t.appearance}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-10 rounded-lg sm:hidden"
                      aria-label={t.language}
                      onClick={toggleLocale}
                    />
                  }
                >
                  <Globe2 className="size-4" />
                </TooltipTrigger>
                <TooltipContent>{t.language}</TooltipContent>
              </Tooltip>
              <Button
                variant="outline"
                size="sm"
                onClick={toggleLocale}
                className="hidden h-9 gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium lg:inline-flex"
              >
                <Globe2 className="size-3.5" />
                <span>{t.language}</span>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleLocale}
                aria-label={t.language}
                className="hidden size-9 rounded-lg sm:inline-flex lg:hidden"
              >
                <Globe2 className="size-4" />
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-10 rounded-lg sm:size-9 sm:w-auto sm:gap-2 sm:px-2.5"
                      aria-label={t.accountMenu}
                    />
                  }
                >
                  <Avatar size="sm">
                    <AvatarFallback>
                      {getProfileInitials(profile.name, profile.email)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden whitespace-nowrap text-xs font-medium lg:inline">
                    {getProfileDisplayName(profile)}
                  </span>
                  <ChevronDown className="hidden size-3.5 text-muted-foreground lg:block" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                  <DropdownMenuLabel>
                    <span className="block text-xs font-semibold">
                      {getProfileDisplayName(profile)}
                    </span>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {profile.email}
                    </span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem render={<Link href="/settings/billing" />}>
                    {t.titles.billing}
                  </DropdownMenuItem>
                  <DropdownMenuItem render={<Link href="/settings" />}>
                    {t.titles.settings}
                  </DropdownMenuItem>
                  {isAdminUser && (
                    <DropdownMenuItem render={<Link href="/admin" />}>
                      {t.titles.admin}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onClick={async () => {
                      await fetch("/api/v1/auth/logout", { method: "POST" });
                      window.location.replace("/login");
                    }}
                  >
                    {t.signOut}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-4 py-6 pb-24 sm:gap-7 sm:px-6 md:pb-10 lg:px-8">
            <WorkspacePageHeader
              eyebrow={t.workspace}
              title={currentTitle}
              description={currentDescription}
              statusLabel={apiOnline ? t.online : t.offline}
              status={apiOnline ? "online" : "offline"}
            />

            {children}

            <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-5 text-xs text-muted-foreground">
              <span dir="ltr">© {new Date().getFullYear()} {appConfig.name}</span>
              <div className="flex flex-wrap items-center gap-5">
                <Link
                  href={workspaceRouteBySection.fleet}
                  className="transition-colors hover:text-foreground"
                >
                  {t.titles.fleet}
                </Link>
                <Link
                  href={workspaceRouteBySection.hosts}
                  className="transition-colors hover:text-foreground"
                >
                  {t.titles.hosts}
                </Link>
                <Link
                  href={workspaceRouteBySection.agents}
                  className="transition-colors hover:text-foreground"
                >
                  {t.titles.agents}
                </Link>
                <Link
                  href={workspaceRouteBySection.settings}
                  className="transition-colors hover:text-foreground"
                >
                  {t.titles.settings}
                </Link>
              </div>
            </footer>
          </main>
        </SidebarInset>

        <nav
          aria-label={t.primaryNav}
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 gap-1 border-t border-border/80 bg-background/95 px-2 pt-1.5 pb-[calc(env(safe-area-inset-bottom)+0.35rem)] backdrop-blur-xl md:hidden"
        >
          {([
            { id: "fleet" as const, icon: LayoutGrid },
            { id: "hosts" as const, icon: Server },
            { id: "connect" as const, icon: Cloud },
            { id: "agents" as const, icon: Command },
            { id: "settings" as const, icon: Settings },
          ]).map((item) => {
            const Icon = item.icon;
            const active =
              activeSection === item.id ||
              (item.id === "hosts" &&
                (activeSection === "device" || activeSection === "control")) ||
              (item.id === "settings" && activeSection === "billing");
            return (
              <Link
                key={item.id}
                href={workspaceRouteBySection[item.id]}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-medium transition-colors ${
                  active
                    ? "bg-muted font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-muted/60"
                }`}
              >
                <Icon className="size-4.5" strokeWidth={active ? 2.25 : 1.75} />
                <span className="max-w-full truncate">{t.mobileNav[item.id]}</span>
              </Link>
            );
          })}
        </nav>
      </SidebarProvider>
    </div>
  );
}
