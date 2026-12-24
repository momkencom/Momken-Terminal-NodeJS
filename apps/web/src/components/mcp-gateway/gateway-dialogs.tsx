"use client";

import { useState } from "react";
import {
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Terminal,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  UPSTREAM_STARTER_PRESETS,
  type GatewayDefaultPolicy,
  type GatewayPolicyEffect,
  type GatewayScope,
  type LocalMcpServerOptionDto,
  type McpGatewayAuditLogDto,
  type McpGatewayKeyDto,
  type McpGatewayPolicyDto,
  type McpGatewayUpstreamDto,
  type OAuthClientOptionDto,
  type UpstreamAuthType,
  type UpstreamStarterPreset,
  type UpstreamTransport,
} from "@/lib/mcp-gateway-types";

// ============================================================================
// Create Gateway Dialog
// ============================================================================

export function CreateGatewayDialog({
  open,
  onOpenChange,
  ar,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ar: boolean;
  onCreated: (gatewayId: string) => void;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [defaultPolicy, setDefaultPolicy] = useState<GatewayDefaultPolicy>("allow");
  const [rateLimit, setRateLimit] = useState("120");
  const [includeBuiltin, setIncludeBuiltin] = useState(true);
  const [busy, setBusy] = useState(false);

  const policyLabels: Record<GatewayDefaultPolicy, string> = {
    allow: ar ? "سماح ما لم تُمنع (Allow)" : "Allow unless denied",
    require_approval: ar ? "تتطلب موافقة (Approval)" : "Require approval",
    deny: ar ? "حظر افتراضي (Fail-closed)" : "Deny by default (Fail-closed)",
  };

  async function submit() {
    if (!name.trim()) {
      toast.error(ar ? "أدخل اسم البوابة" : "Gateway name is required");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/v1/mcp/gateway/gateways", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim() || undefined,
          description: description.trim(),
          default_policy: defaultPolicy,
          include_builtin_tools: includeBuiltin,
          rate_limit_per_min: Number(rateLimit) || 120,
        }),
      });
      const data = (await res.json()) as { id?: string; message?: string; error?: string };
      if (!res.ok || !data.id) {
        throw new Error(data.message || data.error || "Failed to create gateway");
      }
      toast.success(ar ? "تم إنشاء بوابة MCP" : "MCP Gateway created");
      setName("");
      setSlug("");
      setDescription("");
      onOpenChange(false);
      onCreated(data.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create gateway");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-lg" dir={ar ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>{ar ? "إنشاء بوابة MCP جديدة" : "Create MCP Gateway"}</DialogTitle>
          <DialogDescription>
            {ar
              ? "نقطة وصول مستقلة لها خوادمها وسياسات الوصول ومفاتيح الوكلاء الخاصة بها."
              : "A dedicated MCP control plane endpoint with its own bound upstreams, access policy, and API keys."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3.5">
          <div className="grid gap-1.5">
            <Label htmlFor="gw-name">{ar ? "الاسم" : "Gateway name"}</Label>
            <Input
              id="gw-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={ar ? "مثل: بوابة الإنتاج" : "e.g. Production Agents"}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="gw-slug">{ar ? "المعرّف (Slug)" : "Endpoint slug"}</Label>
              <Input
                id="gw-slug"
                dir="ltr"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="prod-ops"
                className="font-mono text-xs"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="gw-rate">{ar ? "حد الطلبات/دقيقة" : "Rate limit (req/min)"}</Label>
              <Input
                id="gw-rate"
                dir="ltr"
                type="number"
                min={1}
                max={10000}
                value={rateLimit}
                onChange={(e) => setRateLimit(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label>{ar ? "السياسة الافتراضية" : "Default policy behavior"}</Label>
            <Select
              value={defaultPolicy}
              onValueChange={(v) => {
                if (v) setDefaultPolicy(v as GatewayDefaultPolicy);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue>{policyLabels[defaultPolicy]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="allow">{policyLabels.allow}</SelectItem>
                <SelectItem value="require_approval">{policyLabels.require_approval}</SelectItem>
                <SelectItem value="deny">{policyLabels.deny}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="gw-desc">{ar ? "الوصف" : "Description"}</Label>
            <Textarea
              id="gw-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={ar ? "وصف مختصر لنطاق البوابة…" : "Optional description for operators…"}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border/80 bg-muted/30 px-3 py-2.5">
            <div>
              <p className="text-xs font-medium text-foreground">
                {ar ? "تضمين أدوات Momken المدمجة" : "Include Momken Core tools"}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {ar
                  ? "ربط أدوات Momken (momken__*) تلقائياً بالبوابة الجديدة"
                  : "Automatically bind built-in Momken infrastructure tools (momken__*)"}
              </p>
            </div>
            <Switch checked={includeBuiltin} onCheckedChange={setIncludeBuiltin} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !name.trim()}>
            {busy ? (ar ? "جارٍ الإنشاء…" : "Creating…") : ar ? "إنشاء البوابة" : "Create Gateway"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Create Upstream Dialog (with Starter Presets)
// ============================================================================

export function CreateUpstreamDialog({
  open,
  onOpenChange,
  ar,
  activeGatewayId,
  localServers,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ar: boolean;
  activeGatewayId: string;
  localServers: LocalMcpServerOptionDto[];
  onCreated: (upstreamId: string) => void;
}) {
  const [selectedPreset, setSelectedPreset] = useState<string>("custom");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [transport, setTransport] = useState<UpstreamTransport>("streamable_http");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [localServerId, setLocalServerId] = useState(localServers[0]?.id ?? "");
  const [authType, setAuthType] = useState<UpstreamAuthType>("none");
  const [authHeaderName, setAuthHeaderName] = useState("X-API-Key");
  const [authToken, setAuthToken] = useState("");
  const [customHeadersText, setCustomHeadersText] = useState("");
  const [rateLimit, setRateLimit] = useState("120");
  const [circuitThreshold, setCircuitThreshold] = useState("5");
  const [description, setDescription] = useState("");
  const [syncAfterCreate, setSyncAfterCreate] = useState(true);
  const [busy, setBusy] = useState(false);

  const transportLabels: Record<UpstreamTransport, string> = {
    streamable_http: ar ? "خادم MCP بعيد (Streamable HTTP)" : "Remote MCP server (Streamable HTTP)",
    local_stdio: ar ? "خادم MCP محلي / على الجهاز (Stdio)" : "Local / Device Stdio MCP server",
    builtin: ar ? "أدوات Momken الأساسية" : "Momken Built-in Core",
  };

  const authLabels: Record<UpstreamAuthType, string> = {
    none: ar ? "بدون مصادقة" : "No authentication",
    bearer: ar ? "رمز Bearer مشفر" : "Encrypted Bearer token",
    api_key: ar ? "ترويسة مفتاح API مخصصة" : "Encrypted API Key header",
    custom_headers: ar ? "ترويسات HTTP مخصصة (JSON)" : "Custom HTTP headers (JSON)",
  };

  function applyPreset(preset: UpstreamStarterPreset) {
    setSelectedPreset(preset.id);
    if (preset.id === "custom") return;
    setName(preset.name);
    setSlug(preset.slug);
    setEndpointUrl(preset.endpointUrl);
    setAuthType(preset.authType);
    if (preset.authHeaderName) setAuthHeaderName(preset.authHeaderName);
    setDescription(ar ? preset.descriptionAr : preset.description);
    setTransport("streamable_http");
  }

  const selectedLocalServer = localServers.find((s) => s.id === localServerId);

  async function submit() {
    if (!name.trim()) return;
    let parsedHeaders: Record<string, string> | undefined;
    if (transport === "streamable_http" && authType === "custom_headers" && customHeadersText.trim()) {
      try {
        parsedHeaders = JSON.parse(customHeadersText) as Record<string, string>;
      } catch {
        toast.error(ar ? "صيغة JSON للترويسات غير صالحة" : "Custom headers must be valid JSON");
        return;
      }
    }

    setBusy(true);
    try {
      const res = await fetch("/api/v1/mcp/gateway/upstreams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim() || undefined,
          description: description.trim(),
          transport,
          endpoint_url: transport === "streamable_http" ? endpointUrl.trim() : "",
          local_server_id: transport === "local_stdio" ? localServerId : null,
          auth_type: transport === "streamable_http" ? authType : "none",
          auth_header_name: authType === "api_key" ? authHeaderName.trim() || "X-API-Key" : "",
          auth_token: authToken.trim() || undefined,
          custom_headers: parsedHeaders,
          rate_limit_per_min: Number(rateLimit) || 120,
          circuit_breaker_threshold: Number(circuitThreshold) || 5,
          gateway_id: activeGatewayId,
        }),
      });
      const data = (await res.json()) as { id?: string; message?: string; error?: string };
      if (!res.ok || !data.id) {
        throw new Error(data.message || data.error || "Failed to register upstream server");
      }

      if (syncAfterCreate && transport === "streamable_http") {
        const syncRes = await fetch(`/api/v1/mcp/gateway/upstreams/${data.id}/sync`, {
          method: "POST",
        });
        if (!syncRes.ok) {
          const syncErr = (await syncRes.json().catch(() => ({}))) as { message?: string };
          toast.warning(
            syncErr.message ||
              (ar
                ? "تمت الإضافة لكن تعذّر مزامنة الأدوات تلقائياً"
                : "Upstream added, but automatic tool sync failed"),
          );
        } else {
          toast.success(ar ? "تمت إضافة الخادم ومزامنة الأدوات" : "Upstream server connected & synced");
        }
      } else {
        toast.success(ar ? "تمت إضافة خادم MCP" : "Upstream server added");
      }

      setName("");
      setSlug("");
      setEndpointUrl("");
      setAuthToken("");
      setCustomHeadersText("");
      setDescription("");
      setSelectedPreset("custom");
      onOpenChange(false);
      onCreated(data.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to register upstream server");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-xl" dir={ar ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>{ar ? "ربط خادم MCP خارجي أو محلي" : "Connect Upstream MCP Server"}</DialogTitle>
          <DialogDescription>
            {ar
              ? "يتم حقن بيانات الاعتماد المشفرة من جانب الخادم فقط ولا تُكشف أبداً للوكلاء المتصلين."
              : "Upstream tokens are AES-256-GCM encrypted at rest and injected server-side—agents never see upstream credentials."}
          </DialogDescription>
        </DialogHeader>

        {/* Quick-start Presets */}
        <div className="rounded-lg border border-border/80 bg-muted/20 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              {ar ? "قوالب سريعة (Quick-start Presets)" : "Quick-start Starter Presets"}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {UPSTREAM_STARTER_PRESETS.map((p) => {
              const active = selectedPreset === p.id;
              return (
                <Button
                  key={p.id}
                  type="button"
                  size="sm"
                  variant={active ? "default" : "outline"}
                  className="h-7 text-xs"
                  onClick={() => applyPreset(p)}
                >
                  {ar ? p.labelAr : p.label}
                </Button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="up-name">{ar ? "اسم الخادم" : "Server name"}</Label>
              <Input
                id="up-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={ar ? "مثل: GitHub MCP" : "e.g. GitHub MCP"}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="up-slug">{ar ? "بادئة الأدوات (Slug)" : "Namespace slug"}</Label>
              <Input
                id="up-slug"
                dir="ltr"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="github"
                className="font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label>{ar ? "نوع النقل" : "Transport"}</Label>
            <Select
              value={transport}
              onValueChange={(v) => {
                if (v) setTransport(v as UpstreamTransport);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue>{transportLabels[transport]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="streamable_http">{transportLabels.streamable_http}</SelectItem>
                <SelectItem value="local_stdio">{transportLabels.local_stdio}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {transport === "streamable_http" ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="up-url">{ar ? "رابط نقطة النهاية (HTTP/HTTPS)" : "MCP Endpoint URL"}</Label>
                <Input
                  id="up-url"
                  dir="ltr"
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                  placeholder="https://mcp.example.com/mcp"
                  className="font-mono text-xs"
                />
              </div>

              <div className="grid gap-1.5">
                <Label>{ar ? "مصادقة الخادم (Upstream Auth)" : "Upstream Authentication"}</Label>
                <Select
                  value={authType}
                  onValueChange={(v) => {
                    if (v) setAuthType(v as UpstreamAuthType);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>{authLabels[authType]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{authLabels.none}</SelectItem>
                    <SelectItem value="bearer">{authLabels.bearer}</SelectItem>
                    <SelectItem value="api_key">{authLabels.api_key}</SelectItem>
                    <SelectItem value="custom_headers">{authLabels.custom_headers}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {(authType === "bearer" || authType === "api_key") && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {authType === "api_key" && (
                    <div className="grid gap-1.5">
                      <Label htmlFor="up-header">{ar ? "اسم الترويسة" : "Header name"}</Label>
                      <Input
                        id="up-header"
                        dir="ltr"
                        value={authHeaderName}
                        onChange={(e) => setAuthHeaderName(e.target.value)}
                        placeholder="X-API-Key"
                        className="font-mono text-xs"
                      />
                    </div>
                  )}
                  <div className={authType === "bearer" ? "grid gap-1.5 sm:col-span-2" : "grid gap-1.5"}>
                    <Label htmlFor="up-token">
                      {authType === "bearer"
                        ? ar
                          ? "رمز Bearer"
                          : "Bearer token (write-only)"
                        : ar
                          ? "قيمة المفتاح"
                          : "API key secret (write-only)"}
                    </Label>
                    <Input
                      id="up-token"
                      dir="ltr"
                      type="password"
                      value={authToken}
                      onChange={(e) => setAuthToken(e.target.value)}
                      placeholder="••••••••••••"
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
              )}

              {authType === "custom_headers" && (
                <div className="grid gap-1.5">
                  <Label htmlFor="up-headers">{ar ? "ترويسات HTTP (JSON)" : "Custom headers JSON (write-only)"}</Label>
                  <Textarea
                    id="up-headers"
                    dir="ltr"
                    rows={3}
                    value={customHeadersText}
                    onChange={(e) => setCustomHeadersText(e.target.value)}
                    placeholder={'{\n  "X-Workspace-Key": "secret"\n}'}
                    className="font-mono text-xs"
                  />
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="up-rate">{ar ? "حد الطلبات/دقيقة" : "Rate limit (req/min)"}</Label>
                  <Input
                    id="up-rate"
                    dir="ltr"
                    type="number"
                    min={1}
                    max={10000}
                    value={rateLimit}
                    onChange={(e) => setRateLimit(e.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="up-circuit">{ar ? "عتبة قاطع الدائرة (إخفاقات)" : "Circuit breaker threshold"}</Label>
                  <Input
                    id="up-circuit"
                    dir="ltr"
                    type="number"
                    min={1}
                    max={100}
                    value={circuitThreshold}
                    onChange={(e) => setCircuitThreshold(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border/80 bg-muted/30 px-3 py-2">
                <span className="text-xs text-muted-foreground">
                  {ar
                    ? "اكتشاف ومزامنة قائمة الأدوات فوراً بعد الإضافة"
                    : "Discover and sync tools immediately after adding"}
                </span>
                <Switch checked={syncAfterCreate} onCheckedChange={setSyncAfterCreate} />
              </div>
            </>
          ) : (
            <div className="grid gap-1.5">
              <Label>{ar ? "خادم MCP المحلي المسجل" : "Registered Local MCP server"}</Label>
              {localServers.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  {ar
                    ? "لا توجد خوادم MCP محلية بعد. أضف واحداً من صفحة وكلاء الذكاء الاصطناعي وMCP أولاً."
                    : "No local stdio MCP servers registered yet. Add one on AI Agents & MCP first."}
                </p>
              ) : (
                <Select
                  value={localServerId}
                  onValueChange={(v) => {
                    if (v) setLocalServerId(v);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {selectedLocalServer
                        ? `${selectedLocalServer.name} (${selectedLocalServer.target})`
                        : ar
                          ? "اختر خادماً…"
                          : "Select server…"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {localServers.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} ({s.target})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="up-desc">{ar ? "ملاحظة تشغيلية" : "Description"}</Label>
            <Input
              id="up-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={ar ? "وصف مختصر لأدوات هذا الخادم…" : "Short summary of tools provided…"}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={
              busy ||
              !name.trim() ||
              (transport === "streamable_http" ? !endpointUrl.trim() : !localServerId)
            }
          >
            {busy ? (ar ? "جارٍ الربط…" : "Connecting…") : ar ? "ربط الخادم" : "Connect Upstream"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Edit Upstream Form & Dialog
// ============================================================================

function EditUpstreamForm({
  upstream,
  onOpenChange,
  ar,
  onSaved,
}: {
  upstream: McpGatewayUpstreamDto;
  onOpenChange: (open: boolean) => void;
  ar: boolean;
  onSaved: () => void;
}) {
  const [name, setName] = useState(upstream.name);
  const [description, setDescription] = useState(upstream.description ?? "");
  const [endpointUrl, setEndpointUrl] = useState(upstream.endpoint_url ?? "");
  const [authType, setAuthType] = useState<UpstreamAuthType>(upstream.auth_type);
  const [authHeaderName, setAuthHeaderName] = useState(upstream.auth_header_name || "X-API-Key");
  const [authToken, setAuthToken] = useState("");
  const [customHeadersText, setCustomHeadersText] = useState("");
  const [rateLimit, setRateLimit] = useState(String(upstream.rate_limit_per_min || 120));
  const [circuitThreshold, setCircuitThreshold] = useState(String(upstream.circuit_breaker_threshold || 5));
  const [enabled, setEnabled] = useState(upstream.enabled);
  const [busy, setBusy] = useState(false);
  const [resettingCircuit, setResettingCircuit] = useState(false);
  const [confirmResetCircuitOpen, setConfirmResetCircuitOpen] = useState(false);

  const authLabels: Record<UpstreamAuthType, string> = {
    none: ar ? "بدون مصادقة" : "No authentication",
    bearer: ar ? "رمز Bearer مشفر" : "Encrypted Bearer token",
    api_key: ar ? "ترويسة مفتاح API مخصصة" : "Encrypted API Key header",
    custom_headers: ar ? "ترويسات HTTP مخصصة (JSON)" : "Custom HTTP headers (JSON)",
  };

  async function handleResetCircuit() {
    setResettingCircuit(true);
    try {
      const res = await fetch(`/api/v1/mcp/gateway/upstreams/${upstream.id}/reset-circuit`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed to reset circuit");
      toast.success(ar ? "تمت إعادة تعيين قاطع الدائرة" : "Circuit breaker reset to closed");
      setConfirmResetCircuitOpen(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reset circuit");
    } finally {
      setResettingCircuit(false);
    }
  }

  async function submit() {
    if (!name.trim()) return;
    let parsedHeaders: Record<string, string> | undefined;
    if (upstream.transport === "streamable_http" && authType === "custom_headers" && customHeadersText.trim()) {
      try {
        parsedHeaders = JSON.parse(customHeadersText) as Record<string, string>;
      } catch {
        toast.error(ar ? "صيغة JSON للترويسات غير صالحة" : "Custom headers must be valid JSON");
        return;
      }
    }

    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        description: description.trim(),
        enabled,
        rate_limit_per_min: Number(rateLimit) || 120,
        circuit_breaker_threshold: Number(circuitThreshold) || 5,
      };

      if (upstream.transport === "streamable_http") {
        payload.endpoint_url = endpointUrl.trim();
        payload.auth_type = authType;
        payload.auth_header_name = authHeaderName.trim() || "X-API-Key";
        if (authToken.trim()) {
          payload.auth_token = authToken.trim();
        }
        if (parsedHeaders) {
          payload.custom_headers = parsedHeaders;
        }
      }

      const res = await fetch(`/api/v1/mcp/gateway/upstreams/${upstream.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(data.message || "Failed to update upstream");
      }

      toast.success(ar ? "تم تحديث الخادم بنجاح" : "Upstream updated successfully");
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update upstream");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-xl" dir={ar ? "rtl" : "ltr"}>
      <DialogHeader>
        <DialogTitle>{ar ? "تعديل خادم MCP" : "Edit Upstream Server"}</DialogTitle>
        <DialogDescription>
          {upstream.name} ({upstream.slug})
        </DialogDescription>
      </DialogHeader>

      {/* Circuit Breaker Status Banner */}
      <div
        className={`flex items-center justify-between rounded-xl border p-3 transition-colors ${
          upstream.circuit_state === "open"
            ? "border-destructive/50 bg-destructive/10"
            : (upstream.consecutive_failures ?? 0) > 0
              ? "border-amber-500/40 bg-amber-500/10"
              : "border-border bg-muted/20"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            {upstream.circuit_state === "open" ? (
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-destructive" />
            ) : (upstream.consecutive_failures ?? 0) > 0 ? (
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
            ) : (
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#10a37f]" />
            )}
          </span>
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-xs font-semibold">
                {ar ? "حالة قاطع الدائرة:" : "Circuit Breaker:"}{" "}
              </p>
              <Badge
                variant={upstream.circuit_state === "open" ? "destructive" : "secondary"}
                className="font-mono text-[10px]"
              >
                {upstream.circuit_state === "open"
                  ? ar
                    ? "مفصول (OPEN)"
                    : "TRIPPED (OPEN)"
                  : ar
                    ? "سليم (CLOSED)"
                    : "HEALTHY (CLOSED)"}
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {ar
                ? `الإخفاقات المتتالية: ${upstream.consecutive_failures} / ${upstream.circuit_breaker_threshold}`
                : `Consecutive failures: ${upstream.consecutive_failures} / ${upstream.circuit_breaker_threshold}`}
            </p>
          </div>
        </div>
        {upstream.circuit_state === "open" && (
          <Button
            size="sm"
            variant="destructive"
            className="min-h-9 text-xs sm:h-7 sm:min-h-0"
            onClick={() => setConfirmResetCircuitOpen(true)}
            disabled={resettingCircuit}
          >
            <RotateCcw className="mr-1.5 h-3 w-3" />
            {ar ? "إعادة تعيين القاطع" : "Reset Circuit"}
          </Button>
        )}
      </div>

      <div className="grid gap-3.5">
        <div className="grid gap-1.5">
          <Label htmlFor="edit-up-name">{ar ? "اسم الخادم" : "Server name"}</Label>
          <Input
            id="edit-up-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        {upstream.transport === "streamable_http" && (
          <>
            <div className="grid gap-1.5">
              <Label htmlFor="edit-up-url">{ar ? "رابط نقطة النهاية" : "Endpoint URL"}</Label>
              <Input
                id="edit-up-url"
                dir="ltr"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            <div className="grid gap-1.5">
              <Label>{ar ? "نوع المصادقة" : "Authentication Type"}</Label>
              <Select
                value={authType}
                onValueChange={(v) => {
                  if (v) setAuthType(v as UpstreamAuthType);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{authLabels[authType]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{authLabels.none}</SelectItem>
                  <SelectItem value="bearer">{authLabels.bearer}</SelectItem>
                  <SelectItem value="api_key">{authLabels.api_key}</SelectItem>
                  <SelectItem value="custom_headers">{authLabels.custom_headers}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {(authType === "bearer" || authType === "api_key") && (
              <div className="grid gap-3 sm:grid-cols-2">
                {authType === "api_key" && (
                  <div className="grid gap-1.5">
                    <Label htmlFor="edit-up-header">{ar ? "اسم الترويسة" : "Header name"}</Label>
                    <Input
                      id="edit-up-header"
                      dir="ltr"
                      value={authHeaderName}
                      onChange={(e) => setAuthHeaderName(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                )}
                <div className={authType === "bearer" ? "grid gap-1.5 sm:col-span-2" : "grid gap-1.5"}>
                  <Label htmlFor="edit-up-token">
                    {ar ? "تحديث الرمز السري (اتركه فارغاً للإبقاء على الحالي)" : "Update secret (leave blank to keep)"}
                  </Label>
                  <Input
                    id="edit-up-token"
                    dir="ltr"
                    type="password"
                    value={authToken}
                    onChange={(e) => setAuthToken(e.target.value)}
                    placeholder={upstream.auth_configured ? "•••••••••••• (Configured)" : "New secret…"}
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            )}

            {authType === "custom_headers" && (
              <div className="grid gap-1.5">
                <Label htmlFor="edit-up-headers">
                  {ar ? "ترويسات HTTP مخصصة (اتركها فارغة للإبقاء)" : "Custom HTTP Headers (JSON)"}
                </Label>
                <Textarea
                  id="edit-up-headers"
                  dir="ltr"
                  rows={3}
                  value={customHeadersText}
                  onChange={(e) => setCustomHeadersText(e.target.value)}
                  placeholder={upstream.auth_configured ? "Configured — enter new JSON to overwrite" : '{"X-Header": "value"}'}
                  className="font-mono text-xs"
                />
              </div>
            )}
          </>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="edit-up-rate">{ar ? "حد الطلبات/دقيقة" : "Rate limit (req/min)"}</Label>
            <Input
              id="edit-up-rate"
              dir="ltr"
              type="number"
              min={1}
              max={10000}
              value={rateLimit}
              onChange={(e) => setRateLimit(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="edit-up-circuit">{ar ? "عتبة قاطع الدائرة" : "Circuit breaker threshold"}</Label>
            <Input
              id="edit-up-circuit"
              dir="ltr"
              type="number"
              min={1}
              max={100}
              value={circuitThreshold}
              onChange={(e) => setCircuitThreshold(e.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="edit-up-desc">{ar ? "الوصف" : "Description"}</Label>
          <Input
            id="edit-up-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border/80 bg-muted/30 px-3 py-2">
          <span className="text-xs font-medium">{ar ? "تمكين الخادم" : "Server enabled"}</span>
          <Switch checked={enabled} onCheckedChange={setEnabled} />
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
          {ar ? "إلغاء" : "Cancel"}
        </Button>
        <Button onClick={() => void submit()} disabled={busy || !name.trim()}>
          {busy ? (ar ? "جارٍ الحفظ…" : "Saving…") : ar ? "حفظ التغييرات" : "Save Changes"}
        </Button>
      </DialogFooter>
    </DialogContent>
    <ConfirmActionDialog
      open={confirmResetCircuitOpen}
      onOpenChange={(open) => {
        if (!resettingCircuit) setConfirmResetCircuitOpen(open);
      }}
      title={ar ? "إعادة ضبط قاطع الدائرة؟" : "Reset circuit breaker state?"}
      description={
        ar
          ? `سيتم مسح عداد الإخفاقات المتتالية وإعادة فتح حركة المرور فوراً نحو الخادم "${upstream.name}".`
          : `This clears consecutive failure counts (${upstream.consecutive_failures}/${upstream.circuit_breaker_threshold}) and immediately resumes routing traffic to "${upstream.name}".`
      }
      cancelLabel={ar ? "إلغاء" : "Cancel"}
      confirmLabel={
        resettingCircuit
          ? ar
            ? "جارٍ إعادة الضبط…"
            : "Resetting…"
          : ar
            ? "إعادة ضبط القاطع"
            : "Reset circuit"
      }
      busy={resettingCircuit}
      onConfirm={() => void handleResetCircuit()}
    />
    </>
  );
}

export function EditUpstreamDialog({
  upstream,
  onOpenChange,
  ar,
  onSaved,
}: {
  upstream: McpGatewayUpstreamDto | null;
  onOpenChange: (open: boolean) => void;
  ar: boolean;
  onSaved: () => void;
}) {
  if (!upstream) return null;
  return (
    <Dialog open={Boolean(upstream)} onOpenChange={onOpenChange}>
      <EditUpstreamForm
        key={upstream.id}
        upstream={upstream}
        onOpenChange={onOpenChange}
        ar={ar}
        onSaved={onSaved}
      />
    </Dialog>
  );
}

// ============================================================================
// Create Policy Dialog (with Client Targeting)
// ============================================================================

export function CreatePolicyDialog({
  open,
  onOpenChange,
  ar,
  gatewayId,
  upstreams,
  keys = [],
  oauthClients = [],
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ar: boolean;
  gatewayId: string;
  upstreams: McpGatewayUpstreamDto[];
  keys?: McpGatewayKeyDto[];
  oauthClients?: OAuthClientOptionDto[];
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [clientTarget, setClientTarget] = useState("*");
  const [upstreamId, setUpstreamId] = useState("*");
  const [toolPattern, setToolPattern] = useState("*");
  const [effect, setEffect] = useState<GatewayPolicyEffect>("require_approval");
  const [priority, setPriority] = useState("50");
  const [readOnlyOnly, setReadOnlyOnly] = useState(false);
  const [maxArgsBytes, setMaxArgsBytes] = useState("");
  const [busy, setBusy] = useState(false);

  const effectLabels: Record<GatewayPolicyEffect, string> = {
    allow: ar ? "سماح (Allow)" : "Allow",
    require_approval: ar ? "تتطلب موافقة بشرية (Require Approval)" : "Require human approval",
    deny: ar ? "حظر فوري (Deny)" : "Deny immediately",
  };

  const selectedUpstreamLabel =
    upstreamId === "*"
      ? ar
        ? "جميع الخوادم المتصلة (*)"
        : "All bound upstreams (*)"
      : upstreams.find((u) => u.id === upstreamId)?.name ?? upstreamId;

  async function submit() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/mcp/gateway/gateways/${gatewayId}/policies`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          client_target: clientTarget,
          upstream_id: upstreamId === "*" ? null : upstreamId,
          tool_pattern: toolPattern.trim() || "*",
          effect,
          priority: Number(priority) || 50,
          read_only_only: readOnlyOnly,
          max_args_bytes: maxArgsBytes.trim() ? Number(maxArgsBytes) : null,
        }),
      });
      const data = (await res.json()) as { id?: string; message?: string; error?: string };
      if (!res.ok || !data.id) {
        throw new Error(data.message || data.error || "Failed to create policy rule");
      }
      toast.success(ar ? "تمت إضافة قاعدة السياسة" : "Policy rule created");
      setName("");
      setClientTarget("*");
      setToolPattern("*");
      setMaxArgsBytes("");
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create policy rule");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-lg" dir={ar ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>{ar ? "إضافة قاعدة سياسة وصول" : "Add Gateway Access Policy"}</DialogTitle>
          <DialogDescription>
            {ar
              ? "يتم تقييم القواعد تصاعدياً حسب الأولوية مع دعم استهداف عميل أو مفتاح أو تطبيق OAuth محدد."
              : "Rules evaluate in ascending priority order with support for targeting specific API keys, OAuth clients, or all callers."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3.5">
          <div className="grid gap-1.5">
            <Label htmlFor="pol-name">{ar ? "اسم القاعدة" : "Policy name"}</Label>
            <Input
              id="pol-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={ar ? "مثل: منع حذف الموارد عبر GitHub" : "e.g. Require approval for deletes"}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label>{ar ? "العميل المستهدف" : "Target Client / Key"}</Label>
              <Select value={clientTarget} onValueChange={(v) => v && setClientTarget(v)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="*">
                    {ar ? "جميع العملاء والمفاتيح (*)" : "All clients & callers (*)"}
                  </SelectItem>
                  {keys.map((k) => (
                    <SelectItem key={k.id} value={`key:${k.id}`}>
                      {ar ? "مفتاح:" : "Key:"} {k.name} ({k.key_prefix}…)
                    </SelectItem>
                  ))}
                  {oauthClients.map((c) => (
                    <SelectItem key={c.client_id} value={`oauth:${c.client_id}`}>
                      OAuth: {c.client_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label>{ar ? "الخادم المستهدف" : "Target upstream"}</Label>
              <Select
                value={upstreamId}
                onValueChange={(v) => {
                  if (v) setUpstreamId(v);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{selectedUpstreamLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="*">
                    {ar ? "جميع الخوادم المتصلة (*)" : "All bound upstreams (*)"}
                  </SelectItem>
                  {upstreams.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name} ({u.slug})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="pol-pattern">{ar ? "نمط اسم الأداة (Glob)" : "Tool pattern (glob)"}</Label>
              <Input
                id="pol-pattern"
                dir="ltr"
                value={toolPattern}
                onChange={(e) => setToolPattern(e.target.value)}
                placeholder="*delete* or run_command"
                className="font-mono text-xs"
              />
            </div>

            <div className="grid gap-1.5">
              <Label>{ar ? "الإجراء" : "Effect"}</Label>
              <Select
                value={effect}
                onValueChange={(v) => {
                  if (v) setEffect(v as GatewayPolicyEffect);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{effectLabels[effect]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="allow">{effectLabels.allow}</SelectItem>
                  <SelectItem value="require_approval">{effectLabels.require_approval}</SelectItem>
                  <SelectItem value="deny">{effectLabels.deny}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="pol-prio">{ar ? "الأولوية (1-10000)" : "Priority (1 = highest)"}</Label>
              <Input
                id="pol-prio"
                dir="ltr"
                type="number"
                min={1}
                max={10000}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="pol-bytes">{ar ? "الحد الأقصى للمدخلات (بايت)" : "Max args size (bytes)"}</Label>
              <Input
                id="pol-bytes"
                dir="ltr"
                type="number"
                min={128}
                placeholder="65536"
                value={maxArgsBytes}
                onChange={(e) => setMaxArgsBytes(e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border/80 bg-muted/30 px-3 py-2">
            <span className="text-xs font-medium">
              {ar ? "ينطبق فقط على الأدوات المخصصة للقراءة" : "Applies to read-only tools only"}
            </span>
            <Switch checked={readOnlyOnly} onCheckedChange={setReadOnlyOnly} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !name.trim()}>
            {busy ? (ar ? "جارٍ الحفظ…" : "Saving…") : ar ? "إضافة القاعدة" : "Create Policy"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Edit Policy Form & Dialog
// ============================================================================

function EditPolicyForm({
  policy,
  onOpenChange,
  ar,
  upstreams,
  keys = [],
  oauthClients = [],
  onSaved,
}: {
  policy: McpGatewayPolicyDto;
  onOpenChange: (open: boolean) => void;
  ar: boolean;
  upstreams: McpGatewayUpstreamDto[];
  keys?: McpGatewayKeyDto[];
  oauthClients?: OAuthClientOptionDto[];
  onSaved: () => void;
}) {
  const [name, setName] = useState(policy.name);
  const [clientTarget, setClientTarget] = useState(policy.client_target || "*");
  const [upstreamId, setUpstreamId] = useState(policy.upstream_id || "*");
  const [toolPattern, setToolPattern] = useState(policy.tool_pattern);
  const [effect, setEffect] = useState<GatewayPolicyEffect>(policy.effect);
  const [priority, setPriority] = useState(String(policy.priority));
  const [readOnlyOnly, setReadOnlyOnly] = useState(policy.read_only_only);
  const [maxArgsBytes, setMaxArgsBytes] = useState(policy.max_args_bytes ? String(policy.max_args_bytes) : "");
  const [enabled, setEnabled] = useState(policy.enabled);
  const [busy, setBusy] = useState(false);

  const effectLabels: Record<GatewayPolicyEffect, string> = {
    allow: ar ? "سماح (Allow)" : "Allow",
    require_approval: ar ? "تتطلب موافقة بشرية (Require Approval)" : "Require human approval",
    deny: ar ? "حظر فوري (Deny)" : "Deny immediately",
  };

  async function submit() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/mcp/gateway/policies/${policy.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          client_target: clientTarget,
          upstream_id: upstreamId === "*" ? null : upstreamId,
          tool_pattern: toolPattern.trim() || "*",
          effect,
          priority: Number(priority) || 50,
          read_only_only: readOnlyOnly,
          max_args_bytes: maxArgsBytes.trim() ? Number(maxArgsBytes) : null,
          enabled,
        }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(data.message || "Failed to update policy");
      }

      toast.success(ar ? "تم تحديث السياسة بنجاح" : "Policy updated successfully");
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update policy");
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-lg" dir={ar ? "rtl" : "ltr"}>
      <DialogHeader>
        <DialogTitle>{ar ? "تعديل قاعدة السياسة" : "Edit Gateway Policy"}</DialogTitle>
        <DialogDescription>
          {policy.name} ({policy.tool_pattern})
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-3.5">
        <div className="grid gap-1.5">
          <Label htmlFor="edit-pol-name">{ar ? "اسم القاعدة" : "Policy name"}</Label>
          <Input
            id="edit-pol-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label>{ar ? "العميل المستهدف" : "Target Client / Key"}</Label>
            <Select value={clientTarget} onValueChange={(v) => v && setClientTarget(v)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="*">
                  {ar ? "جميع العملاء والمفاتيح (*)" : "All clients & callers (*)"}
                </SelectItem>
                {keys.map((k) => (
                  <SelectItem key={k.id} value={`key:${k.id}`}>
                    {ar ? "مفتاح:" : "Key:"} {k.name} ({k.key_prefix}…)
                  </SelectItem>
                ))}
                {oauthClients.map((c) => (
                  <SelectItem key={c.client_id} value={`oauth:${c.client_id}`}>
                    OAuth: {c.client_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label>{ar ? "الخادم المستهدف" : "Target upstream"}</Label>
            <Select
              value={upstreamId}
              onValueChange={(v) => {
                if (v) setUpstreamId(v);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="*">
                  {ar ? "جميع الخوادم المتصلة (*)" : "All bound upstreams (*)"}
                </SelectItem>
                {upstreams.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name} ({u.slug})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="edit-pol-pattern">{ar ? "نمط الأداة" : "Tool pattern"}</Label>
            <Input
              id="edit-pol-pattern"
              dir="ltr"
              value={toolPattern}
              onChange={(e) => setToolPattern(e.target.value)}
              className="font-mono text-xs"
            />
          </div>

          <div className="grid gap-1.5">
            <Label>{ar ? "الإجراء" : "Effect"}</Label>
            <Select
              value={effect}
              onValueChange={(v) => {
                if (v) setEffect(v as GatewayPolicyEffect);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue>{effectLabels[effect]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="allow">{effectLabels.allow}</SelectItem>
                <SelectItem value="require_approval">{effectLabels.require_approval}</SelectItem>
                <SelectItem value="deny">{effectLabels.deny}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="edit-pol-prio">{ar ? "الأولوية" : "Priority"}</Label>
            <Input
              id="edit-pol-prio"
              dir="ltr"
              type="number"
              min={1}
              max={10000}
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="edit-pol-bytes">{ar ? "الحد الأقصى للمدخلات (بايت)" : "Max args size"}</Label>
            <Input
              id="edit-pol-bytes"
              dir="ltr"
              type="number"
              value={maxArgsBytes}
              onChange={(e) => setMaxArgsBytes(e.target.value)}
            />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border/80 bg-muted/30 px-3 py-2">
          <span className="text-xs font-medium">
            {ar ? "أدوات القراءة فقط" : "Read-only tools only"}
          </span>
          <Switch checked={readOnlyOnly} onCheckedChange={setReadOnlyOnly} />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border/80 bg-muted/30 px-3 py-2">
          <span className="text-xs font-medium">{ar ? "تمكين القاعدة" : "Policy rule enabled"}</span>
          <Switch checked={enabled} onCheckedChange={setEnabled} />
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
          {ar ? "إلغاء" : "Cancel"}
        </Button>
        <Button onClick={() => void submit()} disabled={busy || !name.trim()}>
          {busy ? (ar ? "جارٍ الحفظ…" : "Saving…") : ar ? "حفظ التغييرات" : "Save Changes"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function EditPolicyDialog({
  policy,
  onOpenChange,
  ar,
  upstreams,
  keys = [],
  oauthClients = [],
  onSaved,
}: {
  policy: McpGatewayPolicyDto | null;
  onOpenChange: (open: boolean) => void;
  ar: boolean;
  upstreams: McpGatewayUpstreamDto[];
  keys?: McpGatewayKeyDto[];
  oauthClients?: OAuthClientOptionDto[];
  onSaved: () => void;
}) {
  if (!policy) return null;
  return (
    <Dialog open={Boolean(policy)} onOpenChange={onOpenChange}>
      <EditPolicyForm
        key={policy.id}
        policy={policy}
        onOpenChange={onOpenChange}
        ar={ar}
        upstreams={upstreams}
        keys={keys}
        oauthClients={oauthClients}
        onSaved={onSaved}
      />
    </Dialog>
  );
}

// ============================================================================
// Create Gateway Key Dialog
// ============================================================================

export function CreateGatewayKeyDialog({
  open,
  onOpenChange,
  ar,
  gatewayId,
  onIssued,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ar: boolean;
  gatewayId: string;
  onIssued: (rawKey: string) => void;
}) {
  const [name, setName] = useState("Cursor Agent");
  const [scopes, setScopes] = useState<GatewayScope[]>(["read", "write"]);
  const [rateLimit, setRateLimit] = useState("");
  const [expiresDays, setExpiresDays] = useState("90");
  const [busy, setBusy] = useState(false);

  function toggleScope(scope: GatewayScope, checked: boolean) {
    setScopes((curr) => {
      if (checked) return Array.from(new Set([...curr, scope]));
      const next = curr.filter((s) => s !== scope);
      return next.length > 0 ? next : ["read"];
    });
  }

  async function submit() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/mcp/gateway/gateways/${gatewayId}/keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          scopes,
          rate_limit_per_min: rateLimit.trim() ? Number(rateLimit) : undefined,
          expires_in_days: expiresDays.trim() ? Number(expiresDays) : undefined,
        }),
      });
      const data = (await res.json()) as { key?: string; message?: string; error?: string };
      if (!res.ok || !data.key) {
        throw new Error(data.message || data.error || "Failed to issue gateway key");
      }
      toast.success(ar ? "تم إصدار مفتاح البوابة" : "Gateway API key issued");
      onOpenChange(false);
      onIssued(data.key);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to issue gateway key");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-md" dir={ar ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>{ar ? "إصدار مفتاح بوابة MCP" : "Issue Gateway API Key"}</DialogTitle>
          <DialogDescription>
            {ar
              ? "مفتاح بصيغة mgw_ يعمل عبر نقطة النهاية الموحدة ويخضع لنطاق الصلاحيات وحدود المعدل."
              : "Issues a scoped mgw_ bearer key for AI agents connecting to this gateway endpoint."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3.5">
          <div className="grid gap-1.5">
            <Label htmlFor="gk-name">{ar ? "اسم الوكيل / العميل" : "Client / agent label"}</Label>
            <Input
              id="gk-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Cursor IDE"
            />
          </div>

          <div className="grid gap-2 rounded-lg border border-border/80 bg-muted/20 p-3">
            <span className="text-xs font-medium">{ar ? "نطاق الصلاحيات (Scopes)" : "Allowed Scopes"}</span>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={scopes.includes("read")}
                onCheckedChange={(c) => toggleScope("read", Boolean(c))}
              />
              <span>
                <strong className="font-mono">read</strong> —{" "}
                {ar ? "قراءة الموارد والاكتشاف" : "List tools & read-only operations"}
              </span>
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={scopes.includes("write")}
                onCheckedChange={(c) => toggleScope("write", Boolean(c))}
              />
              <span>
                <strong className="font-mono">write</strong> —{" "}
                {ar ? "تعديل الملفات والحالة" : "Create or mutate state/files"}
              </span>
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={scopes.includes("exec")}
                onCheckedChange={(c) => toggleScope("exec", Boolean(c))}
              />
              <span>
                <strong className="font-mono">exec</strong> —{" "}
                {ar ? "تشغيل أوامر عبر الخوادم" : "Execute host commands & stdio MCP tools"}
              </span>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="gk-rate">{ar ? "حد المعدل (اختياري)" : "Key rate limit / min"}</Label>
              <Input
                id="gk-rate"
                dir="ltr"
                type="number"
                min={1}
                placeholder={ar ? "افتراضي البوابة" : "Gateway default"}
                value={rateLimit}
                onChange={(e) => setRateLimit(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="gk-exp">{ar ? "الصلاحية (أيام)" : "Expires in (days)"}</Label>
              <Input
                id="gk-exp"
                dir="ltr"
                type="number"
                min={1}
                max={3650}
                value={expiresDays}
                onChange={(e) => setExpiresDays(e.target.value)}
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !name.trim()}>
            {busy ? (ar ? "جارٍ الإصدار…" : "Issuing…") : ar ? "إصدار المفتاح" : "Issue Key"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Trace Detail Dialog (Trace Inspector)
// ============================================================================

export function TraceDetailDialog({
  trace,
  onOpenChange,
  ar,
}: {
  trace: McpGatewayAuditLogDto | null;
  onOpenChange: (open: boolean) => void;
  ar: boolean;
}) {
  if (!trace) return null;

  const verdictBadge = (verdict: string) => {
    switch (verdict) {
      case "allowed":
        return <Badge className="bg-[#10a37f]/15 text-[#10a37f] font-mono text-[10px]">{verdict}</Badge>;
      case "blocked_firewall":
        return <Badge variant="destructive" className="font-mono text-[10px]">{verdict}</Badge>;
      case "blocked_policy":
        return <Badge variant="destructive" className="font-mono text-[10px]">{verdict}</Badge>;
      case "rate_limited":
        return <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-400 font-mono text-[10px]">{verdict}</Badge>;
      case "pending_approval":
        return <Badge className="bg-muted text-foreground font-mono text-[10px]">{verdict}</Badge>;
      default:
        return <Badge variant="secondary" className="font-mono text-[10px]">{verdict}</Badge>;
    }
  };

  return (
    <Dialog open={Boolean(trace)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-2xl" dir={ar ? "rtl" : "ltr"}>
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Terminal className="h-5 w-5 text-muted-foreground" />
            <DialogTitle className="font-mono text-base">
              {trace.trace_id}
            </DialogTitle>
          </div>
          <DialogDescription>
            {ar ? "تفاصيل تتبع استدعاء الأداة وحكم جدار الحماية وسياسات الوصول." : "Detailed audit trace, firewall flags, policy decision, and tool call payload."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3.5">
          {/* Metadata Cards */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-border/80 bg-muted/20 p-2.5">
              <span className="text-[10px] text-muted-foreground uppercase">{ar ? "الحكم (Verdict)" : "Verdict"}</span>
              <div className="mt-1">{verdictBadge(String(trace.verdict || trace.policy_decision))}</div>
            </div>
            <div className="rounded-lg border border-border/80 bg-muted/20 p-2.5">
              <span className="text-[10px] text-muted-foreground uppercase">{ar ? "زمن الاستجابة" : "Latency"}</span>
              <p className="mt-1 font-mono text-sm font-semibold">{trace.latency_ms} ms</p>
            </div>
            <div className="rounded-lg border border-border/80 bg-muted/20 p-2.5">
              <span className="text-[10px] text-muted-foreground uppercase">{ar ? "العميل / المفتاح" : "Actor"}</span>
              <p className="mt-1 truncate font-mono text-xs">{trace.actor_label}</p>
            </div>
            <div className="rounded-lg border border-border/80 bg-muted/20 p-2.5">
              <span className="text-[10px] text-muted-foreground uppercase">{ar ? "الوقت" : "Timestamp"}</span>
              <p className="mt-1 truncate text-xs">{new Date(trace.created_at).toLocaleTimeString()}</p>
            </div>
          </div>

          {/* Tool & Upstream routing info */}
          <div className="rounded-lg border border-border/80 bg-muted/10 p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">{ar ? "الأداة المستدعاة:" : "Namespaced Tool:"}</span>
              <code className="font-mono font-semibold text-foreground">{trace.namespaced_tool}</code>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">{ar ? "الخادم الموجه إليه:" : "Target Upstream:"}</span>
              <span className="font-medium">{trace.upstream_name || "—"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">{ar ? "الأداة الأصلية:" : "Upstream Tool:"}</span>
              <code className="font-mono text-muted-foreground">{trace.upstream_tool || "—"}</code>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">{ar ? "السياسة المطابقة:" : "Matched Policy:"}</span>
              <span>{trace.matched_policy_name || "Default Gateway Policy"}</span>
            </div>
          </div>

          {/* Firewall Flags if any */}
          {trace.firewall_flags && trace.firewall_flags.length > 0 && (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-destructive">
                <ShieldAlert className="h-4 w-4" />
                <span>{ar ? "تنبيهات جدار الحماية (Firewall Flags):" : "Firewall Detections:"}</span>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {trace.firewall_flags.map((flag, i) => (
                  <Badge key={i} variant="destructive" className="font-mono text-[10px]">
                    {flag}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Arguments Summary */}
          <div className="grid gap-1.5">
            <Label className="text-xs">{ar ? "ملخص المعاملات (Arguments Summary)" : "Tool Arguments (Sanitized)"}</Label>
            <pre
              dir="ltr"
              className="max-h-52 overflow-auto rounded-lg border border-border/80 bg-muted/30 p-2.5 font-mono text-[11px] leading-relaxed"
            >
              {JSON.stringify(trace.args_summary, null, 2)}
            </pre>
          </div>

          {/* Error Message if any */}
          {trace.error_message && (
            <div className="grid gap-1.5">
              <Label className="text-xs text-destructive">{ar ? "رسالة الخطأ" : "Error Message"}</Label>
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive font-mono">
                {trace.error_message}
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>
            {ar ? "إغلاق" : "Close"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
