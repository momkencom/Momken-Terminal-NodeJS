"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BellRing,
  Boxes,
  ChevronDown,
  Cloud,
  Command,
  Cpu,
  Database,
  Folder,
  Globe,
  Globe2,
  KeyRound,
  LayoutGrid,
  Moon,
  Network,
  Rocket,
  Server,
  ServerCog,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Terminal,
  TerminalSquare,
  Variable,
} from "lucide-react";
import { useTheme } from "next-themes";
import type { ReactNode } from "react";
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
  SidebarSeparator,
  SidebarTrigger,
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
    encryptedTitle: string;
    encryptedNotice: string;
    signOut: string;
    adminLabel: string;
    accountMenu: string;
    primaryNav: string;
    mobileNav: Record<"hosts" | "connect" | "terminal" | "files" | "settings", string>;
  }
> = {
  en: {
    titles: {
      connect: "Connect Agent",
      hosts: "Devices",
      terminal: "Terminal",
      files: "Files Manager",
      agents: "MCP access",
      gateway: "MCP Gateway",
      fleet: "Fleet overview",
      alerts: "Alerts center",
      device: "Device overview",
      control: "Device control",
      docker: "Docker",
      processes: "Processes",
      systemctl: "Systemctl",
      nginx: "Nginx",
      coolify: "Coolify",
      databases: "Databases",
      jobs: "Jobs & Alerts",
      secrets: "Secrets Vault",
      environment: "Environment Variables",
      audit: "Audit Log",
      settings: "Settings",
    },
    descriptions: {
      connect:
        "Enroll a device with Connector Agent and track registration and connectivity in one place.",
      hosts: "Devices connected and managed via Connector Agent.",
      terminal:
        "Interactive multi-tab shell over outbound Connector Agent with session history and tunnels.",
      files:
        "Browse, edit, upload, download, and manage remote files over outbound Connector Agent.",
      agents:
        "Manage MCP access, local integrations and the tool permissions available to agents.",
      gateway:
        "Single control layer routing AI agent calls across upstream MCP servers with encrypted auth, access policies, and unified audit logs.",
      fleet:
        "Real-time CPU, memory, disk, Agent health, and active alerts across all devices.",
      alerts:
        "Filter, acknowledge, resolve, and export fleet resource and offline Agent alerts.",
      device:
        "Real-time CPU and memory utilization, host identity and active resource alerts.",
      control:
        "Manage host identity, Connector Agent status, alert thresholds, privileged policy and guarded power actions.",
      docker:
        "Inspect containers and images, view live logs and perform authorized lifecycle actions.",
      processes:
        "Inspect active OS processes sorted by resource usage and send safe signals when needed.",
      systemctl:
        "Monitor systemd service units, inspect unit properties, read journalctl logs and control services.",
      nginx:
        "Inspect Nginx virtual hosts, discover listening services, run syntax checks and reload safely.",
      coolify:
        "Monitor Coolify core stack, Traefik proxy and managed application containers.",
      databases:
        "Review database services discovered through containers; this is not a SQL editor.",
      jobs:
        "Execute bounded remote commands with Vault secret injection and review resource alert history.",
      secrets:
        "Manage secrets centrally while keeping stored values write-only in the interface.",
      environment:
        "Organize environment variables and bind them to their authorized scope.",
      audit:
        "Search and export host operations, alerts, webhook deliveries, and Proxy Hub deploys.",
      settings:
        "Manage account, alert thresholds, webhook alerts, email delivery, workspace preferences and connected applications.",
    },
    groups: {
      WORKSPACE: "Workspace",
      OPERATIONS: "Operations",
      SECURITY: "Security & Vault",
      ACCOUNT: "Account",
    },
    workspace: "Operations Suite",
    workspaceSubtitle: "Devices & infrastructure",
    language: "العربية",
    appearance: "Toggle theme",
    online: "API connected",
    offline: "API unavailable",
    encryptedTitle: "Zero-trust vault",
    encryptedNotice: "Credentials and tokens are encrypted at rest.",
    signOut: "Sign out",
    adminLabel: "Account",
    accountMenu: "Account menu",
    primaryNav: "Primary navigation",
    mobileNav: {
      hosts: "Devices",
      connect: "Connect",
      terminal: "Terminal",
      files: "Files",
      settings: "Settings",
    },
  },
  ar: {
    titles: {
      connect: "ربط Agent",
      hosts: "الأجهزة",
      terminal: "الطرفية",
      files: "مدير الملفات",
      agents: "وصول MCP",
      gateway: "بوابة MCP الموحدة",
      fleet: "نظرة عامة على الأسطول",
      alerts: "مركز التنبيهات",
      device: "نظرة عامة على الجهاز",
      control: "التحكم وإدارة الجهاز",
      docker: "حاويات Docker",
      processes: "العمليات النشطة",
      systemctl: "خدمات Systemctl",
      nginx: "خادم Nginx",
      coolify: "منصة Coolify",
      databases: "قواعد البيانات",
      jobs: "المهام والتنبيهات",
      secrets: "خزنة الأسرار",
      environment: "متغيرات البيئة",
      audit: "سجل التدقيق",
      settings: "الإعدادات",
    },
    descriptions: {
      connect:
        "اربط جهازاً عبر Connector Agent، وتابع حالة التسجيل والاتصال من مكان واحد.",
      hosts: "الأجهزة المرتبطة والمدارة عبر Connector Agent.",
      terminal:
        "طرفية تفاعلية متعددة التبويبات عبر Connector Agent مع سجل الجلسات وتحويل المنافذ.",
      files:
        "تصفح وتحرير ورفع وتنزيل وإدارة الملفات البعيدة عبر Connector Agent.",
      agents:
        "إدارة وصول MCP والتكاملات المحلية وصلاحيات الأدوات المتاحة للوكلاء.",
      gateway:
        "نقطة تحكم موحدة لتوجيه استدعاءات وكلاء الذكاء الاصطناعي عبر خوادم MCP مع حقن الاعتمادات، وسياسات الوصول، وسجل تدقيق موحد.",
      fleet:
        "استهلاك المعالج والذاكرة والقرص وحالة Connector Agent والتنبيهات النشطة لجميع الأجهزة.",
      alerts:
        "تصفية تنبيهات الموارد وانقطاع اتصال Agent والإقرار بها وحلها وتصديرها بصيغة CSV.",
      device: "استهلاك المعالج والذاكرة في الوقت الفعلي وهوية الجهاز والتنبيهات النشطة.",
      control:
        "إدارة هوية الجهاز وحالة Connector Agent وحدود التنبيهات والسياسات المميزة وإجراءات الطاقة المحمية.",
      docker: "استعراض الحاويات والصور والسجلات وتنفيذ إجراءات التشغيل المصرّح بها.",
      processes: "مراقبة عمليات النظام حسب استهلاك المعالج والذاكرة مع إمكانية إرسال إشارات آمنة.",
      systemctl:
        "مراقبة وحدات systemd وعرض خصائصها وسجلات journalctl وإدارة حالتها.",
      nginx:
        "استعراض مواقع Nginx واكتشاف الخدمات المستمعة وفحص الإعدادات وإعادة التحميل بأمان.",
      coolify:
        "مراقبة حزمة Coolify الأساسية وخادم Traefik وحاويات التطبيقات المدارة.",
      databases:
        "استعراض خدمات قواعد البيانات المكتشفة عبر الحاويات؛ لا تتضمن هذه الصفحة محرر SQL.",
      jobs:
        "تشغيل مهام عن بُعد مع حقن الأسرار من الخزنة ومتابعة سجل التنفيذ والتنبيهات.",
      secrets:
        "إدارة الأسرار مركزياً مع إظهار البيانات الوصفية دون كشف القيم المخزنة.",
      environment: "تنظيم متغيرات البيئة وربطها بنطاق الاستخدام المصرّح به.",
      audit:
        "البحث والتصدير في عمليات الأجهزة والتنبيهات وتسليمات Webhook ونشر Proxy Hub.",
      settings:
        "إعدادات الحساب وحدود التنبيهات وتنبيهات Webhook وتفضيلات اللغة والمظهر والبريد والتطبيقات المتصلة.",
    },
    groups: {
      WORKSPACE: "مساحة العمل",
      OPERATIONS: "العمليات",
      SECURITY: "الأمان والأسرار",
      ACCOUNT: "الحساب",
    },
    workspace: "مساحة العمليات",
    workspaceSubtitle: "الأجهزة والبنية التحتية",
    language: "English",
    appearance: "تغيير المظهر",
    online: "واجهة API متصلة",
    offline: "واجهة API غير متاحة",
    encryptedTitle: "حماية البيانات",
    encryptedNotice: "يتم تشفير بيانات الاعتماد قبل تخزينها.",
    signOut: "تسجيل الخروج",
    adminLabel: "الحساب",
    accountMenu: "قائمة الحساب",
    primaryNav: "التنقل الرئيسي",
    mobileNav: {
      hosts: "الأجهزة",
      connect: "ربط",
      terminal: "الطرفية",
      files: "الملفات",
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
      { id: "connect", icon: Cloud },
      { id: "hosts", icon: Server },
      { id: "terminal", icon: Terminal },
      { id: "files", icon: Folder },
      { id: "agents", icon: Command },
      { id: "gateway", icon: Network },
    ],
  },
  {
    label: "OPERATIONS",
    items: [
      { id: "fleet", icon: LayoutGrid },
      { id: "alerts", icon: BellRing },
      { id: "device", icon: Activity },
      { id: "control", icon: SlidersHorizontal },
      { id: "docker", icon: Boxes },
      { id: "processes", icon: Cpu },
      { id: "systemctl", icon: ServerCog },
      { id: "nginx", icon: Globe },
      { id: "coolify", icon: Rocket },
      { id: "databases", icon: Database },
      { id: "jobs", icon: TerminalSquare },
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
    items: [{ id: "settings", icon: Settings }],
  },
];

export function WorkspaceShell({
  children,
  sectionOverride,
}: {
  children: ReactNode;
  sectionOverride?: WorkspaceSection;
}) {
  const pathname = usePathname();
  const { locale, isRTL, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const themeMounted = useHydrated();
  const { hosts, apiOnline, profile } = useWorkspace();

  const activeSection: WorkspaceSection =
    sectionOverride ?? getWorkspaceSectionFromURL(pathname, "") ?? "connect";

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
          <SidebarHeader className="gap-4 p-4">
            <Link
              href={workspaceRouteBySection.hosts}
              className="flex items-center gap-2.5 px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
            >
              <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                <Cloud className="size-4.5" />
              </div>
              <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
                <div className="truncate text-sm font-semibold tracking-tight text-foreground">
                  Momken Terminal
                </div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {t.workspaceSubtitle}
                </div>
              </div>
            </Link>
          </SidebarHeader>
          <SidebarSeparator />
          <SidebarContent className="px-2 py-2">
            {navGroups.map((group) => (
              <SidebarGroup key={group.label} className="py-1.5">
                <SidebarGroupLabel className="px-2 text-[11px] font-medium text-muted-foreground">
                  {t.groups[group.label] ?? group.label}
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {group.items
                      .filter((item) =>
                        primaryWorkspaceSections.includes(item.id),
                      )
                      .map((item) => {
                        const Icon = item.icon;
                        const href = workspaceRouteBySection[item.id];
                        return (
                          <SidebarMenuItem key={item.id}>
                            <SidebarMenuButton
                              isActive={activeSection === item.id}
                              tooltip={t.titles[item.id]}
                              render={<Link href={href} />}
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
                          </SidebarMenuItem>
                        );
                      })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}
          </SidebarContent>
          <SidebarFooter className="gap-2 p-3">
            <div className="rounded-lg border border-border bg-card p-3 group-data-[collapsible=icon]:hidden">
              <div className="mb-1 flex items-center gap-2 text-xs font-medium text-foreground">
                <ShieldCheck className="size-4 text-primary" />
                {t.encryptedTitle}
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {t.encryptedNotice}
              </p>
            </div>
            <Separator />
            <div className="flex items-center gap-2.5 px-1 py-1 group-data-[collapsible=icon]:justify-center">
              <div className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-xs font-semibold text-primary">
                {getProfileInitials(profile.name, profile.email)}
              </div>
              <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
                <div className="truncate text-xs font-medium text-foreground">
                  {getProfileDisplayName(profile)}
                </div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {profile.email || "—"}
                </div>
              </div>
            </div>
          </SidebarFooter>
        </Sidebar>

        <SidebarInset className="min-h-svh min-w-0 bg-background">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border/80 bg-card/90 px-3 backdrop-blur-md supports-[backdrop-filter]:bg-card/80 sm:px-6 lg:px-8">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
              <SidebarTrigger className="size-10 shrink-0 rounded-lg sm:size-9" />
              <Separator
                orientation="vertical"
                className="hidden h-5 sm:block"
              />
              <div className="min-w-0 sm:hidden">
                <p className="truncate text-sm font-semibold text-foreground">
                  {currentTitle}
                </p>
              </div>
              <Breadcrumb className="hidden sm:flex">
                <BreadcrumbList className="text-xs">
                  <BreadcrumbItem>
                    <Link
                      href={workspaceRouteBySection.hosts}
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Momken Terminal
                    </Link>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbPage className="font-medium text-foreground">
                      {currentTitle}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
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
                className="hidden h-9 gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium sm:inline-flex"
              >
                <Globe2 className="size-3.5" />
                <span>{t.language}</span>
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
                  <span className="hidden whitespace-nowrap text-xs font-medium sm:inline">
                    {getProfileDisplayName(profile)}
                  </span>
                  <ChevronDown className="hidden size-3.5 text-muted-foreground sm:block" />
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
                  <DropdownMenuItem render={<Link href="/settings" />}>
                    {t.titles.settings}
                  </DropdownMenuItem>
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

          <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-5 px-3.5 py-5 pb-24 sm:gap-6 sm:px-6 md:pb-8 lg:px-8">
            <WorkspacePageHeader
              eyebrow={t.workspace}
              title={currentTitle}
              description={currentDescription}
              statusLabel={apiOnline ? t.online : t.offline}
              status={apiOnline ? "online" : "offline"}
            />

            {children}

            <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border/80 pt-4 text-xs text-muted-foreground">
              <span>© 2026 Momken Terminal</span>
              <div className="flex flex-wrap items-center gap-4">
                <Link
                  href={workspaceRouteBySection.hosts}
                  className="hover:text-foreground"
                >
                  {t.titles.hosts}
                </Link>
                <Link
                  href={workspaceRouteBySection.fleet}
                  className="hover:text-foreground"
                >
                  {t.titles.fleet}
                </Link>
                <Link
                  href={workspaceRouteBySection.agents}
                  className="hover:text-foreground"
                >
                  {t.titles.agents}
                </Link>
                <Link
                  href={workspaceRouteBySection.settings}
                  className="hover:text-foreground"
                >
                  {t.titles.settings}
                </Link>
              </div>
            </footer>
          </main>
        </SidebarInset>

        <nav
          aria-label={t.primaryNav}
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 gap-1 border-t border-border/90 bg-card/95 px-1.5 pt-1.5 pb-[calc(env(safe-area-inset-bottom)+0.35rem)] backdrop-blur-xl md:hidden"
        >
          {([
            { id: "hosts" as const, icon: Server },
            { id: "connect" as const, icon: Cloud },
            { id: "terminal" as const, icon: Terminal },
            { id: "files" as const, icon: Folder },
            { id: "settings" as const, icon: Settings },
          ]).map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <Link
                key={item.id}
                href={workspaceRouteBySection[item.id]}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[10px] font-medium transition-colors ${
                  active
                    ? "bg-primary/12 font-semibold text-primary"
                    : "text-muted-foreground hover:bg-muted"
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
