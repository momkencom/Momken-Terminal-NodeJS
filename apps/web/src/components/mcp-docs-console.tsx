"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { useHydrated } from "@/lib/theme-hydration";
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  KeyRound,
  LoaderCircle,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  TerminalSquare,
  Wrench,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

type Locale = "ar" | "en";

type DiscoveredTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, { type?: string; description?: string }>;
    required?: string[];
  };
  annotations?: {
    readOnlyHint?: boolean;
  };
};

type DiscoveryState = {
  protectedResource: Record<string, unknown> | null;
  authServer: Record<string, unknown> | null;
  checkedAt: string;
  error?: string;
};

const REFERENCE_SCOPES = [
  {
    scope: "read",
    en: "List devices, read remote files, view CPU/memory metrics and alert history.",
    ar: "استعراض الأجهزة، قراءة الملفات البعيدة، ومراقبة مؤشرات المعالج والذاكرة والتنبيهات.",
  },
  {
    scope: "write",
    en: "Delete devices, write/upload/rename/delete remote files, create directories over Agent.",
    ar: "حذف الأجهزة، كتابة ورفع وإعادة تسمية وحذف الملفات البعيدة، وإنشاء المجلدات عبر العميل.",
  },
  {
    scope: "exec",
    en: "Run bounded commands over Connector Agent, start/stop jobs, and invoke local MCP tools.",
    ar: "تنفيذ الأوامر عبر Connector Agent، تشغيل/إيقاف المهام، واستدعاء أدوات MCP المحلية.",
  },
] as const;

const KNOWN_TOOL_CATEGORIES = [
  {
    group: "Devices & Monitoring",
    arGroup: "الأجهزة والمراقبة",
    tools: [
      { name: "list_devices", scope: "read" },
      { name: "system_metrics", scope: "read" },
      { name: "monitoring_snapshot", scope: "read" },
      { name: "monitoring_history", scope: "read" },
      { name: "resource_alerts", scope: "read" },
      { name: "host_delete", scope: "write" },
    ],
  },
  {
    group: "Files & Transfers",
    arGroup: "الملفات والنقل",
    tools: [
      { name: "list_files", scope: "read" },
      { name: "read_file", scope: "read" },
      { name: "write_file", scope: "write" },
      { name: "upload_file", scope: "write" },
      { name: "make_directory", scope: "write" },
      { name: "rename_file", scope: "write" },
      { name: "delete_file", scope: "write" },
      { name: "download_link_create", scope: "read" },
    ],
  },
  {
    group: "Operations & Jobs",
    arGroup: "العمليات والمهام",
    tools: [
      { name: "run_command", scope: "exec" },
      { name: "job_start", scope: "exec" },
      { name: "job_list", scope: "read" },
      { name: "job_status", scope: "read" },
      { name: "job_stop", scope: "exec" },
    ],
  },
  {
    group: "Approvals & Local MCP",
    arGroup: "الموافقات وMCP المحلي",
    tools: [
      { name: "mcp_approval_status", scope: "read" },
      { name: "local_mcp_servers_list", scope: "read" },
      { name: "local_mcp_server_tools_list", scope: "read" },
      { name: "local_mcp_server_tools_refresh", scope: "read" },
      { name: "local_mcp_tool_call", scope: "exec" },
    ],
  },
  {
    group: "Platform, Marketplace & Gateway",
    arGroup: "المنصة والمتجر والبوابة",
    tools: [
      { name: "fleet_overview", scope: "read" },
      { name: "device_alerts_list", scope: "read" },
      { name: "device_alert_acknowledge", scope: "write" },
      { name: "device_alert_resolve", scope: "write" },
      { name: "marketplace_list_apps", scope: "read" },
      { name: "marketplace_app_inspect", scope: "read" },
      { name: "oauth_connections_list", scope: "read" },
      { name: "gateway_list", scope: "read" },
      { name: "gateway_upstreams_list", scope: "read" },
      { name: "gateway_policies_list", scope: "read" },
      { name: "gateway_audit_query", scope: "read" },
      { name: "gateway_approvals_pending", scope: "read" },
      { name: "gateway_reset_circuit", scope: "write" },
      { name: "billing_quota_status", scope: "read" },
      { name: "secrets_list_metadata", scope: "read" },
      { name: "job_templates_list", scope: "read" },
      { name: "job_schedules_list", scope: "read" },
    ],
  },
] as const;

export function McpDocsConsole({ locale }: { locale: Locale }) {
  const ar = locale === "ar";
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null);
  const [checkingOAuth, setCheckingOAuth] = useState(false);

  // Kept strictly in React memory — never persisted to storage or URLs.
  const [bearerToken, setBearerToken] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [liveTools, setLiveTools] = useState<DiscoveredTool[]>([]);
  const [connecting, setConnecting] = useState(false);
  const [toolFilter, setToolFilter] = useState("");

  const [selectedTool, setSelectedTool] = useState("");
  const [toolArgsJson, setToolArgsJson] = useState("{}");
  const [runningTool, setRunningTool] = useState(false);
  const [lastRpcResult, setLastRpcResult] = useState<string>("");
  const [lastRpcError, setLastRpcError] = useState<string>("");

  const [clientName, setClientName] = useState("MyShell Test Client");
  const [redirectUri, setRedirectUri] = useState("http://127.0.0.1:8787/callback");
  const [registering, setRegistering] = useState(false);
  const [registeredClient, setRegisteredClient] = useState<Record<string, unknown> | null>(null);

  const hydrated = useHydrated();
  const origin = hydrated ? window.location.origin : "";

  const filteredLiveTools = useMemo(() => {
    const q = toolFilter.trim().toLowerCase();
    if (!q) return liveTools;
    return liveTools.filter(
      (tool) =>
        tool.name.toLowerCase().includes(q) ||
        (tool.description ?? "").toLowerCase().includes(q),
    );
  }, [liveTools, toolFilter]);

  const checkOAuthDiscovery = useCallback(async () => {
    setCheckingOAuth(true);
    try {
      const [prRes, asRes] = await Promise.all([
        fetch("/.well-known/oauth-protected-resource/mcp", { cache: "no-store" }),
        fetch("/.well-known/oauth-authorization-server", { cache: "no-store" }),
      ]);
      const protectedResource = prRes.ok
        ? ((await prRes.json().catch(() => null)) as Record<string, unknown> | null)
        : null;
      const authServer = asRes.ok
        ? ((await asRes.json().catch(() => null)) as Record<string, unknown> | null)
        : null;
      setDiscovery({
        protectedResource,
        authServer,
        checkedAt: new Date().toISOString(),
        error:
          !prRes.ok || !asRes.ok
            ? `HTTP ${prRes.status} / ${asRes.status}`
            : undefined,
      });
    } catch (reason) {
      setDiscovery({
        protectedResource: null,
        authServer: null,
        checkedAt: new Date().toISOString(),
        error: reason instanceof Error ? reason.message : "Discovery check failed",
      });
    } finally {
      setCheckingOAuth(false);
    }
  }, []);

  async function registerOAuthClient() {
    setRegistering(true);
    try {
      const response = await fetch("/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: clientName.trim(),
          redirect_uris: [redirectUri.trim()],
          scope: "read write exec",
        }),
      });
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(String(body.error_description ?? body.error ?? "Registration failed"));
      }
      setRegisteredClient(body);
      toast.success(ar ? "تم تسجيل عميل OAuth2 بنجاح" : "OAuth2 client registered");
    } catch (reason) {
      toast.error(ar ? "تعذر تسجيل العميل" : "Client registration failed", {
        description: reason instanceof Error ? reason.message : undefined,
      });
    } finally {
      setRegistering(false);
    }
  }

  async function initializeAndListTools() {
    const token = bearerToken.trim();
    if (!token) {
      toast.error(ar ? "أدخل رمز Bearer أولاً" : "Enter a Bearer MCP token first");
      return;
    }
    setConnecting(true);
    setLastRpcError("");
    try {
      const initRes = await fetch("/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "momken-myshell-console", version: "1.0.0" },
          },
        }),
      });
      const nextSessionId = initRes.headers.get("mcp-session-id") || "";
      const initBody = (await initRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!initRes.ok || initBody.error) {
        throw new Error(initBody.error?.message || `HTTP ${initRes.status}`);
      }
      if (nextSessionId) setSessionId(nextSessionId);

      const listRes = await fetch("/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...(nextSessionId ? { "MCP-Session-Id": nextSessionId } : {}),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {},
        }),
      });
      const listBody = (await listRes.json().catch(() => ({}))) as {
        result?: { tools?: DiscoveredTool[] };
        error?: { message?: string };
      };
      if (!listRes.ok || listBody.error) {
        throw new Error(listBody.error?.message || `HTTP ${listRes.status}`);
      }
      const tools = listBody.result?.tools ?? [];
      setLiveTools(tools);
      if (tools.length && !tools.some((t) => t.name === selectedTool)) {
        setSelectedTool(tools[0].name);
      }
      setLastRpcResult(JSON.stringify(listBody, null, 2));
      toast.success(
        ar
          ? `تم تحديث ${tools.length} أداة من خادم MCP`
          : `Refreshed ${tools.length} tools from /mcp`,
      );
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "MCP connection failed";
      setLastRpcError(message);
      setLiveTools([]);
      toast.error(ar ? "تعذر الاتصال بـ /mcp" : "Failed to connect to /mcp", {
        description: message,
      });
    } finally {
      setConnecting(false);
    }
  }

  async function runSelectedTool() {
    const token = bearerToken.trim();
    if (!token || !selectedTool) return;
    let parsedArgs: Record<string, unknown> = {};
    try {
      const raw = JSON.parse(toolArgsJson.trim() || "{}");
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error("Arguments must be a JSON object");
      }
      parsedArgs = raw as Record<string, unknown>;
    } catch (reason) {
      toast.error(ar ? "معاملات JSON غير صالحة" : "Invalid JSON arguments", {
        description: reason instanceof Error ? reason.message : undefined,
      });
      return;
    }

    setRunningTool(true);
    setLastRpcError("");
    try {
      const response = await fetch("/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...(sessionId ? { "MCP-Session-Id": sessionId } : {}),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: { name: selectedTool, arguments: parsedArgs },
        }),
      });
      const body = await response.json().catch(() => ({}));
      setLastRpcResult(JSON.stringify(body, null, 2));
      if (!response.ok || (body as { error?: unknown }).error) {
        const msg =
          (body as { error?: { message?: string } }).error?.message || `HTTP ${response.status}`;
        setLastRpcError(msg);
      }
    } catch (reason) {
      setLastRpcError(reason instanceof Error ? reason.message : "Tool call failed");
    } finally {
      setRunningTool(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(ar ? "تم النسخ" : "Copied");
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Copy failed");
    }
  }

  return (
    <div className="space-y-6" dir={ar ? "rtl" : "ltr"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Link
              href="/agents"
              aria-label={ar ? "رجوع إلى MCP" : "Back to MCP access"}
              className={buttonVariants({ variant: "outline", size: "icon-sm" })}
            >
              <ArrowLeft className="size-4" />
            </Link>
            <h1 className="text-xl font-semibold tracking-tight">
              {ar ? "توثيق ومختبر أدوات MyShell MCP" : "MyShell MCP docs & live test console"}
            </h1>
          </div>
          <p className="text-sm text-muted-foreground">
            {ar
              ? "اختبر تدفق OAuth2 PKCE، واكتشف بيانات الخادم، واستعرض وحدّث أدوات /mcp عبر JSON-RPC 2.0 مباشرة."
              : "Inspect OAuth2 PKCE discovery metadata, test Bearer connections, refresh live tool schemas from /mcp, and invoke JSON-RPC 2.0 tools."}
          </p>
        </div>
        <Badge variant="outline" className="font-mono text-xs" dir="ltr">
          POST {origin || ""}/mcp
        </Badge>
      </div>

      <Tabs defaultValue="console" className="space-y-4">
        <TabsList>
          <TabsTrigger value="console" className="gap-1.5">
            <TerminalSquare className="size-3.5" />
            {ar ? "مختبر الأدوات المباشر" : "Live tool console"}
          </TabsTrigger>
          <TabsTrigger value="oauth" className="gap-1.5">
            <KeyRound className="size-3.5" />
            {ar ? "تدفق OAuth2" : "OAuth2 flow"}
          </TabsTrigger>
          <TabsTrigger value="reference" className="gap-1.5">
            <Wrench className="size-3.5" />
            {ar ? "مرجع الأدوات والصلاحيات" : "Tools & scopes reference"}
          </TabsTrigger>
        </TabsList>

        {/* Live Console Tab */}
        <TabsContent value="console" className="space-y-4">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardHeader>
              <CardTitle className="text-base">
                {ar ? "الاتصال بخادم /mcp وتحديث الأدوات" : "Connect to /mcp & refresh tools"}
              </CardTitle>
              <CardDescription>
                {ar
                  ? "يُحفظ رمز Bearer في ذاكرة الجلسة فقط ولا يُخزَّن في المتصفح أو الروابط."
                  : "Bearer token stays strictly in React memory for this session and is never written to storage or URLs."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <Field className="flex-1">
                  <FieldLabel htmlFor="mcp-bearer">
                    {ar ? "رمز الوصول (MCP Bearer Token)" : "MCP Bearer token"}
                  </FieldLabel>
                  <Input
                    id="mcp-bearer"
                    type="password"
                    dir="ltr"
                    autoComplete="off"
                    placeholder="mcp_..."
                    value={bearerToken}
                    onChange={(e) => setBearerToken(e.target.value)}
                  />
                </Field>
                <Button
                  type="button"
                  disabled={connecting || !bearerToken.trim()}
                  onClick={() => void initializeAndListTools()}
                  className="gap-2"
                >
                  {connecting ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <RefreshCw className="size-4" />
                  )}
                  {liveTools.length
                    ? ar ? "تحديث الأدوات" : "Refresh tools"
                    : ar ? "اتصال وجلب الأدوات" : "Connect & list tools"}
                </Button>
              </div>
              {sessionId && (
                <p className="text-xs text-muted-foreground font-mono" dir="ltr">
                  MCP-Session-Id: {sessionId}
                </p>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="rounded-2xl border-border bg-card shadow-none lg:col-span-2">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">
                  {ar ? "الأدوات المكتشفة" : "Discovered tools"} ({liveTools.length})
                </CardTitle>
                <div className="relative pt-1">
                  <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                  <Input
                    value={toolFilter}
                    onChange={(e) => setToolFilter(e.target.value)}
                    placeholder={ar ? "تصفية الأدوات..." : "Filter tools…"}
                    className="h-8 ps-8 text-xs"
                  />
                </div>
              </CardHeader>
              <CardContent className="max-h-96 space-y-1.5 overflow-auto">
                {filteredLiveTools.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    {liveTools.length === 0
                      ? ar
                        ? "اتصل برمز MCP لعرض الأدوات الحية المتاحة لنطاقك."
                        : "Connect with an MCP token to load live tools for its scope."
                      : ar
                        ? "لا توجد أدوات مطابقة."
                        : "No matching tools."}
                  </p>
                ) : (
                  filteredLiveTools.map((tool) => (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => {
                        setSelectedTool(tool.name);
                        setToolArgsJson("{}");
                      }}
                      className={`w-full rounded-lg border px-3 py-2 text-start transition-colors ${
                        selectedTool === tool.name
                          ? "border-foreground bg-muted"
                          : "hover:bg-muted/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs font-medium" dir="ltr">
                          {tool.name}
                        </span>
                        {tool.annotations?.readOnlyHint && (
                          <Badge variant="secondary" className="text-[10px]">
                            read
                          </Badge>
                        )}
                      </div>
                      {tool.description && (
                        <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                          {tool.description}
                        </p>
                      )}
                    </button>
                  ))
                )}
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-border bg-card shadow-none lg:col-span-3">
              <CardHeader>
                <CardTitle className="text-sm font-mono" dir="ltr">
                  {selectedTool ? `tools/call → ${selectedTool}` : "tools/call"}
                </CardTitle>
                <CardDescription>
                  {ar
                    ? "أرسل استدعاء JSON-RPC 2.0 فعلي إلى خادم /mcp ضمن حدود صلاحيات الرمز."
                    : "Send a live JSON-RPC 2.0 invocation to /mcp enforced by the token's server-side scopes."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Field>
                  <FieldLabel htmlFor="mcp-args">
                    {ar ? "المعاملات (JSON)" : "Arguments (JSON)"}
                  </FieldLabel>
                  <Textarea
                    id="mcp-args"
                    dir="ltr"
                    rows={5}
                    className="font-mono text-xs"
                    value={toolArgsJson}
                    onChange={(e) => setToolArgsJson(e.target.value)}
                  />
                </Field>
                <Button
                  type="button"
                  disabled={runningTool || !bearerToken.trim() || !selectedTool}
                  onClick={() => void runSelectedTool()}
                  className="gap-2"
                >
                  {runningTool ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Play className="size-4" />
                  )}
                  {ar ? "تنفيذ الأداة" : "Run tool"}
                </Button>

                {lastRpcError && (
                  <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                    <XCircle className="mt-0.5 size-4 shrink-0" />
                    <span className="break-all font-mono" dir="ltr">
                      {lastRpcError}
                    </span>
                  </div>
                )}

                {lastRpcResult && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted-foreground">
                        {ar ? "استجابة JSON-RPC 2.0" : "JSON-RPC 2.0 response"}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 gap-1 text-xs"
                        onClick={() => void copy(lastRpcResult)}
                      >
                        <Copy className="size-3" />
                        {ar ? "نسخ" : "Copy"}
                      </Button>
                    </div>
                    <pre
                      className="max-h-72 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-5"
                      dir="ltr"
                    >
                      {lastRpcResult}
                    </pre>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* OAuth2 Flow Tab */}
        <TabsContent value="oauth" className="space-y-4">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
              <div className="space-y-1">
                <CardTitle className="text-base">
                  {ar ? "فحص اكتشاف OAuth2 (PKCE S256)" : "OAuth2 discovery check (PKCE S256)"}
                </CardTitle>
                <CardDescription>
                  {ar
                    ? "يتحقق من /.well-known/oauth-protected-resource/mcp و/.well-known/oauth-authorization-server."
                    : "Queries live metadata from /.well-known/oauth-protected-resource/mcp and /.well-known/oauth-authorization-server."}
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={checkingOAuth}
                onClick={() => void checkOAuthDiscovery()}
                className="gap-2"
              >
                {checkingOAuth ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <ShieldCheck className="size-4" />
                )}
                {ar ? "فحص نقاط الاكتشاف" : "Check discovery"}
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {!discovery ? (
                <p className="text-sm text-muted-foreground">
                  {ar
                    ? "اضغط «فحص نقاط الاكتشاف» للتحقق من إعدادات OAuth2 الحية."
                    : "Click “Check discovery” to query the live OAuth2 metadata endpoints."}
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs">
                    {discovery.error ? (
                      <XCircle className="size-4 text-destructive" />
                    ) : (
                      <CheckCircle2 className="size-4 text-[#10a37f]" />
                    )}
                    <span className="font-medium">
                      {discovery.error
                        ? `${ar ? "فشل الفحص:" : "Check failed:"} ${discovery.error}`
                        : ar
                          ? "نقاط اكتشاف OAuth2 متاحة وتستجيب"
                          : "OAuth2 discovery endpoints are live"}
                    </span>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-1">
                      <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                        /.well-known/oauth-protected-resource/mcp
                      </p>
                      <pre className="max-h-56 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs" dir="ltr">
                        {JSON.stringify(discovery.protectedResource, null, 2)}
                      </pre>
                    </div>
                    <div className="space-y-1">
                      <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                        /.well-known/oauth-authorization-server
                      </p>
                      <pre className="max-h-56 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs" dir="ltr">
                        {JSON.stringify(discovery.authServer, null, 2)}
                      </pre>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardHeader>
              <CardTitle className="text-base">
                {ar ? "تسجيل عميل OAuth2 ديناميكي (/oauth/register)" : "Dynamic OAuth2 client registration (/oauth/register)"}
              </CardTitle>
              <CardDescription>
                {ar
                  ? "اختبر تسجيل عميل عام (بدون client_secret) يستخدم Authorization Code + PKCE S256."
                  : "Test RFC 7591 public client registration (Authorization Code + PKCE S256)."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <FieldGroup className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="oauth-client-name">
                    {ar ? "اسم العميل" : "Client name"}
                  </FieldLabel>
                  <Input
                    id="oauth-client-name"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="oauth-redirect">
                    {ar ? "رابط إعادة التوجيه (HTTPS أو loopback)" : "Redirect URI"}
                  </FieldLabel>
                  <Input
                    id="oauth-redirect"
                    dir="ltr"
                    value={redirectUri}
                    onChange={(e) => setRedirectUri(e.target.value)}
                  />
                  <FieldDescription>
                    {ar ? "يقبل HTTPS أو 127.0.0.1 فقط." : "HTTPS or loopback URIs only."}
                  </FieldDescription>
                </Field>
              </FieldGroup>
              <Button
                type="button"
                variant="outline"
                disabled={registering || !clientName.trim() || !redirectUri.trim()}
                onClick={() => void registerOAuthClient()}
                className="gap-2"
              >
                {registering && <LoaderCircle className="size-4 animate-spin" />}
                {ar ? "تسجيل عميل اختبار" : "Register test client"}
              </Button>
              {registeredClient && (
                <pre className="max-h-56 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs" dir="ltr">
                  {JSON.stringify(registeredClient, null, 2)}
                </pre>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Reference Tab */}
        <TabsContent value="reference" className="space-y-4">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardHeader>
              <CardTitle className="text-base">
                {ar ? "نطاقات الصلاحيات (Scopes)" : "Authorization scopes"}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-3">
              {REFERENCE_SCOPES.map((item) => (
                <div key={item.scope} className="rounded-xl border border-border p-3 space-y-1.5">
                  <Badge variant="outline" className="font-mono text-xs">
                    {item.scope}
                  </Badge>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {ar ? item.ar : item.en}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardHeader>
              <CardTitle className="text-base">
                {ar ? "كتالوج أدوات MCP المدمجة" : "Built-in MCP tool catalog"}
              </CardTitle>
              <CardDescription>
                {ar
                  ? "تُفرض جميع الصلاحيات وقيود الأجهزة والمسارات والأوامر على الخادم."
                  : "All scopes, host allowlists, path roots, command allowlists, and approval gates are enforced server-side."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {KNOWN_TOOL_CATEGORIES.map((category) => (
                <div key={category.group} className="overflow-hidden rounded-xl border border-border">
                  <div className="divide-y divide-border sm:hidden">
                    <div className="bg-muted/30 px-3.5 py-2 text-xs font-semibold">
                      {ar ? category.arGroup : category.group}
                    </div>
                    {category.tools.map((tool) => (
                      <div
                        key={tool.name}
                        className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                      >
                        <span className="min-w-0 truncate font-mono text-xs" dir="ltr">
                          {tool.name}
                        </span>
                        <Badge
                          variant={tool.scope === "exec" ? "secondary" : "outline"}
                          className="shrink-0 font-mono text-[11px]"
                        >
                          {tool.scope}
                        </Badge>
                      </div>
                    ))}
                  </div>
                  <div className="hidden overflow-x-auto sm:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{ar ? category.arGroup : category.group}</TableHead>
                          <TableHead className="w-28 text-end">{ar ? "النطاق" : "Scope"}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {category.tools.map((tool) => (
                          <TableRow key={tool.name}>
                            <TableCell className="font-mono text-xs" dir="ltr">
                              {tool.name}
                            </TableCell>
                            <TableCell className="text-end">
                              <Badge
                                variant={tool.scope === "exec" ? "secondary" : "outline"}
                                className="font-mono text-[11px]"
                              >
                                {tool.scope}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
