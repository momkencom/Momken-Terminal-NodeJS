"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  BellRing,
  BookOpenCheck,
  Boxes,
  Cloud,
  Command as CommandIcon,
  Cpu,
  Database,
  Folder,
  Globe,
  KeyRound,
  LayoutGrid,
  Network,
  Rocket,
  Search,
  Server,
  ServerCog,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Terminal,
  TerminalSquare,
  Variable,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { useWorkspace } from "@/components/workspace-context";
import { useLocale } from "@/lib/preferences";

type NavEntry = {
  href: string;
  labelEn: string;
  labelAr: string;
  keywords: string;
  icon: typeof Server;
};

const pages: NavEntry[] = [
  { href: "/connect", labelEn: "Connect device (Agent)", labelAr: "إضافة جهاز عبر Agent", keywords: "enroll agent connector add", icon: Cloud },
  { href: "/devices", labelEn: "Devices", labelAr: "الأجهزة", keywords: "hosts servers list inventory", icon: Server },
  { href: "/terminal", labelEn: "Terminal", labelAr: "الطرفية", keywords: "shell pty console agent", icon: Terminal },
  { href: "/files", labelEn: "Files & editor", labelAr: "الملفات والمحرر", keywords: "browser edit upload agent", icon: Folder },
  { href: "/agents", labelEn: "AI agents & MCP", labelAr: "وكلاء الذكاء الاصطناعي وMCP", keywords: "tokens oauth scopes", icon: CommandIcon },
  { href: "/agents/gateway", labelEn: "MCP Gateway control plane", labelAr: "لوحة تحكم بوابة MCP", keywords: "gateway policy proxy upstreams router audit", icon: Network },
  { href: "/agents/myshell", labelEn: "MyShell MCP docs & console", labelAr: "توثيق ومختبر MyShell MCP", keywords: "mcp test oauth2 pkce jsonrpc", icon: BookOpenCheck },
  { href: "/operations/fleet", labelEn: "Fleet overview", labelAr: "نظرة عامة على الأسطول", keywords: "fleet cpu memory disk overview summary", icon: LayoutGrid },
  { href: "/operations/alerts", labelEn: "Alerts center", labelAr: "مركز التنبيهات", keywords: "alerts acknowledge resolve offline csv", icon: BellRing },
  { href: "/operations/device", labelEn: "Device overview", labelAr: "نظرة عامة على الجهاز", keywords: "cpu memory charts metrics alerts", icon: Activity },
  { href: "/operations/control", labelEn: "Device control & thresholds", labelAr: "التحكم في الجهاز والحدود", keywords: "reboot policy override thresholds", icon: SlidersHorizontal },
  { href: "/operations/docker", labelEn: "Docker containers", labelAr: "حاويات Docker", keywords: "containers logs inspect", icon: Boxes },
  { href: "/operations/processes", labelEn: "Processes", labelAr: "العمليات", keywords: "ps pid cpu memory kill", icon: Cpu },
  { href: "/operations/systemctl", labelEn: "systemd services", labelAr: "خدمات systemd", keywords: "units journalctl restart", icon: ServerCog },
  { href: "/operations/nginx", labelEn: "Nginx & Proxy Hub", labelAr: "Nginx وProxy Hub", keywords: "reverse proxy discovery deploy", icon: Globe },
  { href: "/operations/coolify", labelEn: "Coolify", labelAr: "Coolify", keywords: "paas deploy apps", icon: Rocket },
  { href: "/operations/databases", labelEn: "Databases", labelAr: "قواعد البيانات", keywords: "postgres mysql redis", icon: Database },
  { href: "/operations/jobs", labelEn: "Background jobs", labelAr: "المهام الخلفية", keywords: "scripts history", icon: TerminalSquare },
  { href: "/security/secrets", labelEn: "Secrets vault", labelAr: "خزنة الأسرار", keywords: "credentials keys encrypted", icon: KeyRound },
  { href: "/security/environment", labelEn: "Environment variables", labelAr: "متغيرات البيئة", keywords: "env config", icon: Variable },
  { href: "/security/audit", labelEn: "Audit & activity log", labelAr: "سجل التدقيق والنشاط", keywords: "csv export history alerts webhooks", icon: ShieldAlert },
  { href: "/settings", labelEn: "Settings & webhooks", labelAr: "الإعدادات وWebhooks", keywords: "preferences email alerts thresholds", icon: Settings },
];

export function WorkspaceCommandPalette() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { hosts, setPreferredDeviceHost } = useWorkspace();
  const { locale } = useLocale();
  const ar = locale === "ar";

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function navigate(href: string, hostId?: string) {
    if (hostId) {
      setPreferredDeviceHost(hostId);
    }
    setOpen(false);
    router.push(href);
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-8 gap-2 text-xs text-muted-foreground"
        aria-label={ar ? "فتح البحث السريع (Cmd+K)" : "Open command palette (Cmd+K)"}
      >
        <Search className="size-3.5" />
        <span className="hidden sm:inline">{ar ? "انتقال سريع…" : "Jump to…"}</span>
        <kbd
          className="hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground md:inline-block"
          dir="ltr"
        >
          ⌘K
        </kbd>
      </Button>

      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={ar ? "البحث والانتقال السريع" : "Command palette"}
        description={
          ar
            ? "انتقل إلى أي صفحة أو جهاز أو افتح الطرفية والملفات."
            : "Jump to any workspace page, switch device, or launch Terminal and Files."
        }
      >
        <Command dir={ar ? "rtl" : "ltr"}>
          <CommandInput
            placeholder={
              ar ? "ابحث عن صفحة أو جهاز أو إجراء…" : "Search pages, devices, or actions…"
            }
          />
          <CommandList>
            <CommandEmpty>{ar ? "لا توجد نتائج مطابقة." : "No matching results."}</CommandEmpty>

            {hosts.length > 0 && (
              <>
                <CommandGroup heading={ar ? "الأجهزة" : "Devices"}>
                  {hosts.map((host) => (
                    <CommandItem
                      key={host.id}
                      value={`host ${host.name} ${host.hostname} ${host.username}`}
                      onSelect={() => navigate(`/operations/device?host=${encodeURIComponent(host.id)}`, host.id)}
                    >
                      <Server className="size-4 text-muted-foreground" />
                      <span className="truncate font-medium">{host.name}</span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                        {host.hostname}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
                <CommandGroup heading={ar ? "إجراءات سريعة للأجهزة" : "Quick device actions"}>
                  {hosts.slice(0, 6).map((host) => (
                    <CommandItem
                      key={`${host.id}-term`}
                      value={`terminal ssh shell ${host.name} ${host.hostname}`}
                      onSelect={() => navigate(`/terminal?host=${encodeURIComponent(host.id)}`, host.id)}
                    >
                      <Terminal className="size-4 text-muted-foreground" />
                      <span>
                        {ar ? `فتح طرفية ${host.name}` : `Open Terminal — ${host.name}`}
                      </span>
                      <CommandShortcut>AGENT</CommandShortcut>
                    </CommandItem>
                  ))}
                  {hosts.slice(0, 6).map((host) => (
                    <CommandItem
                      key={`${host.id}-files`}
                      value={`files editor ${host.name} ${host.hostname}`}
                      onSelect={() => navigate(`/files?host=${encodeURIComponent(host.id)}`, host.id)}
                    >
                      <Folder className="size-4 text-muted-foreground" />
                      <span>
                        {ar ? `فتح ملفات ${host.name}` : `Open Files — ${host.name}`}
                      </span>
                      <CommandShortcut>FILES</CommandShortcut>
                    </CommandItem>
                  ))}
                </CommandGroup>
                <CommandSeparator />
              </>
            )}

            <CommandGroup heading={ar ? "الصفحات" : "Workspace pages"}>
              {pages.map((page) => {
                const Icon = page.icon;
                return (
                  <CommandItem
                    key={page.href}
                    value={`${page.labelEn} ${page.labelAr} ${page.keywords} ${page.href}`}
                    onSelect={() => navigate(page.href)}
                  >
                    <Icon className="size-4 text-muted-foreground" />
                    <span>{ar ? page.labelAr : page.labelEn}</span>
                    <span className="ms-auto hidden font-mono text-[10px] text-muted-foreground sm:inline" dir="ltr">
                      {page.href}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
