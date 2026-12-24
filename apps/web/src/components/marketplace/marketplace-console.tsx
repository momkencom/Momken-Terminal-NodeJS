"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  ShieldCheck,
  Trash2,
  Unlink,
  UserPlus,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useLocale } from "@/lib/preferences";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  MarketplaceAppDto,
  MarketplaceAppType,
  MarketplaceAuthType,
  MarketplaceGatewayOption,
  MarketplaceToolPreview,
} from "./marketplace-types";

const AUTH_LABELS: Record<MarketplaceAuthType, { en: string; ar: string }> = {
  none: { en: "No Auth", ar: "بدون مصادقة" },
  api_key: { en: "API Key", ar: "مفتاح API" },
  bearer: { en: "Bearer Token", ar: "رمز Bearer" },
  basic: { en: "Basic Auth", ar: "مصادقة Basic" },
  custom_headers: { en: "Custom Headers", ar: "ترويسات مخصصة" },
  oauth2: { en: "OAuth2", ar: "OAuth2" },
};

const PROVIDER_DISPLAY: Record<string, string> = {
  github: "GitHub",
  slack: "Slack",
  linear: "Linear",
  notion: "Notion",
  jira: "Jira / Atlassian",
  google: "Google Workspace",
  figma: "Figma",
};

type ViewTab = "official" | "custom" | "installed";

export function MarketplaceConsole() {
  const { locale } = useLocale();
  const ar = locale === "ar";

  const [apps, setApps] = useState<MarketplaceAppDto[]>([]);
  const [gateways, setGateways] = useState<MarketplaceGatewayOption[]>([]);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [viewTab, setViewTab] = useState<ViewTab>("official");

  // Pending actions per app
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [connectingAppId, setConnectingAppId] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  // OAuth setup info modal (when official provider client_id/secret not yet configured)
  const [setupInfoApp, setSetupInfoApp] = useState<MarketplaceAppDto | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);

  // Manage connections modal (multi-account switching / adding / disconnecting)
  const [manageApp, setManageApp] = useState<MarketplaceAppDto | null>(null);
  const [newConnLabel, setNewConnLabel] = useState("");
  const [newConnGatewayId, setNewConnGatewayId] = useState("");

  // API-Key / Manual credential configure modal (for official API-key apps and custom apps)
  const [configApp, setConfigApp] = useState<MarketplaceAppDto | null>(null);
  const [installGatewayId, setInstallGatewayId] = useState("");
  const [installAuthType, setInstallAuthType] = useState<MarketplaceAuthType>("api_key");
  const [installHeaderName, setInstallHeaderName] = useState("X-API-Key");
  const [installToken, setInstallToken] = useState("");
  const [installUsername, setInstallUsername] = useState("");
  const [installPassword, setInstallPassword] = useState("");
  const [installCustomHeaders, setInstallCustomHeaders] = useState("");
  const [installing, setInstalling] = useState(false);

  // Add Custom App modal (BYO MCP / OpenAPI / manual token)
  const [scanOpen, setScanOpen] = useState(false);
  const [scanType, setScanType] = useState<MarketplaceAppType>("mcp");
  const [scanName, setScanName] = useState("");
  const [scanCategory, setScanCategory] = useState("developer_tools");
  const [scanDescription, setScanDescription] = useState("");
  const [scanUrl, setScanUrl] = useState("");
  const [scanOpenApiJson, setScanOpenApiJson] = useState("");
  const [scanAuthType, setScanAuthType] = useState<MarketplaceAuthType>("api_key");
  const [scanHeaderName, setScanHeaderName] = useState("X-API-Key");
  const [scanToken, setScanToken] = useState("");
  const [scanUsername, setScanUsername] = useState("");
  const [scanPassword, setScanPassword] = useState("");
  const [scanCustomHeaders, setScanCustomHeaders] = useState("");
  const [scanning, setScanning] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [previewTools, setPreviewTools] = useState<MarketplaceToolPreview[] | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/marketplace/apps", { cache: "no-store" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.message || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        callback_url?: string;
        apps?: MarketplaceAppDto[];
        gateways?: MarketplaceGatewayOption[];
      };
      const nextApps = Array.isArray(data.apps) ? data.apps : [];
      setApps(nextApps);
      if (data.callback_url) setCallbackUrl(data.callback_url);
      const gwList = Array.isArray(data.gateways) ? data.gateways : [];
      setGateways(gwList);
      if (gwList.length > 0) {
        setInstallGatewayId((prev) => prev || gwList[0].id);
        setNewConnGatewayId((prev) => prev || gwList[0].id);
      }
      setManageApp((prev) => (prev ? nextApps.find((a) => a.id === prev.id) ?? null : null));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : ar ? "تعذر تحميل المتجر" : "Failed to load marketplace");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/marketplace/apps", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err?.message || `HTTP ${res.status}`);
        }
        return (await res.json()) as {
          callback_url?: string;
          apps?: MarketplaceAppDto[];
          gateways?: MarketplaceGatewayOption[];
        };
      })
      .then((data) => {
        if (!active) return;
        setApps(Array.isArray(data.apps) ? data.apps : []);
        if (data.callback_url) setCallbackUrl(data.callback_url);
        const gwList = Array.isArray(data.gateways) ? data.gateways : [];
        setGateways(gwList);
        if (gwList.length > 0) {
          setInstallGatewayId((prev) => prev || gwList[0].id);
          setNewConnGatewayId((prev) => prev || gwList[0].id);
        }
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : ar ? "تعذر تحميل المتجر" : "Failed to load marketplace");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ar]);

  // Listen for exact same-origin OAuth popup completion messages
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source && event.source !== popupRef.current) return;
      const data = event.data as { type?: string; account?: string; error?: string } | null;
      if (!data?.type) return;
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      popupRef.current = null;
      setConnectingAppId(null);

      if (data.type === "OAUTH_AUTH_SUCCESS") {
        toast.success(
          ar
            ? `تم ربط الحساب بنجاح${data.account ? `: ${data.account}` : ""}`
            : `Connected successfully${data.account ? `: ${data.account}` : ""}`,
        );
        void loadCatalog();
      } else if (data.type === "OAUTH_AUTH_ERROR") {
        toast.error(data.error || (ar ? "فشل التفويض" : "Authorization failed"));
        void loadCatalog();
      }
    };
    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, [ar, loadCatalog]);

  const officialApps = useMemo(() => apps.filter((a) => a.source_type !== "custom"), [apps]);
  const customApps = useMemo(() => apps.filter((a) => a.source_type === "custom"), [apps]);
  const installedCount = useMemo(() => apps.filter((a) => a.installed).length, [apps]);
  const connectedCount = useMemo(() => apps.filter((a) => a.install_status === "connected").length, [apps]);

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps.filter((app) => {
      if (viewTab === "official" && app.source_type === "custom") return false;
      if (viewTab === "custom" && app.source_type !== "custom") return false;
      if (viewTab === "installed" && !app.installed) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.category.toLowerCase().includes(q) ||
        app.slug.toLowerCase().includes(q)
      );
    });
  }, [apps, search, viewTab]);

  // One-click Install for official apps (zero manual token pasting!)
  async function handleOneClickInstall(app: MarketplaceAppDto) {
    setBusyAppId(app.id);
    try {
      const res = await fetch(`/api/v1/marketplace/apps/${app.id}/install`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gateway_id: installGatewayId || gateways[0]?.id || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(
        ar
          ? `تم تثبيت ${app.name} — اضغط ربط لتفويض حسابك`
          : `${app.name} installed — click Connect to authorize your account`,
      );
      await loadCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر التثبيت" : "Install failed");
    } finally {
      setBusyAppId(null);
    }
  }

  // Official OAuth popup Connect flow
  async function handleOAuthConnect(app: MarketplaceAppDto, opts?: { label?: string; gatewayId?: string }) {
    if (!app.oauth_provider?.configured) {
      setSetupInfoApp(app);
      return;
    }

    setConnectingAppId(app.id);
    try {
      const res = await fetch(`/api/v1/marketplace/apps/${app.id}/oauth/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gateway_id: opts?.gatewayId || installGatewayId || gateways[0]?.id || undefined,
          label: opts?.label?.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { url?: string; message?: string };
      if (!res.ok || !data.url) {
        if (String(data.message || "").toLowerCase().includes("not configured")) {
          setConnectingAppId(null);
          setSetupInfoApp(app);
          return;
        }
        throw new Error(data?.message || `HTTP ${res.status}`);
      }

      const popup = window.open(data.url, "momken_oauth_popup", "width=600,height=720,scrollbars=yes");
      if (!popup) {
        setConnectingAppId(null);
        toast.error(
          ar
            ? "حظر المتصفح النافذة المنبثقة — يرجى السماح بالنوافذ المنبثقة لإتمام الربط"
            : "Popup blocked — please allow popups to authorize this app",
        );
        return;
      }

      popupRef.current = popup;
      setNewConnLabel("");
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = window.setInterval(() => {
        if (!popupRef.current || popupRef.current.closed) {
          if (pollTimerRef.current) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          popupRef.current = null;
          setConnectingAppId(null);
          void loadCatalog();
        }
      }, 600);
    } catch (err) {
      setConnectingAppId(null);
      toast.error(err instanceof Error ? err.message : ar ? "فشل بدء OAuth" : "Failed to start OAuth");
    }
  }

  async function handleBindConnection(appId: string, connectionId: string) {
    setBusyAppId(appId);
    try {
      const res = await fetch(`/api/v1/marketplace/apps/${appId}/connections/${connectionId}/bind`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gateway_id: newConnGatewayId || gateways[0]?.id || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(ar ? "تم ربط الحساب ببوابة MCP" : "Account bound to MCP Gateway");
      await loadCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل تغيير الحساب" : "Failed to bind account");
    } finally {
      setBusyAppId(null);
    }
  }

  async function handleDisconnectConnection(appId: string, connectionId: string) {
    setBusyAppId(appId);
    try {
      const res = await fetch(`/api/v1/marketplace/apps/${appId}/connections/${connectionId}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(ar ? "تم فصل الحساب وإلغاء الرموز" : "Account disconnected and tokens revoked");
      await loadCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل الفصل" : "Failed to disconnect");
    } finally {
      setBusyAppId(null);
    }
  }

  function openConfigModal(app: MarketplaceAppDto) {
    setConfigApp(app);
    setInstallAuthType(app.auth_type || "api_key");
    setInstallHeaderName(app.auth_header_name || (app.auth_type === "api_key" ? "X-API-Key" : "Authorization"));
    setInstallToken("");
    setInstallUsername("");
    setInstallPassword("");
    setInstallCustomHeaders("");
    if (app.installed_gateway_id) {
      setInstallGatewayId(app.installed_gateway_id);
    } else if (gateways.length > 0 && !installGatewayId) {
      setInstallGatewayId(gateways[0].id);
    }
  }

  function parseHeadersInput(raw: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const line of raw.split("\n")) {
      const idx = line.indexOf(":");
      if (idx <= 0) continue;
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      if (k && v) out[k] = v;
    }
    return out;
  }

  async function handleConfigInstallSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!configApp) return;
    setInstalling(true);
    try {
      const payload: Record<string, unknown> = {
        gateway_id: installGatewayId || undefined,
        auth_type: installAuthType,
        auth_header_name: installHeaderName.trim() || undefined,
        skip_sync: false,
      };
      if (installAuthType === "api_key") payload.api_key = installToken.trim();
      else if (installAuthType === "bearer") payload.bearer_token = installToken.trim();
      else if (installAuthType === "oauth2") payload.oauth_token = installToken.trim();
      else if (installAuthType === "basic") {
        payload.username = installUsername.trim();
        payload.password = installPassword;
      } else if (installAuthType === "custom_headers") {
        payload.custom_headers = parseHeadersInput(installCustomHeaders);
      }

      const res = await fetch(`/api/v1/marketplace/apps/${configApp.id}/install`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.code === "PLAN_QUOTA_EXCEEDED") {
          toast.error(
            ar
              ? `تم بلوغ حد الباقة (${data.current}/${data.limit}).`
              : data.message || "Plan quota exceeded.",
            {
              action: {
                label: ar ? "ترقية الباقة" : "Upgrade Plan",
                onClick: () => {
                  window.location.href = data.upgrade_url || "/settings/billing";
                },
              },
            },
          );
          return;
        }
        throw new Error(data?.message || `HTTP ${res.status}`);
      }

      toast.success(
        ar
          ? `تم تثبيت وربط ${configApp.name} ببوابة MCP`
          : `${configApp.name} bound to MCP Gateway`,
      );
      setConfigApp(null);
      await loadCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل التثبيت" : "Install failed");
    } finally {
      setInstalling(false);
    }
  }

  async function handleUninstall(app: MarketplaceAppDto) {
    setBusyAppId(app.id);
    try {
      const res = await fetch(`/api/v1/marketplace/apps/${app.id}/install`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(ar ? `تم إلغاء تثبيت ${app.name}` : `Uninstalled ${app.name}`);
      await loadCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل الإزالة" : "Uninstall failed");
    } finally {
      setBusyAppId(null);
    }
  }

  async function handleDeleteCustomApp(app: MarketplaceAppDto) {
    setBusyAppId(app.id);
    try {
      const res = await fetch(`/api/v1/marketplace/apps/${app.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      toast.success(ar ? `تم حذف التطبيق المخصص ${app.name}` : `Deleted custom app ${app.name}`);
      await loadCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل الحذف" : "Delete failed");
    } finally {
      setBusyAppId(null);
    }
  }

  async function handlePreviewScan() {
    setScanning(true);
    setPreviewTools(null);
    try {
      const payload: Record<string, unknown> = {
        app_type: scanType,
        endpoint_url: scanUrl.trim(),
        auth_type: scanAuthType,
        auth_header_name: scanHeaderName.trim(),
        openapi_spec: scanType === "openapi" && scanOpenApiJson.trim() ? scanOpenApiJson.trim() : undefined,
      };
      if (scanAuthType === "api_key") payload.api_key = scanToken.trim();
      else if (scanAuthType === "bearer") payload.bearer_token = scanToken.trim();
      else if (scanAuthType === "oauth2") payload.oauth_token = scanToken.trim();
      else if (scanAuthType === "basic") {
        payload.username = scanUsername.trim();
        payload.password = scanPassword;
      } else if (scanAuthType === "custom_headers") {
        payload.custom_headers = parseHeadersInput(scanCustomHeaders);
      }

      const res = await fetch("/api/v1/marketplace/scan-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);

      setPreviewTools(Array.isArray(data.tools) ? data.tools : []);
      if (data.name && !scanName.trim()) setScanName(String(data.name));
      if (data.description && !scanDescription.trim()) setScanDescription(String(data.description));
      if (data.endpoint_url && !scanUrl.trim()) setScanUrl(String(data.endpoint_url));
      toast.success(
        ar
          ? `تم اكتشاف ${data.tool_count ?? 0} أداة`
          : `Discovered ${data.tool_count ?? 0} tool${data.tool_count === 1 ? "" : "s"}`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل الفحص" : "Scan failed");
    } finally {
      setScanning(false);
    }
  }

  async function handleScanRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRegistering(true);
    try {
      const payload: Record<string, unknown> = {
        name: scanName.trim(),
        category: scanCategory,
        app_type: scanType,
        description: scanDescription.trim(),
        endpoint_url: scanUrl.trim(),
        auth_type: scanAuthType,
        auth_header_name: scanHeaderName.trim(),
        gateway_id: installGatewayId || undefined,
        openapi_spec: scanType === "openapi" && scanOpenApiJson.trim() ? scanOpenApiJson.trim() : undefined,
        skip_sync: scanType === "openapi",
      };
      if (scanAuthType === "api_key") payload.api_key = scanToken.trim();
      else if (scanAuthType === "bearer") payload.bearer_token = scanToken.trim();
      else if (scanAuthType === "oauth2") payload.oauth_token = scanToken.trim();
      else if (scanAuthType === "basic") {
        payload.username = scanUsername.trim();
        payload.password = scanPassword;
      } else if (scanAuthType === "custom_headers") {
        payload.custom_headers = parseHeadersInput(scanCustomHeaders);
      }

      const res = await fetch("/api/v1/marketplace/scan-register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);

      toast.success(ar ? "تم تسجيل التطبيق المخصص وربطه ببوابة MCP" : "Custom app registered and bound to MCP Gateway");
      setScanOpen(false);
      setViewTab("custom");
      setScanName("");
      setScanDescription("");
      setScanUrl("");
      setScanOpenApiJson("");
      setScanToken("");
      setScanUsername("");
      setScanPassword("");
      setScanCustomHeaders("");
      setPreviewTools(null);
      await loadCatalog();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "فشل التسجيل" : "Registration failed");
    } finally {
      setRegistering(false);
    }
  }

  function displayCallbackUrl() {
    if (typeof window !== "undefined" && !callbackUrl.includes("localhost")) {
      return callbackUrl || `${window.location.origin}/api/v1/marketplace/oauth/callback`;
    }
    if (typeof window !== "undefined") {
      return `${window.location.origin}/api/v1/marketplace/oauth/callback`;
    }
    return callbackUrl;
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCallback(true);
      toast.success(ar ? "تم النسخ" : "Copied");
      window.setTimeout(() => setCopiedCallback(false), 1800);
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Copy failed");
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      {/* Toolbar */}
      <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative w-full min-w-0 flex-1 sm:min-w-[220px] sm:max-w-md">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={ar ? "ابحث في التطبيقات الرسمية أو المخصصة..." : "Search official or custom apps..."}
              className="ps-9"
              aria-label={ar ? "بحث في المتجر" : "Search marketplace"}
            />
          </div>

          <div className="flex w-full max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-card p-0.5 text-xs font-medium sm:w-auto">
            {([
              { id: "official", en: `Official (${officialApps.length})`, ar: `الرسمية (${officialApps.length})` },
              { id: "custom", en: `Custom Apps (${customApps.length})`, ar: `تطبيقات مخصصة (${customApps.length})` },
              { id: "installed", en: `Installed (${installedCount})`, ar: `المثبتة (${installedCount})` },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewTab(tab.id)}
                className={`min-h-10 shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 transition-colors sm:min-h-8 ${
                  viewTab === tab.id
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {ar ? tab.ar : tab.en}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadCatalog()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{ar ? "تحديث" : "Refresh"}</span>
          </Button>
          <Button size="sm" onClick={() => setScanOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span>{ar ? "إضافة تطبيق مخصص" : "Add Custom App"}</span>
          </Button>
        </div>
      </div>

      {/* Zero-pill summary row */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">
          {ar ? `${officialApps.length} تطبيق رسمي` : `${officialApps.length} official apps`}
        </span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">
          {ar ? `${customApps.length} تطبيق مخصص` : `${customApps.length} custom apps`}
        </span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">
          {ar ? `${connectedCount} متصل ببوابة MCP` : `${connectedCount} connected to MCP Gateway`}
        </span>
        <span aria-hidden="true">·</span>
        <Link
          href="/agents/gateway"
          className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
        >
          {ar ? "إدارة بوابة MCP" : "Manage MCP Gateway"}
          <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-52 animate-pulse rounded-2xl border border-border bg-card p-5" />
          ))}
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
          <Wrench className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">
            {viewTab === "custom"
              ? ar
                ? "لا توجد تطبيقات مخصصة بعد"
                : "No custom apps added yet"
              : ar
                ? "لا توجد تطبيقات مطابقة لبحثك"
                : "No matching apps found"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {viewTab === "custom"
              ? ar
                ? "أضف خادم MCP خاصاً أو مواصفة OpenAPI أو ربطاً يدوياً بمفتاح API أو Token."
                : "Bring your own private MCP server, OpenAPI spec, or manual API Key / Token integration."
              : ar
                ? "جرّب تعديل كلمة البحث أو التبديل إلى تبويب التطبيقات المخصصة."
                : "Try adjusting your search query or switch to the Custom Apps tab."}
          </p>
          {viewTab === "custom" && (
            <Button size="sm" className="mt-4" onClick={() => setScanOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              <span>{ar ? "إضافة تطبيق مخصص" : "Add Custom App"}</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredApps.map((app) => {
            const isManagedOAuth = app.auth_mode === "managed_oauth";
            const providerName =
              PROVIDER_DISPLAY[app.oauth_provider?.provider_key ?? ""] || app.name.split(" ")[0];
            const authLabel = AUTH_LABELS[app.auth_type] ?? AUTH_LABELS.api_key;
            const activeConn =
              app.connections.find((c) => c.is_bound) ??
              app.connections.find((c) => c.status === "active") ??
              app.connections[0];
            const isBusy = busyAppId === app.id;
            const isConnecting = connectingAppId === app.id;

            return (
              <div
                key={app.id}
                className="flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-border bg-card p-5 transition-colors hover:border-foreground/20"
              >
                <div className="min-w-0 space-y-2.5">
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <h3 className="min-w-0 truncate text-base font-semibold tracking-tight text-foreground">{app.name}</h3>
                    {app.install_status === "connected" ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#10a37f]">
                        <Check className="h-3.5 w-3.5" />
                        {ar ? "متصل" : "Connected"}
                      </span>
                    ) : app.install_status === "needs_reauth" ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                        {ar ? "يلزم إعادة التفويض" : "Needs Re-auth"}
                      </span>
                    ) : app.install_status === "installed" ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-foreground/80">
                        {ar ? "مثبّت" : "Installed"}
                      </span>
                    ) : null}
                  </div>

                  {/* Zero-pill metadata */}
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span>
                      {app.source_type === "custom"
                        ? ar
                          ? "تطبيق مخصص"
                          : "Custom"
                        : ar
                          ? "رسمي"
                          : "Official"}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {isManagedOAuth
                        ? ar
                          ? `تفويض ${providerName} الرسمي`
                          : `${providerName} OAuth`
                        : ar
                          ? authLabel.ar
                          : authLabel.en}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {ar
                        ? `${app.tool_count} أداة`
                        : `${app.tool_count} ${app.tool_count === 1 ? "tool" : "tools"}`}
                    </span>
                    {app.verified && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-0.5">
                          <ShieldCheck className="h-3 w-3" />
                          {ar ? "موثق" : "Verified"}
                        </span>
                      </>
                    )}
                  </div>

                  <p className="text-sm leading-relaxed text-muted-foreground" dir="auto">
                    {app.description || app.endpoint_url}
                  </p>

                  {/* Show requested OAuth scopes or active connected account */}
                  {isManagedOAuth && activeConn ? (
                    <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-foreground">
                          {activeConn.external_account_label || activeConn.label}
                        </span>
                        <button
                          type="button"
                          onClick={() => setManageApp(app)}
                          className="shrink-0 font-medium text-foreground underline-offset-4 hover:underline"
                        >
                          {app.connections.length > 1
                            ? ar
                              ? `إدارة (${app.connections.length})`
                              : `Manage (${app.connections.length})`
                            : ar
                              ? "إدارة"
                              : "Manage"}
                        </button>
                      </div>
                      {activeConn.granted_scopes.length > 0 && (
                        <p className="mt-1 truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                          {activeConn.granted_scopes.join(" · ")}
                        </p>
                      )}
                    </div>
                  ) : isManagedOAuth && app.requested_scopes.length > 0 ? (
                    <p className="truncate font-mono text-[11px] text-muted-foreground/80" dir="ltr">
                      {ar ? "الصلاحيات: " : "Scopes: "}
                      {app.requested_scopes.join(", ")}
                    </p>
                  ) : (
                    <p className="truncate font-mono text-[11px] text-muted-foreground/80" dir="ltr">
                      {app.endpoint_url}
                    </p>
                  )}
                </div>

                {/* Action Footer */}
                <div className="mt-5 flex items-center justify-between gap-2 border-t border-border pt-3.5">
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {ar ? `${app.downloads_count} تثبيت` : `${app.downloads_count} installs`}
                  </span>

                  <div className="flex items-center gap-1.5">
                    {app.installed && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-10 w-10 text-muted-foreground hover:text-destructive sm:h-8 sm:w-8"
                        onClick={() => void handleUninstall(app)}
                        disabled={isBusy}
                        aria-label={ar ? `إلغاء تثبيت ${app.name}` : `Uninstall ${app.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}

                    {isManagedOAuth ? (
                      !app.installed ? (
                        <Button
                          size="sm"
                          onClick={() => void handleOneClickInstall(app)}
                          disabled={isBusy}
                        >
                          {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          <span>{ar ? "تثبيت" : "Install"}</span>
                        </Button>
                      ) : app.install_status === "connected" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setManageApp(app)}
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          <span>{ar ? "إدارة الحسابات" : "Accounts"}</span>
                        </Button>
                      ) : app.oauth_provider?.configured ? (
                        <Button
                          size="sm"
                          onClick={() => void handleOAuthConnect(app)}
                          disabled={isConnecting}
                        >
                          {isConnecting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ExternalLink className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {app.install_status === "needs_reauth"
                              ? ar
                                ? "إعادة التفويض"
                                : "Re-authorize"
                              : ar
                                ? `ربط ${providerName}`
                                : `Connect ${providerName}`}
                          </span>
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setSetupInfoApp(app)}
                        >
                          <span>{ar ? "إعداد OAuth مطلوب" : "OAuth Setup Required"}</span>
                        </Button>
                      )
                    ) : (
                      <>
                        {app.source_type === "custom" && app.is_owner && !app.installed && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-10 w-10 text-muted-foreground hover:text-destructive sm:h-8 sm:w-8"
                            onClick={() => void handleDeleteCustomApp(app)}
                            disabled={isBusy}
                            aria-label={ar ? `حذف ${app.name}` : `Delete ${app.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant={app.installed ? "outline" : "default"}
                          onClick={() => openConfigModal(app)}
                        >
                          <span>
                            {app.installed
                              ? ar
                                ? "تعديل الإعدادات"
                                : "Configure"
                              : ar
                                ? "تثبيت وإعداد المفتاح"
                                : "Install & Configure"}
                          </span>
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* OAuth Setup Required Modal (shown when admin hasn't added client_id/secret for an official app yet) */}
      {setupInfoApp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  {ar
                    ? `تهيئة تطبيق ${setupInfoApp.name} الرسمي`
                    : `Configure Official ${setupInfoApp.name} OAuth`}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {ar
                    ? "هذا تطبيق رسمي يعتمد على التفويض التلقائي OAuth بدلاً من لصق التوكن يدوياً. على مدير المنصة تسجيل التطبيق مرة واحدة في لوحة الإدارة أو متغيرات البيئة."
                    : "This official app uses platform-managed OAuth instead of manual token pasting. A platform administrator registers it once in the Admin Console or via environment secrets."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSetupInfoApp(null)}
                className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                aria-label={ar ? "إغلاق" : "Close"}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-4 text-xs">
              <div>
                <div className="mb-1 font-medium text-foreground">
                  {ar ? "رابط العودة (Callback URL)" : "OAuth Callback URL"}
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded border border-border bg-background px-2.5 py-1.5 font-mono text-[11px]" dir="ltr">
                    {displayCallbackUrl()}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void copyText(displayCallbackUrl())}
                  >
                    {copiedCallback ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </div>

              {setupInfoApp.oauth_provider?.env_prefix && (
                <div>
                  <div className="mb-1 font-medium text-foreground">
                    {ar ? "متغيرات البيئة المطلوبة" : "Required Environment Secrets"}
                  </div>
                  <div className="space-y-1 font-mono text-[11px] text-muted-foreground" dir="ltr">
                    <div>{setupInfoApp.oauth_provider.env_prefix}_CLIENT_ID</div>
                    <div>{setupInfoApp.oauth_provider.env_prefix}_CLIENT_SECRET</div>
                  </div>
                </div>
              )}

              <div>
                <div className="mb-1 font-medium text-foreground">
                  {ar ? "الصلاحيات المطلوبة (Scopes)" : "Requested Scopes"}
                </div>
                <p className="font-mono text-[11px] text-muted-foreground" dir="ltr">
                  {(setupInfoApp.requested_scopes.length
                    ? setupInfoApp.requested_scopes
                    : setupInfoApp.oauth_provider?.default_scopes ?? []
                  ).join(", ")}
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const target = setupInfoApp;
                  setSetupInfoApp(null);
                  openConfigModal(target);
                }}
              >
                {ar ? "استخدام توكن يدوي كخيار مؤقت" : "Use manual token instead"}
              </Button>
              <Button type="button" size="sm" onClick={() => setSetupInfoApp(null)}>
                {ar ? "حسناً" : "Done"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Account Connections Manager Modal */}
      {manageApp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  {ar ? `الحسابات المتصلة — ${manageApp.name}` : `Connected Accounts — ${manageApp.name}`}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {ar
                    ? "يمكنك ربط أكثر من حساب والتبديل بينها في بوابة MCP الموحدة."
                    : "Connect multiple accounts and choose which one is bound to your unified MCP Gateway."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManageApp(null)}
                className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                aria-label={ar ? "إغلاق" : "Close"}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              {manageApp.connections.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                  {ar ? "لا توجد حسابات متصلة حالياً" : "No accounts connected yet."}
                </p>
              ) : (
                manageApp.connections.map((conn) => (
                  <div
                    key={conn.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <span className="truncate">{conn.external_account_label || conn.label}</span>
                        <span className="text-xs font-normal text-muted-foreground">· {conn.label}</span>
                        {conn.is_bound && (
                          <span className="text-xs font-medium text-[#10a37f]">
                            · {ar ? "مربوط" : "Active"}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                        {conn.granted_scopes.join(" · ") || "default scopes"}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!conn.is_bound && conn.status === "active" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleBindConnection(manageApp.id, conn.id)}
                          disabled={busyAppId === manageApp.id}
                        >
                          {ar ? "تفعيل" : "Bind"}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => void handleDisconnectConnection(manageApp.id, conn.id)}
                        disabled={busyAppId === manageApp.id}
                      >
                        <Unlink className="h-3.5 w-3.5" />
                        <span>{ar ? "فصل" : "Disconnect"}</span>
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="mt-4 space-y-3 border-t border-border pt-4">
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  value={newConnLabel}
                  onChange={(e) => setNewConnLabel(e.target.value)}
                  placeholder={ar ? "تسمية الحساب (مثال: عمل)" : "Account label (e.g. Work Org)"}
                />
                <select
                  value={newConnGatewayId}
                  onChange={(e) => setNewConnGatewayId(e.target.value)}
                  className="flex h-9 w-full truncate rounded-md border border-input bg-background px-3 pe-8 py-1 text-sm"
                >
                  {gateways.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.slug})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setManageApp(null)}>
                  {ar ? "إغلاق" : "Close"}
                </Button>
                <Button
                  size="sm"
                  onClick={() =>
                    void handleOAuthConnect(manageApp, {
                      label: newConnLabel || undefined,
                      gatewayId: newConnGatewayId || undefined,
                    })
                  }
                  disabled={connectingAppId === manageApp.id}
                >
                  {connectingAppId === manageApp.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <UserPlus className="h-3.5 w-3.5" />
                  )}
                  <span>{ar ? "إضافة حساب آخر" : "Add Another Account"}</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* API-Key / Manual Credentials Configure Modal */}
      {configApp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  {ar ? `إعداد وربط: ${configApp.name}` : `Configure & Bind: ${configApp.name}`}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {ar
                    ? "تُشفَّر بيانات الاعتماد وتُحقن تلقائياً عبر بوابة MCP الموحدة."
                    : "Credentials are encrypted at rest and injected automatically by the unified MCP Gateway."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfigApp(null)}
                className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                aria-label={ar ? "إغلاق" : "Close"}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfigInstallSubmit} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="install-gateway">{ar ? "بوابة MCP المستهدفة" : "Target Gateway"}</Label>
                  <select
                    id="install-gateway"
                    value={installGatewayId}
                    onChange={(e) => setInstallGatewayId(e.target.value)}
                    className="flex h-9 w-full truncate rounded-md border border-input bg-background px-3 pe-8 py-1 text-sm"
                  >
                    {gateways.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.slug})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="install-auth">{ar ? "نوع المصادقة" : "Authentication Type"}</Label>
                  <select
                    id="install-auth"
                    value={installAuthType}
                    onChange={(e) => setInstallAuthType(e.target.value as MarketplaceAuthType)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 pe-8 py-1 text-sm"
                  >
                    <option value="none">{ar ? "بدون مصادقة" : "None"}</option>
                    <option value="api_key">{ar ? "مفتاح API" : "API Key"}</option>
                    <option value="bearer">{ar ? "رمز Bearer" : "Bearer Token"}</option>
                    <option value="basic">{ar ? "مصادقة Basic" : "Basic Auth"}</option>
                    <option value="custom_headers">{ar ? "ترويسات مخصصة" : "Custom Headers"}</option>
                    <option value="oauth2">{ar ? "رمز OAuth2 يدوي" : "Manual OAuth2 Token"}</option>
                  </select>
                </div>
              </div>

              {installAuthType === "api_key" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="install-header">{ar ? "اسم الترويسة" : "Header Name"}</Label>
                    <Input
                      id="install-header"
                      value={installHeaderName}
                      onChange={(e) => setInstallHeaderName(e.target.value)}
                      placeholder="X-API-Key"
                      dir="ltr"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="install-apikey">{ar ? "مفتاح API" : "API Key"}</Label>
                    <Input
                      id="install-apikey"
                      type="password"
                      value={installToken}
                      onChange={(e) => setInstallToken(e.target.value)}
                      placeholder="••••••••"
                      dir="ltr"
                    />
                  </div>
                </div>
              )}

              {(installAuthType === "bearer" || installAuthType === "oauth2") && (
                <div className="space-y-1.5">
                  <Label htmlFor="install-token">
                    {installAuthType === "oauth2"
                      ? ar
                        ? "رمز وصول OAuth2"
                        : "OAuth2 Access Token"
                      : ar
                        ? "رمز Bearer"
                        : "Bearer Token"}
                  </Label>
                  <Input
                    id="install-token"
                    type="password"
                    value={installToken}
                    onChange={(e) => setInstallToken(e.target.value)}
                    placeholder="••••••••"
                    dir="ltr"
                  />
                </div>
              )}

              {installAuthType === "basic" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="install-user">{ar ? "اسم المستخدم" : "Username"}</Label>
                    <Input
                      id="install-user"
                      value={installUsername}
                      onChange={(e) => setInstallUsername(e.target.value)}
                      dir="ltr"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="install-pass">{ar ? "كلمة المرور" : "Password"}</Label>
                    <Input
                      id="install-pass"
                      type="password"
                      value={installPassword}
                      onChange={(e) => setInstallPassword(e.target.value)}
                      dir="ltr"
                    />
                  </div>
                </div>
              )}

              {installAuthType === "custom_headers" && (
                <div className="space-y-1.5">
                  <Label htmlFor="install-headers">
                    {ar ? "ترويسات مخصصة (سطر لكل ترويسة Name: Value)" : "Custom Headers (one per line: Name: Value)"}
                  </Label>
                  <textarea
                    id="install-headers"
                    rows={3}
                    value={installCustomHeaders}
                    onChange={(e) => setInstallCustomHeaders(e.target.value)}
                    placeholder={"X-Tenant-ID: acme\nX-API-Token: secret"}
                    dir="ltr"
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setConfigApp(null)}>
                  {ar ? "إلغاء" : "Cancel"}
                </Button>
                <Button type="submit" disabled={installing}>
                  {installing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{ar ? "حفظ وربط" : "Save & Bind"}</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Custom App Modal (BYO MCP / OpenAPI / Manual Token) */}
      {scanOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  {ar ? "إضافة تطبيق مخصص (BYO)" : "Add Custom App (BYO)"}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {ar
                    ? "للخوادم الخاصة أو واجهات OpenAPI الداخلية أو الربط اليدوي بمفتاح API / Token."
                    : "For private MCP servers, internal OpenAPI specs, or manual API Key / Token integrations."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScanOpen(false)}
                className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                aria-label={ar ? "إغلاق" : "Close"}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleScanRegisterSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted/40 p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setScanType("mcp");
                    setPreviewTools(null);
                  }}
                  className={`rounded-md py-1.5 transition-colors ${
                    scanType === "mcp" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
                  }`}
                >
                  {ar ? "خادم MCP (HTTP)" : "MCP Server (HTTP)"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScanType("openapi");
                    setPreviewTools(null);
                  }}
                  className={`rounded-md py-1.5 transition-colors ${
                    scanType === "openapi" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
                  }`}
                >
                  {ar ? "مواصفة REST / OpenAPI" : "REST / OpenAPI Spec"}
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="scan-name">{ar ? "اسم التطبيق" : "App Name"}</Label>
                  <Input
                    id="scan-name"
                    value={scanName}
                    onChange={(e) => setScanName(e.target.value)}
                    placeholder="Internal Billing API"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="scan-category">{ar ? "التصنيف" : "Category"}</Label>
                  <select
                    id="scan-category"
                    value={scanCategory}
                    onChange={(e) => setScanCategory(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                  >
                    <option value="developer_tools">{ar ? "أدوات التطوير" : "Developer Tools"}</option>
                    <option value="communication">{ar ? "التواصل" : "Communication"}</option>
                    <option value="infrastructure">{ar ? "البنية التحتية" : "Infrastructure"}</option>
                    <option value="productivity">{ar ? "الإنتاجية" : "Productivity"}</option>
                    <option value="search">{ar ? "البحث" : "Search"}</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="scan-url">
                  {scanType === "openapi"
                    ? ar
                      ? "الرابط الأساسي للواجهة أو رابط OpenAPI JSON"
                      : "Base API URL or OpenAPI JSON URL"
                    : ar
                      ? "رابط نقطة اتصال MCP"
                      : "MCP Endpoint URL"}
                </Label>
                <Input
                  id="scan-url"
                  value={scanUrl}
                  onChange={(e) => setScanUrl(e.target.value)}
                  placeholder={
                    scanType === "openapi"
                      ? "https://api.example.com/openapi.json"
                      : "https://api.example.com/mcp"
                  }
                  dir="ltr"
                />
              </div>

              {scanType === "openapi" && (
                <div className="space-y-1.5">
                  <Label htmlFor="scan-openapi">
                    {ar ? "مواصفة OpenAPI JSON (اختياري إذا وضعت الرابط أعلاه)" : "OpenAPI JSON Spec (optional if URL provided)"}
                  </Label>
                  <textarea
                    id="scan-openapi"
                    rows={4}
                    value={scanOpenApiJson}
                    onChange={(e) => setScanOpenApiJson(e.target.value)}
                    placeholder='{"openapi":"3.0.3","info":{"title":"My API"},"servers":[{"url":"https://api.example.com"}],"paths":{...}}'
                    dir="ltr"
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="scan-desc">{ar ? "الوصف" : "Description"}</Label>
                <Input
                  id="scan-desc"
                  value={scanDescription}
                  onChange={(e) => setScanDescription(e.target.value)}
                  placeholder={ar ? "وصف مختصر للأدوات" : "Short description of exposed tools"}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="scan-auth">{ar ? "نوع المصادقة" : "Auth Type"}</Label>
                  <select
                    id="scan-auth"
                    value={scanAuthType}
                    onChange={(e) => setScanAuthType(e.target.value as MarketplaceAuthType)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 pe-8 py-1 text-sm"
                  >
                    <option value="none">{ar ? "بدون مصادقة" : "None"}</option>
                    <option value="api_key">{ar ? "مفتاح API" : "API Key"}</option>
                    <option value="bearer">{ar ? "رمز Bearer" : "Bearer Token"}</option>
                    <option value="basic">{ar ? "مصادقة Basic" : "Basic Auth"}</option>
                    <option value="custom_headers">{ar ? "ترويسات مخصصة" : "Custom Headers"}</option>
                    <option value="oauth2">{ar ? "رمز OAuth2 يدوي" : "Manual OAuth2 Token"}</option>
                  </select>
                </div>
                {scanAuthType === "api_key" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="scan-header">{ar ? "اسم الترويسة" : "Header Name"}</Label>
                    <Input
                      id="scan-header"
                      value={scanHeaderName}
                      onChange={(e) => setScanHeaderName(e.target.value)}
                      dir="ltr"
                    />
                  </div>
                )}
              </div>

              {(scanAuthType === "api_key" || scanAuthType === "bearer" || scanAuthType === "oauth2") && (
                <div className="space-y-1.5">
                  <Label htmlFor="scan-token">{ar ? "الرمز / المفتاح (اختياري)" : "Token / Key (optional)"}</Label>
                  <Input
                    id="scan-token"
                    type="password"
                    value={scanToken}
                    onChange={(e) => setScanToken(e.target.value)}
                    dir="ltr"
                  />
                </div>
              )}

              {scanAuthType === "basic" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    value={scanUsername}
                    onChange={(e) => setScanUsername(e.target.value)}
                    placeholder={ar ? "اسم المستخدم" : "Username"}
                    dir="ltr"
                  />
                  <Input
                    type="password"
                    value={scanPassword}
                    onChange={(e) => setScanPassword(e.target.value)}
                    placeholder={ar ? "كلمة المرور" : "Password"}
                    dir="ltr"
                  />
                </div>
              )}

              {scanAuthType === "custom_headers" && (
                <textarea
                  rows={2}
                  value={scanCustomHeaders}
                  onChange={(e) => setScanCustomHeaders(e.target.value)}
                  placeholder={"X-Tenant-ID: acme\nX-Secret: value"}
                  dir="ltr"
                  className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                />
              )}

              {previewTools && (
                <div className="rounded-lg border border-border bg-muted/40 p-3">
                  <p className="mb-2 text-xs font-medium text-foreground">
                    {ar
                      ? `الأدوات المكتشفة (${previewTools.length})`
                      : `Discovered Tools (${previewTools.length})`}
                  </p>
                  {previewTools.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {ar ? "لم يتم العثور على أدوات." : "No tools found."}
                    </p>
                  ) : (
                    <ul className="max-h-36 space-y-1 overflow-y-auto text-xs">
                      {previewTools.map((t) => (
                        <li key={t.name} className="flex items-center justify-between gap-2">
                          <span className="font-mono text-foreground" dir="ltr">
                            {t.name}
                          </span>
                          <span className="text-muted-foreground">{t.required_scope}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handlePreviewScan()}
                  disabled={scanning}
                >
                  {scanning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ScanSearch className="h-3.5 w-3.5" />
                  )}
                  <span>{ar ? "فحص ومعاينة الأدوات" : "Preview Scan"}</span>
                </Button>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" onClick={() => setScanOpen(false)}>
                    {ar ? "إلغاء" : "Cancel"}
                  </Button>
                  <Button type="submit" disabled={registering}>
                    {registering && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{ar ? "تسجيل التطبيق المخصص" : "Register Custom App"}</span>
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
