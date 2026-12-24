"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Eye,
  Flame,
  KeyRound,
  Lock,
  Network,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import {
  CreateGatewayDialog,
  CreateGatewayKeyDialog,
  CreatePolicyDialog,
  CreateUpstreamDialog,
  EditPolicyDialog,
  EditUpstreamDialog,
  TraceDetailDialog,
} from "@/components/mcp-gateway/gateway-dialogs";
import { ToolTesterPanel } from "@/components/mcp-gateway/tool-tester-panel";
import { WorkspaceStatCard } from "@/components/workspace-components";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import {
  buildGatewayAuditCsv,
  buildGatewayClientConfig,
  buildGatewayEndpointUrl,
  filterAggregatedResources,
  filterAggregatedTools,
  type GatewayClientTarget,
  type GatewayDefaultPolicy,
  type GatewayFirewallConfigDto,
  type GatewayScope,
  type McpGatewayAuditLogDto,
  type McpGatewayOverviewDto,
  type McpGatewayPolicyDto,
  type McpGatewayUpstreamDto,
} from "@/lib/mcp-gateway-types";
import { useLocale } from "@/lib/preferences";
import { useHydrated } from "@/lib/theme-hydration";

function CircuitBreakerPulseIndicator({
  state,
  failures = 0,
  threshold = 5,
  ar,
  compact = false,
}: {
  state: "open" | "closed" | string;
  failures?: number;
  threshold?: number;
  ar: boolean;
  compact?: boolean;
}) {
  const isTripped = state === "open";
  const isDegraded = !isTripped && failures > 0;

  if (isTripped) {
    return (
      <div
        className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive"
        title={
          ar
            ? `قاطع الدائرة مفصول: ${failures} من أصل ${threshold} إخفاقات متتالية`
            : `Circuit breaker tripped: ${failures}/${threshold} consecutive failures`
        }
      >
        <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-destructive" />
        <span>{ar ? "القاطع مفتوح" : "Tripped"}</span>
        {!compact && (
          <span className="font-mono text-[11px] opacity-85" dir="ltr">
            ({failures}/{threshold})
          </span>
        )}
      </div>
    );
  }

  if (isDegraded) {
    return (
      <div
        className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400"
        title={
          ar
            ? `تحذير: ${failures} إخفاقات من أصل ${threshold}`
            : `Warning: ${failures}/${threshold} failures before tripping`
        }
      >
        <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500" />
        <span>{ar ? "قاطع متدهور" : "Degraded"}</span>
        {!compact && (
          <span className="font-mono text-[11px]" dir="ltr">
            ({failures}/{threshold})
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#10a37f]"
      title={
        ar
          ? `قاطع الدائرة سليم (العتبة: ${threshold} إخفاقات)`
          : `Circuit breaker healthy (threshold: ${threshold} failures)`
      }
    >
      <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#10a37f]" />
      <span>{ar ? "سليم" : "Healthy"}</span>
    </div>
  );
}

function PayloadFirewallCard({
  gatewayId,
  initialConfig,
  ar,
  onSaved,
}: {
  gatewayId: string;
  initialConfig: GatewayFirewallConfigDto;
  ar: boolean;
  onSaved: () => void;
}) {
  const [enabled, setEnabled] = useState(initialConfig.enabled);
  const [blockCreds, setBlockCreds] = useState(initialConfig.block_credential_patterns);
  const [blockSsrf, setBlockSsrf] = useState(initialConfig.block_private_network_args);
  const [redactResponses, setRedactResponses] = useState(initialConfig.redact_secrets_in_responses);
  const [redactAudit, setRedactAudit] = useState(initialConfig.redact_secrets_in_audit);
  const [keywords, setKeywords] = useState<string[]>(initialConfig.blocked_keywords ?? []);
  const [newKeyword, setNewKeyword] = useState("");
  const [saving, setSaving] = useState(false);

  function addKeyword() {
    const clean = newKeyword.trim();
    if (!clean) return;
    if (!keywords.includes(clean)) {
      setKeywords((prev) => [...prev, clean].slice(0, 50));
    }
    setNewKeyword("");
  }

  async function saveFirewall() {
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/mcp/gateway/gateways/${gatewayId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firewall_config: {
            enabled,
            block_credential_patterns: blockCreds,
            block_private_network_args: blockSsrf,
            redact_secrets_in_responses: redactResponses,
            redact_secrets_in_audit: redactAudit,
            blocked_keywords: keywords,
          },
        }),
      });
      if (!res.ok) throw new Error("Failed to save Payload Firewall configuration");
      toast.success(ar ? "تم حفظ إعدادات جدار حماية الحمولة" : "Payload Firewall guardrails saved");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save firewall");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="rounded-2xl border-border bg-card shadow-none">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <Flame className="size-4 text-muted-foreground" />
            {ar ? "جدار حماية الحمولة (Payload Firewall)" : "Payload Firewall & Leak Guardrails"}
          </CardTitle>
          <CardDescription className="text-xs">
            {ar
              ? "حظر تسريب الرموز السرية وعناوين الشبكات الداخلية (SSRF) في المعاملات الصادرة، وتنقيح الأسرار من الاستجابات."
              : "Blocks outbound credential leaks and private/SSRF targets in arguments while redacting sensitive tokens from upstream responses."}
          </CardDescription>
        </div>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-medium">
            <Switch checked={enabled} onCheckedChange={setEnabled} />
            <span>{enabled ? (ar ? "مفعّل" : "Active") : ar ? "معطّل" : "Off"}</span>
          </label>
          <Button size="sm" onClick={() => void saveFirewall()} disabled={saving}>
            {saving ? (ar ? "جارٍ الحفظ…" : "Saving…") : ar ? "حفظ الجدار" : "Save Firewall"}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="grid gap-4">
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex items-center justify-between gap-2 rounded-lg border bg-background/70 px-3 py-2 text-xs">
            <span>{ar ? "حظر تسرب الأسرار (الصادر)" : "Block outbound secrets"}</span>
            <Switch checked={blockCreds} onCheckedChange={setBlockCreds} disabled={!enabled} />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-lg border bg-background/70 px-3 py-2 text-xs">
            <span>{ar ? "حظر SSRF / شبكات خاصة" : "Block SSRF IP/URL args"}</span>
            <Switch checked={blockSsrf} onCheckedChange={setBlockSsrf} disabled={!enabled} />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-lg border bg-background/70 px-3 py-2 text-xs">
            <span>{ar ? "تنقيح الأسرار في الردود" : "Redact secret responses"}</span>
            <Switch
              checked={redactResponses}
              onCheckedChange={setRedactResponses}
              disabled={!enabled}
            />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-lg border bg-background/70 px-3 py-2 text-xs">
            <span>{ar ? "تنقيح سجلات التدقيق" : "Redact audit payloads"}</span>
            <Switch checked={redactAudit} onCheckedChange={setRedactAudit} disabled={!enabled} />
          </label>
        </div>

        <div className="space-y-2">
          <Label htmlFor="fw-kw-input" className="text-xs text-muted-foreground">
            {ar
              ? "كلمات محظورة مخصصة (Custom Blocked Keywords)"
              : "Custom blocked keywords in outbound arguments"}
          </Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="fw-kw-input"
              dir="ltr"
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addKeyword();
                }
              }}
              placeholder="e.g. prod_master_secret"
              className="max-w-xs font-mono text-xs"
              disabled={!enabled}
            />
            <Button type="button" size="sm" variant="outline" onClick={addKeyword} disabled={!enabled}>
              <Plus className="size-3.5" />
              {ar ? "إضافة كلمة" : "Add keyword"}
            </Button>
          </div>
          {keywords.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {keywords.map((kw) => (
                <Badge key={kw} variant="secondary" className="gap-1 font-mono text-[11px]">
                  {kw}
                  <button
                    type="button"
                    onClick={() => setKeywords((prev) => prev.filter((k) => k !== kw))}
                    className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                    aria-label={ar ? `إزالة ${kw}` : `Remove ${kw}`}
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function GatewayConsole() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const hydrated = useHydrated();

  const [overview, setOverview] = useState<McpGatewayOverviewDto | null>(null);
  const [selectedGatewayId, setSelectedGatewayId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("upstreams");

  const [gatewayModalOpen, setGatewayModalOpen] = useState(false);
  const [upstreamModalOpen, setUpstreamModalOpen] = useState(false);
  const [editingUpstream, setEditingUpstream] = useState<McpGatewayUpstreamDto | null>(null);
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<McpGatewayPolicyDto | null>(null);
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [selectedTrace, setSelectedTrace] = useState<McpGatewayAuditLogDto | null>(null);

  const [clientTarget, setClientTarget] = useState<GatewayClientTarget>("cursor");
  const [endpointUpstreamSlug, setEndpointUpstreamSlug] = useState<string>("__unified__");
  const [issuedRawKey, setIssuedRawKey] = useState("");
  const [copiedId, setCopiedId] = useState("");

  const [catalogView, setCatalogView] = useState<"tools" | "resources">("tools");
  const [toolSearch, setToolSearch] = useState("");
  const [toolUpstreamFilter, setToolUpstreamFilter] = useState("all");
  const [toolModeFilter, setToolModeFilter] = useState<"all" | "read_only" | "mutating">("all");

  const [auditStatusFilter, setAuditStatusFilter] = useState("all");
  const [auditVerdictFilter, setAuditVerdictFilter] = useState("all");
  const [auditSearch, setAuditSearch] = useState("");

  const [simMethod, setSimMethod] = useState<
    "tools/call" | "tools/list" | "resources/list" | "resources/read"
  >("tools/call");
  const [simEndpointMode, setSimEndpointMode] = useState<string>("__unified__");
  const [simClientTarget, setSimClientTarget] = useState<string>("*");
  const [simTool, setSimTool] = useState("momken__list_devices");
  const [simResourceUri, setSimResourceUri] = useState("gw://momken/momken%3A%2F%2Ffleet%2Fdevices");
  const [simArgsJson, setSimArgsJson] = useState("{}");
  const [simScopes, setSimScopes] = useState<GatewayScope[]>(["read", "write", "exec"]);
  const [simRunning, setSimRunning] = useState(false);
  const [simResult, setSimResult] = useState<string>("");

  const [confirmDeleteUpstream, setConfirmDeleteUpstream] = useState<string | null>(null);
  const [confirmDeletePolicy, setConfirmDeletePolicy] = useState<string | null>(null);
  const [confirmRevokeKey, setConfirmRevokeKey] = useState<string | null>(null);
  const [confirmResetCircuitUpstream, setConfirmResetCircuitUpstream] =
    useState<McpGatewayUpstreamDto | null>(null);
  const [resettingCircuit, setResettingCircuit] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const loadOverview = useCallback(
    async (gwId?: string) => {
      setLoading(true);
      try {
        const targetId = gwId ?? selectedGatewayId;
        const query = targetId ? `?gateway_id=${encodeURIComponent(targetId)}` : "";
        const res = await fetch(`/api/v1/mcp/gateway/overview${query}`, { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load MCP Gateway control plane");
        const data = (await res.json()) as McpGatewayOverviewDto;
        setOverview(data);
        if (data.active_gateway?.id) {
          setSelectedGatewayId(data.active_gateway.id);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not load MCP Gateway");
      } finally {
        setLoading(false);
      }
    },
    [selectedGatewayId],
  );

  useEffect(() => {
    let active = true;
    fetch("/api/v1/mcp/gateway/overview", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load MCP Gateway control plane");
        return (await res.json()) as McpGatewayOverviewDto;
      })
      .then((data) => {
        if (!active) return;
        setOverview(data);
        if (data.active_gateway?.id) {
          setSelectedGatewayId(data.active_gateway.id);
        }
      })
      .catch((err) => {
        if (!active) return;
        toast.error(err instanceof Error ? err.message : "Could not load MCP Gateway");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const origin = hydrated ? window.location.origin : "";
  const activeGw = overview?.active_gateway ?? null;
  const effectiveVirtualSlug = endpointUpstreamSlug === "__unified__" ? null : endpointUpstreamSlug;
  const endpointUrl = buildGatewayEndpointUrl(origin, activeGw?.slug ?? "default", effectiveVirtualSlug);
  const oauthDiscoveryUrl = `${origin || ""}/.well-known/oauth-protected-resource${
    activeGw?.slug && activeGw.slug !== "default" ? `/mcp/g/${activeGw.slug}` : "/mcp"
  }`;

  const clientConfigSnippet = buildGatewayClientConfig(
    clientTarget,
    endpointUrl,
    effectiveVirtualSlug ? `${activeGw?.slug ?? "default"}-${effectiveVirtualSlug}` : activeGw?.slug ?? "default",
    issuedRawKey || "mgw_YOUR_GATEWAY_KEY",
  );

  const boundUpstreams = useMemo(
    () => (overview?.upstreams ?? []).filter((u) => u.bound && u.binding_enabled),
    [overview?.upstreams],
  );

  const filteredTools = useMemo(() => {
    return filterAggregatedTools(
      overview?.aggregated_tools ?? [],
      toolSearch,
      toolUpstreamFilter,
      toolModeFilter,
    );
  }, [overview?.aggregated_tools, toolSearch, toolUpstreamFilter, toolModeFilter]);

  const filteredResources = useMemo(() => {
    return filterAggregatedResources(
      overview?.aggregated_resources ?? [],
      toolSearch,
      toolUpstreamFilter,
    );
  }, [overview?.aggregated_resources, toolSearch, toolUpstreamFilter]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return (overview?.audit_logs ?? []).filter((log) => {
      if (auditStatusFilter !== "all" && log.status !== auditStatusFilter) return false;
      if (auditVerdictFilter !== "all" && log.verdict !== auditVerdictFilter) return false;
      if (!q) return true;
      return [
        log.trace_id,
        log.namespaced_tool,
        log.upstream_name,
        log.actor_label,
        log.matched_policy_name,
        log.verdict,
        log.error_message,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [overview?.audit_logs, auditStatusFilter, auditVerdictFilter, auditSearch]);

  const labToolsForSelection = useMemo(() => {
    const tools = overview?.aggregated_tools ?? [];
    if (simEndpointMode === "__unified__") {
      return tools.map((t) => ({ value: t.namespaced_name, label: t.namespaced_name }));
    }
    return tools
      .filter((t) => t.upstream_slug === simEndpointMode)
      .map((t) => ({ value: t.upstream_tool, label: `${t.upstream_tool} (unprefixed)` }));
  }, [overview?.aggregated_tools, simEndpointMode]);

  const labResourcesForSelection = useMemo(() => {
    const resources = overview?.aggregated_resources ?? [];
    if (simEndpointMode === "__unified__") {
      return resources.map((r) => ({ value: r.namespaced_uri, label: r.namespaced_uri }));
    }
    return resources
      .filter((r) => r.upstream_slug === simEndpointMode)
      .map((r) => ({ value: r.raw_uri, label: `${r.raw_uri} (unprefixed)` }));
  }, [overview?.aggregated_resources, simEndpointMode]);

  async function copyText(text: string, labelId: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(labelId);
      setTimeout(() => setCopiedId((prev) => (prev === labelId ? "" : prev)), 1800);
      toast.success(ar ? "تم النسخ" : "Copied");
    } catch {
      toast.error(ar ? "تعذّر النسخ" : "Copy failed");
    }
  }

  async function toggleBinding(upstreamId: string, currentlyBound: boolean, currentlyEnabled: boolean) {
    if (!activeGw) return;
    try {
      const res = await fetch(
        `/api/v1/mcp/gateway/gateways/${activeGw.id}/bindings/${upstreamId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            enabled: currentlyBound ? !currentlyEnabled : true,
          }),
        },
      );
      if (!res.ok) throw new Error("Failed to update upstream binding");
      toast.success(ar ? "تم تحديث ربط الخادم" : "Upstream binding updated");
      await loadOverview(activeGw.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update binding");
    }
  }

  async function syncUpstream(upstreamId: string) {
    setSyncingId(upstreamId);
    try {
      const res = await fetch(`/api/v1/mcp/gateway/upstreams/${upstreamId}/sync`, {
        method: "POST",
      });
      const data = (await res.json()) as { tool_count?: number; resource_count?: number; message?: string };
      if (!res.ok) throw new Error(data.message || "Tool discovery failed");
      toast.success(
        ar
          ? `تمت مزامنة ${data.tool_count ?? 0} أداة و ${data.resource_count ?? 0} مورد`
          : `Synced ${data.tool_count ?? 0} tools & ${data.resource_count ?? 0} resources`,
      );
      await loadOverview(activeGw?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sync failed");
      await loadOverview(activeGw?.id);
    } finally {
      setSyncingId(null);
    }
  }

  async function resetCircuit(upstreamId: string) {
    setResettingCircuit(true);
    try {
      const res = await fetch(`/api/v1/mcp/gateway/upstreams/${upstreamId}/reset-circuit`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed to reset circuit breaker");
      toast.success(ar ? "تمت إعادة ضبط قاطع الدائرة" : "Circuit breaker reset to closed");
      setConfirmResetCircuitUpstream(null);
      await loadOverview(activeGw?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Circuit reset failed");
    } finally {
      setResettingCircuit(false);
    }
  }

  async function updateGatewayDefaultPolicy(nextPolicy: GatewayDefaultPolicy) {
    if (!activeGw) return;
    try {
      const res = await fetch(`/api/v1/mcp/gateway/gateways/${activeGw.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ default_policy: nextPolicy }),
      });
      if (!res.ok) throw new Error("Failed to update default policy");
      toast.success(ar ? "تم تحديث السياسة الافتراضية" : "Default policy updated");
      await loadOverview(activeGw.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function togglePolicyEnabled(policyId: string, enabled: boolean) {
    try {
      const res = await fetch(`/api/v1/mcp/gateway/policies/${policyId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) throw new Error("Failed to toggle policy");
      await loadOverview(activeGw?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Toggle failed");
    }
  }

  async function decideApproval(approvalId: string, decision: "approved" | "rejected") {
    try {
      const res = await fetch(`/api/v1/mcp/gateway/approvals/${approvalId}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!res.ok) throw new Error("Could not decide approval");
      toast.success(
        decision === "approved"
          ? ar
            ? "تمت الموافقة على الطلب"
            : "Request approved"
          : ar
            ? "تم رفض الطلب"
            : "Request rejected",
      );
      await loadOverview(activeGw?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Decision failed");
    }
  }

  async function executeDeletion() {
    try {
      if (confirmDeleteUpstream) {
        const res = await fetch(`/api/v1/mcp/gateway/upstreams/${confirmDeleteUpstream}`, {
          method: "DELETE",
        });
        const data = (await res.json()) as { message?: string };
        if (!res.ok) throw new Error(data.message || "Delete failed");
        toast.success(ar ? "تم حذف الخادم" : "Upstream server removed");
        setConfirmDeleteUpstream(null);
      } else if (confirmDeletePolicy) {
        const res = await fetch(`/api/v1/mcp/gateway/policies/${confirmDeletePolicy}`, {
          method: "DELETE",
        });
        if (!res.ok) throw new Error("Failed to delete policy");
        toast.success(ar ? "تم حذف القاعدة" : "Policy rule deleted");
        setConfirmDeletePolicy(null);
      } else if (confirmRevokeKey) {
        const res = await fetch(`/api/v1/mcp/gateway/keys/${confirmRevokeKey}`, {
          method: "DELETE",
        });
        if (!res.ok) throw new Error("Failed to revoke key");
        toast.success(ar ? "تم إلغاء المفتاح فوراً" : "Gateway key revoked");
        setConfirmRevokeKey(null);
      }
      await loadOverview(activeGw?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Operation failed");
    }
  }

  async function runSimulation() {
    if (!activeGw) return;
    let parsedArgs: Record<string, unknown> = {};
    if (simMethod === "tools/call") {
      try {
        parsedArgs = JSON.parse(simArgsJson || "{}") as Record<string, unknown>;
      } catch {
        toast.error(ar ? "معاملات JSON غير صالحة" : "Arguments must be valid JSON");
        return;
      }
    }

    const rpcParams =
      simMethod === "tools/call"
        ? { name: simTool, arguments: parsedArgs }
        : simMethod === "resources/read"
          ? { uri: simResourceUri }
          : {};

    setSimRunning(true);
    try {
      const res = await fetch(`/api/v1/mcp/gateway/gateways/${activeGw.id}/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scopes: simScopes,
          client_target: simClientTarget,
          upstream_slug: simEndpointMode === "__unified__" ? undefined : simEndpointMode,
          rpc: {
            jsonrpc: "2.0",
            id: Date.now(),
            method: simMethod,
            params: rpcParams,
          },
        }),
      });
      const data = await res.json();
      setSimResult(JSON.stringify(data, null, 2));
      await loadOverview(activeGw.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Simulation failed");
    } finally {
      setSimRunning(false);
    }
  }

  function exportAuditCsv() {
    const csv = buildGatewayAuditCsv(filteredAuditLogs);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `momken-gateway-audit-${activeGw?.slug ?? "default"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const defaultPolicyLabels: Record<GatewayDefaultPolicy, string> = {
    allow: ar ? "سماح افتراضي (Allow)" : "Allow unless denied",
    require_approval: ar ? "يتطلب موافقة (Approval)" : "Require human approval",
    deny: ar ? "حظر افتراضي (Deny)" : "Deny by default",
  };

  const selectedEndpointScopeLabel =
    endpointUpstreamSlug === "__unified__"
      ? ar
        ? "نقطة البوابة الموحدة (جميع الخوادم)"
        : "Unified Gateway (All bound servers)"
      : `${ar ? "خادم افتراضي" : "Virtual Server"}: /s/${endpointUpstreamSlug}`;

  const resolveSimClientLabel = (target: string) => {
    if (!target || target === "*") return ar ? "محاكاة بدون تقييد (*)" : "Default caller (*)";
    if (target.startsWith("key:")) {
      const k = overview?.keys.find((x) => x.id === target.slice(4));
      return k ? `${ar ? "مفتاح" : "Key"}: ${k.name}` : target;
    }
    if (target.startsWith("oauth:")) {
      const c = overview?.oauth_clients.find((x) => x.client_id === target.slice(6));
      return c ? `OAuth2: ${c.client_name}` : target;
    }
    return target;
  };

  return (
    <div className="min-w-0 space-y-6" dir={ar ? "rtl" : "ltr"}>
      {/* Top Gateway Selector & Endpoint Control Hero */}
      <Card className="overflow-hidden rounded-2xl border-border bg-card shadow-none">
        <CardHeader className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-xl border border-border bg-muted text-foreground">
                <Network className="size-4" />
              </span>
              <CardTitle className="text-lg">
                {activeGw?.name ?? (ar ? "بوابة MCP الموحدة" : "Primary Infrastructure Gateway")}
              </CardTitle>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span
                  className={`inline-block size-2 rounded-full ${
                    activeGw?.enabled !== false ? "bg-[#10a37f]" : "bg-muted-foreground/40"
                  }`}
                />
                {activeGw?.enabled !== false
                  ? ar
                    ? "نقطة توجيه نشطة"
                    : "Active Gateway"
                  : ar
                    ? "معطلة"
                    : "Disabled"}
                {activeGw?.firewall_config?.enabled && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{ar ? "جدار الحماية نشط" : "Firewall On"}</span>
                  </>
                )}
              </span>
            </div>
            <CardDescription className="max-w-2xl">
              {ar && activeGw?.slug === "default"
                ? "نقطة اتصال موحدة توجّه استدعاءات وكلاء الذكاء الاصطناعي إلى أدوات وموارد Momken وخوادم MCP مع جدار حماية الحمولة والتدقيق المركزي."
                : activeGw?.description ||
                  (ar
                    ? "يرتبط كل وكيل ذكاء اصطناعي بهذا العنوان الموحد بدلاً من إعداد كل خادم MCP على حدة."
                    : "AI agents connect via mgw_ keys or OAuth2 PKCE tokens through one policy-enforced, firewall-inspected gateway.")}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            {(overview?.gateways.length ?? 0) > 0 && (
              <Select
                value={selectedGatewayId || activeGw?.id || ""}
                onValueChange={(v) => {
                  if (v) {
                    setSelectedGatewayId(v);
                    setEndpointUpstreamSlug("__unified__");
                    void loadOverview(v);
                  }
                }}
              >
                <SelectTrigger className="w-full min-w-0 bg-background sm:w-auto sm:max-w-80">
                  <SelectValue>
                    {activeGw ? `${activeGw.name} (/${activeGw.slug})` : ar ? "اختر البوابة" : "Select gateway"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {overview?.gateways.map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      {g.name} (/{g.slug})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <Button size="sm" variant="outline" onClick={() => setGatewayModalOpen(true)}>
              <Plus className="size-3.5" />
              {ar ? "بوابة جديدة" : "New Gateway"}
            </Button>
            <Button size="sm" onClick={() => setUpstreamModalOpen(true)}>
              <Plus className="size-3.5" />
              {ar ? "ربط خادم MCP" : "Connect Upstream"}
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              onClick={() => void loadOverview()}
              aria-label={ar ? "تحديث" : "Refresh"}
            >
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </CardHeader>

        <CardContent className="grid min-w-0 gap-4 lg:grid-cols-12">
          <div className="min-w-0 space-y-3 lg:col-span-6">
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <Label className="text-xs font-medium text-muted-foreground">
                  {ar ? "نطاق نقطة الاتصال" : "Endpoint routing mode"}
                </Label>
                <Select
                  value={endpointUpstreamSlug}
                  onValueChange={(v) => {
                    if (v) setEndpointUpstreamSlug(v);
                  }}
                >
                  <SelectTrigger className="w-full min-w-0 bg-background">
                    <SelectValue>{selectedEndpointScopeLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__unified__">
                      {ar ? "نقطة البوابة الموحدة (جميع الخوادم)" : "Unified Gateway (All bound servers)"}
                    </SelectItem>
                    {boundUpstreams.map((u) => {
                      const upSlug = u.tool_prefix || u.slug;
                      return (
                        <SelectItem key={u.id} value={upSlug}>
                          {ar ? `خادم افتراضي: ${u.name}` : `Virtual Server: ${u.name}`} (/s/{upSlug})
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1">
                <Label className="text-xs text-muted-foreground">
                  {ar ? "السياسة الافتراضية" : "Default gateway policy"}
                </Label>
                <Select
                  value={activeGw?.default_policy ?? "allow"}
                  onValueChange={(v) => {
                    if (v) void updateGatewayDefaultPolicy(v as GatewayDefaultPolicy);
                  }}
                >
                  <SelectTrigger className="w-full min-w-0 bg-background">
                    <SelectValue>
                      {defaultPolicyLabels[activeGw?.default_policy ?? "allow"]}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="allow">{defaultPolicyLabels.allow}</SelectItem>
                    <SelectItem value="require_approval">{defaultPolicyLabels.require_approval}</SelectItem>
                    <SelectItem value="deny">{defaultPolicyLabels.deny}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-medium text-muted-foreground">
                {ar ? "رابط اتصال العميل (Streamable HTTP)" : "Gateway Endpoint URL (Streamable HTTP)"}
              </Label>
              <div className="flex min-w-0 gap-2">
                <Input readOnly dir="ltr" value={endpointUrl} className="min-w-0 flex-1 bg-background font-mono text-xs" />
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  onClick={() => void copyText(endpointUrl, "endpoint")}
                  aria-label={ar ? "نسخ عنوان البوابة" : "Copy gateway endpoint"}
                >
                  {copiedId === "endpoint" ? <Check className="size-4 text-[#10a37f]" /> : <Copy className="size-4" />}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Lock className="size-3 shrink-0" />
                  <span className="truncate">
                    {ar ? "يدعم مفاتيح mgw_ ورموز OAuth2 PKCE" : "Accepts mgw_ keys & OAuth2 PKCE tokens"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void copyText(oauthDiscoveryUrl, "oauthMeta")}
                  className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap font-mono underline decoration-dotted underline-offset-2 hover:text-foreground sm:min-h-0"
                >
                  {copiedId === "oauthMeta"
                    ? ar
                      ? "تم النسخ"
                      : "Copied OAuth URL"
                    : ar
                      ? "نسخ رابط OAuth2"
                      : "OAuth2 metadata"}
                </button>
              </div>

              <Button
                size="sm"
                variant="secondary"
                className="min-h-10 sm:min-h-8"
                onClick={() => setKeyModalOpen(true)}
                disabled={!activeGw}
              >
                <KeyRound className="size-3.5" />
                <span>{ar ? "إصدار مفتاح (mgw_)" : "Issue Key (mgw_)"}</span>
              </Button>
            </div>
          </div>

          <div className="min-w-0 space-y-2 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-medium text-muted-foreground">
                {ar ? "مقتطف ربط العملاء" : "One-endpoint Client Configuration"}
              </Label>
              <div className="flex flex-wrap gap-1">
                {(["cursor", "claude", "codex", "curl"] as const).map((t) => (
                  <Button
                    key={t}
                    type="button"
                    size="xs"
                    className="min-h-9 whitespace-nowrap px-2.5 sm:min-h-7"
                    variant={clientTarget === t ? "default" : "ghost"}
                    onClick={() => setClientTarget(t)}
                  >
                    {t === "cursor"
                      ? "Cursor / Claude Desktop"
                      : t === "claude"
                        ? "Claude Code"
                        : t === "codex"
                          ? "Codex CLI"
                          : "HTTP cURL"}
                  </Button>
                ))}
              </div>
            </div>
            <div className="relative min-w-0 overflow-hidden rounded-lg">
              <pre
                dir="ltr"
                className="max-h-56 w-full max-w-full overflow-auto rounded-lg border border-border bg-muted/60 p-3 pe-12 font-mono text-[11px] leading-relaxed text-foreground"
              >
                {clientConfigSnippet}
              </pre>
              <Button
                size="icon-xs"
                variant="outline"
                className="absolute top-2 right-2 size-9 bg-background sm:size-7"
                onClick={() => void copyText(clientConfigSnippet, "snippet")}
                aria-label={ar ? "نسخ الإعداد" : "Copy snippet"}
              >
                {copiedId === "snippet" ? <Check className="size-3.5 text-[#10a37f]" /> : <Copy className="size-3.5" />}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {issuedRawKey && (
        <Card className="rounded-2xl border-[#10a37f]/40 bg-card shadow-none">
          <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Lock className="size-4 text-[#10a37f]" />
                {ar
                  ? "مفتاح البوابة الجديد (يُعرض مرة واحدة فقط — انسخه الآن)"
                  : "New Gateway Key (shown once — copy it now)"}
              </p>
              <p className="break-all font-mono text-xs text-muted-foreground" dir="ltr">
                {issuedRawKey}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" onClick={() => void copyText(issuedRawKey, "issuedKey")}>
                <Copy className="size-3.5" />
                {ar ? "نسخ المفتاح" : "Copy key"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setIssuedRawKey("")}>
                {ar ? "إخفاء" : "Dismiss"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <WorkspaceStatCard
          label={ar ? "الخوادم والأدوات" : "Bound Upstreams"}
          value={`${overview?.stats.active_upstreams ?? 0}/${overview?.stats.total_upstreams ?? 0}`}
          detail={
            ar
              ? `${overview?.stats.exposed_tools ?? 0} أداة · ${overview?.stats.exposed_resources ?? 0} مورد`
              : `${overview?.stats.exposed_tools ?? 0} tools · ${overview?.stats.exposed_resources ?? 0} resources`
          }
          icon={Server}
          loading={loading}
        />
        <WorkspaceStatCard
          label={ar ? "السياسات وجدار الحماية" : "Policies & Firewall"}
          value={overview?.stats.active_policies ?? 0}
          detail={
            ar
              ? `${overview?.stats.firewall_blocks_24h ?? 0} حظر من الجدار (٢٤ س)`
              : `${overview?.stats.firewall_blocks_24h ?? 0} firewall blocks (24h)`
          }
          icon={ShieldCheck}
          loading={loading}
        />
        <WorkspaceStatCard
          label={ar ? "استدعاءات ٢٤ ساعة" : "24h Gateway Calls"}
          value={overview?.stats.calls_24h ?? 0}
          detail={
            ar
              ? `متوسط الاستجابة ${overview?.stats.avg_latency_ms ?? 0} مللي ثانية`
              : `Avg latency ${overview?.stats.avg_latency_ms ?? 0} ms`
          }
          icon={Activity}
          loading={loading}
        />
        <WorkspaceStatCard
          label={ar ? "الحظر والموافقات" : "Blocks & Approvals"}
          value={overview?.stats.blocked_24h ?? 0}
          detail={
            ar
              ? `${overview?.stats.pending_approvals ?? 0} موافقات بانتظار القرار`
              : `${overview?.stats.pending_approvals ?? 0} pending approvals`
          }
          icon={ShieldAlert}
          loading={loading}
        />
      </div>

      {/* Main Control Plane Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="flex h-auto w-full flex-nowrap justify-start gap-1 overflow-x-auto bg-muted/70 p-1">
          <TabsTrigger value="upstreams" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 py-2 text-xs sm:min-h-8 sm:px-2.5 sm:py-1.5">
            <Server className="size-3.5" />
            {ar ? "الخوادم المتصلة" : "Upstreams"}
            <Badge variant="secondary" className="ms-1 h-4 px-1.5 text-[10px]">
              {overview?.upstreams.length ?? 0}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="tools" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 py-2 text-xs sm:min-h-8 sm:px-2.5 sm:py-1.5">
            <Wrench className="size-3.5" />
            {ar ? "الأدوات والموارد" : "Tools & Resources"}
            <Badge variant="secondary" className="ms-1 h-4 px-1.5 text-[10px]">
              {(overview?.aggregated_tools.length ?? 0) + (overview?.aggregated_resources.length ?? 0)}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="policies" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 py-2 text-xs sm:min-h-8 sm:px-2.5 sm:py-1.5">
            <Shield className="size-3.5" />
            {ar ? "السياسات والجدار" : "Policies"}
            {(overview?.stats.pending_approvals ?? 0) > 0 && (
              <Badge variant="destructive" className="ms-1 h-4 px-1.5 text-[10px]">
                {overview?.stats.pending_approvals}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="keys" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 py-2 text-xs sm:min-h-8 sm:px-2.5 sm:py-1.5">
            <KeyRound className="size-3.5" />
            {ar ? "المفاتيح وOAuth" : "Keys & OAuth"}
          </TabsTrigger>
          <TabsTrigger value="audit" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 py-2 text-xs sm:min-h-8 sm:px-2.5 sm:py-1.5">
            <Activity className="size-3.5" />
            {ar ? "التدقيق والتتبع" : "Audit & Traces"}
          </TabsTrigger>
          <TabsTrigger value="tester" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 py-2 text-xs sm:min-h-8 sm:px-2.5 sm:py-1.5">
            <Wrench className="size-3.5" />
            {ar ? "اختبار الأدوات" : "Tool Tester"}
          </TabsTrigger>
          <TabsTrigger value="lab" className="min-h-10 shrink-0 gap-1.5 whitespace-nowrap px-3 py-2 text-xs sm:min-h-8 sm:px-2.5 sm:py-1.5">
            <Play className="size-3.5" />
            {ar ? "مختبر التوجيه" : "Router Lab"}
          </TabsTrigger>
        </TabsList>

        {/* Upstreams Tab */}
        <TabsContent value="upstreams" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {ar
                ? "كل خادم متصل يضيف أدواته وموارده باسم معزول، أو بنقطة نهاية افتراضية /mcp/s/<slug> مع قاطع دائرة تلقائي."
                : "Upstreams expose isolated <slug>__* namespaces and /mcp/s/<slug> virtual endpoints with per-upstream rate limits & circuit breakers."}
            </p>
            <Button size="sm" onClick={() => setUpstreamModalOpen(true)}>
              <Plus className="size-3.5" />
              {ar ? "إضافة خادم MCP" : "Add Upstream MCP"}
            </Button>
          </div>

          <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {(overview?.upstreams ?? []).map((u) => {
              const isTripped = u.circuit_state === "open";
              const isDegraded = !isTripped && (u.consecutive_failures ?? 0) > 0;

              return (
                <Card
                  key={u.id}
                  className={`group relative flex flex-col justify-between overflow-hidden rounded-2xl bg-card shadow-none transition-colors ${
                    isTripped
                      ? "border-destructive/50"
                      : isDegraded
                        ? "border-amber-500/40"
                        : "border-border hover:border-foreground/20"
                  }`}
                >
                  {/* Subtle top accent stripe */}
                  <div
                    className={`absolute inset-x-0 top-0 h-0.5 transition-colors ${
                      isTripped
                        ? "bg-destructive"
                        : isDegraded
                          ? "bg-amber-500"
                          : "bg-transparent group-hover:bg-[#10a37f]/50"
                    }`}
                  />

                  <CardHeader className="space-y-2 pb-3 pt-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <CardTitle className="truncate text-base">{u.name}</CardTitle>
                        <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                          {u.tool_prefix}__* · {u.transport}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <CircuitBreakerPulseIndicator
                          state={u.circuit_state}
                          failures={u.consecutive_failures}
                          threshold={u.circuit_breaker_threshold}
                          ar={ar}
                        />
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {isTripped
                            ? ar
                              ? "قاطع الدائرة مفتوح"
                              : "Circuit Open"
                            : u.health_status === "error"
                              ? ar
                                ? "خطأ مزامنة"
                                : "Sync Error"
                              : u.binding_enabled
                                ? ar
                                  ? "مربوط"
                                  : "Bound"
                                : ar
                                  ? "غير مربوط"
                                  : "Unbound"}
                        </span>
                      </div>
                    </div>
                    {u.description && (
                      <CardDescription className="line-clamp-2 text-xs">{u.description}</CardDescription>
                    )}
                  </CardHeader>

                  <CardContent className="space-y-3 pt-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <span className="tabular-nums text-foreground">
                        {u.tool_count} {ar ? "أداة" : "tools"}
                      </span>
                      {(u.resource_count ?? 0) > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums text-foreground">
                            {u.resource_count} {ar ? "مورد" : "resources"}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span
                        dir="ltr"
                        className={`font-mono ${
                          isTripped
                            ? "text-destructive"
                            : isDegraded
                              ? "text-amber-600 dark:text-amber-400"
                              : ""
                        }`}
                      >
                        {u.rate_limit_per_min}/min · CB:{u.circuit_breaker_threshold}
                        {u.consecutive_failures > 0 && ` (${u.consecutive_failures} fails)`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {u.auth_configured
                          ? `${ar ? "اعتماد" : "Auth"}: ${u.auth_type}`
                          : u.auth_type === "none"
                            ? ar
                              ? "بدون auth"
                              : "No auth"
                            : u.auth_type}
                      </span>
                    </div>
                    {u.endpoint_url && (
                      <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground">
                        {u.endpoint_url}
                      </p>
                    )}

                    {isTripped && (
                      <div className="flex items-center justify-between rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        <div className="flex items-center gap-2">
                          <ShieldAlert className="size-4 shrink-0 text-destructive animate-pulse" />
                          <span>
                            {ar
                              ? `قاطع الدائرة فُصل بعد ${u.consecutive_failures} إخفاقات متتالية.`
                              : `Circuit breaker tripped after ${u.consecutive_failures} consecutive failures.`}
                          </span>
                        </div>
                        <Button
                          size="xs"
                          variant="destructive"
                          className="min-h-9 px-2.5 text-[11px] sm:h-6 sm:min-h-0"
                          onClick={() => setConfirmResetCircuitUpstream(u)}
                        >
                          <RotateCcw className="size-3 mr-1" />
                          {ar ? "إعادة ضبط" : "Reset"}
                        </Button>
                      </div>
                    )}

                    {u.last_error && !isTripped && (
                      <p className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                        {u.last_error}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                      <label className="flex items-center gap-2 text-xs font-medium">
                        <Switch
                          checked={u.bound && u.binding_enabled}
                          onCheckedChange={() => void toggleBinding(u.id, u.bound, u.binding_enabled)}
                        />
                        <span>{ar ? "توجيه عبر البوابة" : "Route"}</span>
                      </label>

                      <div className="flex flex-wrap items-center gap-1">
                        {(isTripped || u.consecutive_failures > 0) && (
                          <Button
                            size="xs"
                            variant={isTripped ? "destructive" : "secondary"}
                            className="min-h-9 px-2.5 sm:min-h-7"
                            onClick={() => setConfirmResetCircuitUpstream(u)}
                          >
                            <RotateCcw className="size-3" />
                            {ar ? "إعادة القاطع" : "Reset Circuit"}
                          </Button>
                        )}
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="size-9 sm:size-7"
                          aria-label={ar ? `تعديل ${u.name}` : `Edit ${u.name}`}
                          onClick={() => setEditingUpstream(u)}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        className="min-h-9 px-2.5 sm:min-h-7"
                        disabled={syncingId === u.id}
                        onClick={() => void syncUpstream(u.id)}
                      >
                        <RefreshCw className={`size-3 ${syncingId === u.id ? "animate-spin" : ""}`} />
                        {ar ? "مزامنة" : "Sync"}
                      </Button>
                      {u.transport !== "builtin" && (
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="size-9 text-destructive sm:size-7"
                          aria-label={ar ? `حذف ${u.name}` : `Delete ${u.name}`}
                          onClick={() => setConfirmDeleteUpstream(u.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
        </TabsContent>

        {/* Aggregated Tools & Resources Catalog Tab */}
        <TabsContent value="tools" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex shrink-0 rounded-lg border bg-muted/40 p-0.5">
              <Button
                type="button"
                size="xs"
                className="min-h-9 px-2.5 sm:min-h-7"
                variant={catalogView === "tools" ? "default" : "ghost"}
                onClick={() => setCatalogView("tools")}
              >
                <Wrench className="size-3" />
                {ar ? `الأدوات (${filteredTools.length})` : `Tools (${filteredTools.length})`}
              </Button>
              <Button
                type="button"
                size="xs"
                className="min-h-9 px-2.5 sm:min-h-7"
                variant={catalogView === "resources" ? "default" : "ghost"}
                onClick={() => setCatalogView("resources")}
              >
                <Database className="size-3" />
                {ar ? `الموارد (${filteredResources.length})` : `Resources (${filteredResources.length})`}
              </Button>
            </div>

            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-2.5 start-3 size-4 text-muted-foreground" />
              <Input
                value={toolSearch}
                onChange={(e) => setToolSearch(e.target.value)}
                placeholder={
                  catalogView === "tools"
                    ? ar
                      ? "ابحث في الأدوات الموحدة…"
                      : "Search namespaced tools…"
                    : ar
                      ? "ابحث في الموارد الموحدة…"
                      : "Search federated MCP resources…"
                }
                className="ps-9"
              />
            </div>

            <Select
              value={toolUpstreamFilter}
              onValueChange={(v) => {
                if (v) setToolUpstreamFilter(v);
              }}
            >
              <SelectTrigger className="w-full sm:w-52">
                <SelectValue>
                  {toolUpstreamFilter === "all"
                    ? ar
                      ? "جميع الخوادم"
                      : "All upstreams"
                    : overview?.upstreams.find((u) => u.id === toolUpstreamFilter)?.name ?? "Upstream"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{ar ? "جميع الخوادم" : "All upstreams"}</SelectItem>
                {(overview?.upstreams ?? []).map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {catalogView === "tools" && (
              <Select
                value={toolModeFilter}
                onValueChange={(v) => {
                  if (v) setToolModeFilter(v as "all" | "read_only" | "mutating");
                }}
              >
                <SelectTrigger className="w-full sm:w-44">
                  <SelectValue>
                    {toolModeFilter === "all"
                      ? ar
                        ? "كل الأوضاع"
                        : "All modes"
                      : toolModeFilter === "read_only"
                        ? ar
                          ? "للقراءة فقط"
                          : "Read-only"
                        : ar
                          ? "تعديل / تنفيذ"
                          : "Write / Exec"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{ar ? "كل الأوضاع" : "All modes"}</SelectItem>
                  <SelectItem value="read_only">{ar ? "للقراءة فقط" : "Read-only"}</SelectItem>
                  <SelectItem value="mutating">{ar ? "تعديل / تنفيذ" : "Write / Exec"}</SelectItem>
                </SelectContent>
              </Select>
            )}
          </div>

          {catalogView === "tools" ? (
            <Card className="rounded-2xl border-border bg-card shadow-none">
              <CardContent className="p-0">
                <div className="divide-y divide-border md:hidden">
                  {filteredTools.slice(0, 80).map((tool) => (
                    <div key={tool.namespaced_name} className="space-y-2 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-xs font-medium text-foreground" dir="ltr">
                            {tool.namespaced_name}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {tool.upstream_name} · <span className="font-mono">{tool.required_scope}</span>
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-9 shrink-0"
                          onClick={() => {
                            setSimEndpointMode("__unified__");
                            setSimMethod("tools/call");
                            setSimTool(tool.namespaced_name);
                            setActiveTab("lab");
                          }}
                        >
                          <Play className="size-3" />
                          {ar ? "تجربة" : "Run"}
                        </Button>
                      </div>
                      {(tool.description || tool.title) && (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {tool.description || tool.title}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{ar ? "الأداة الموحدة" : "Gateway Tool"}</TableHead>
                        <TableHead>{ar ? "الخادم" : "Upstream"}</TableHead>
                        <TableHead>{ar ? "النطاق" : "Scope"}</TableHead>
                        <TableHead>{ar ? "الوصف" : "Description"}</TableHead>
                        <TableHead className="text-end">{ar ? "اختبار" : "Test"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredTools.slice(0, 80).map((tool) => (
                        <TableRow key={tool.namespaced_name}>
                          <TableCell className="font-mono text-xs font-medium" dir="ltr">
                            {tool.namespaced_name}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{tool.upstream_name}</TableCell>
                          <TableCell className="font-mono text-xs">
                            <span className={tool.read_only ? "text-muted-foreground" : "font-medium text-foreground"}>
                              {tool.required_scope}
                            </span>
                          </TableCell>
                          <TableCell className="max-w-md truncate text-xs text-muted-foreground">
                            {tool.description || tool.title}
                          </TableCell>
                          <TableCell className="text-end">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                setSimEndpointMode("__unified__");
                                setSimMethod("tools/call");
                                setSimTool(tool.namespaced_name);
                                setActiveTab("lab");
                              }}
                            >
                              <Play className="size-3" />
                              {ar ? "تجربة" : "Run"}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {filteredTools.length === 0 && (
                  <p className="p-6 text-center text-sm text-muted-foreground">
                    {ar ? "لا توجد أدوات مطابقة." : "No matching tools found in catalog."}
                  </p>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card className="rounded-2xl border-border bg-card shadow-none">
              <CardContent className="p-0">
                <div className="divide-y divide-border md:hidden">
                  {filteredResources.map((res) => (
                    <div key={res.namespaced_uri} className="space-y-2 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-xs font-medium text-foreground" dir="ltr">
                            {res.namespaced_uri}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {res.upstream_name} · <span className="font-mono">{res.mime_type}</span>
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-9 shrink-0"
                          onClick={() => {
                            setSimEndpointMode("__unified__");
                            setSimMethod("resources/read");
                            setSimResourceUri(res.namespaced_uri);
                            setActiveTab("lab");
                          }}
                        >
                          <Play className="size-3" />
                          {ar ? "قراءة" : "Read"}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{ar ? "معرّف المورد الموحد (URI)" : "Federated URI"}</TableHead>
                        <TableHead>{ar ? "الخادم" : "Upstream"}</TableHead>
                        <TableHead>{ar ? "النوع" : "MIME"}</TableHead>
                        <TableHead>{ar ? "الوصف" : "Description"}</TableHead>
                        <TableHead className="text-end">{ar ? "قراءة" : "Inspect"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredResources.map((res) => (
                        <TableRow key={res.namespaced_uri}>
                          <TableCell className="max-w-xs truncate font-mono text-xs font-medium" dir="ltr">
                            {res.namespaced_uri}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{res.upstream_name}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {res.mime_type}
                          </TableCell>
                          <TableCell className="max-w-md truncate text-xs text-muted-foreground">
                            {res.description || res.name}
                          </TableCell>
                          <TableCell className="text-end">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => {
                                setSimEndpointMode("__unified__");
                                setSimMethod("resources/read");
                                setSimResourceUri(res.namespaced_uri);
                                setActiveTab("lab");
                              }}
                            >
                              <Play className="size-3" />
                              {ar ? "قراءة" : "Read"}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {filteredResources.length === 0 && (
                  <p className="p-6 text-center text-sm text-muted-foreground">
                    {ar ? "لا توجد موارد متاحة." : "No federated resources found."}
                  </p>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Policies, Firewall & Approvals Tab */}
        <TabsContent value="policies" className="space-y-6">
          {activeGw && (
            <PayloadFirewallCard
              key={`${activeGw.id}:${activeGw.updated_at}`}
              gatewayId={activeGw.id}
              initialConfig={activeGw.firewall_config}
              ar={ar}
              onSaved={() => void loadOverview(activeGw.id)}
            />
          )}

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">
                  {ar ? "قواعد تصفية السياسات حسب العميل والأداة" : "Per-Client & Per-Tool Access Policies"}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {ar
                    ? "تُطبق القواعد المفعلة بترتيب الأولوية الصاعد، أو يرجع القرار إلى السياسة الافتراضية للبوابة."
                    : "Enabled rules execute in ascending priority order and can restrict specific API keys or OAuth2 clients."}
                </p>
              </div>
              <Button size="sm" onClick={() => setPolicyModalOpen(true)}>
                <Plus className="size-3.5" />
                {ar ? "قاعدة سياسة جديدة" : "New Policy Rule"}
              </Button>
            </div>

            <Card className="rounded-2xl border-border bg-card shadow-none">
              <CardContent className="p-0">
                <div className="divide-y divide-border md:hidden">
                  {(overview?.policies ?? []).map((p) => (
                    <div key={p.id} className="space-y-2.5 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">
                            <span className="font-mono text-xs text-muted-foreground">#{p.priority}</span>{" "}
                            {p.name}
                          </p>
                          <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground" dir="ltr">
                            {p.tool_pattern} · {p.effect}
                          </p>
                        </div>
                        <Switch
                          checked={p.enabled}
                          onCheckedChange={(checked) => void togglePolicyEnabled(p.id, checked)}
                          aria-label={ar ? `تفعيل ${p.name}` : `Toggle ${p.name}`}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="truncate font-mono">
                          {p.client_label ?? (p.client_target && p.client_target !== "*" ? p.client_target : "*")} ·{" "}
                          {p.upstream_name ?? "*"}
                        </span>
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="min-h-9"
                            onClick={() => setEditingPolicy(p)}
                          >
                            {ar ? "تعديل" : "Edit"}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-9 w-9 text-destructive"
                            onClick={() => setConfirmDeletePolicy(p.id)}
                            aria-label={ar ? `حذف ${p.name}` : `Delete ${p.name}`}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{ar ? "الأولوية" : "Priority"}</TableHead>
                        <TableHead>{ar ? "القاعدة" : "Rule"}</TableHead>
                        <TableHead>{ar ? "العميل" : "Client"}</TableHead>
                        <TableHead>{ar ? "الخادم" : "Upstream"}</TableHead>
                        <TableHead>{ar ? "نمط الأداة" : "Tool Pattern"}</TableHead>
                        <TableHead>{ar ? "القرار" : "Effect"}</TableHead>
                        <TableHead>{ar ? "الحالة" : "Enabled"}</TableHead>
                        <TableHead className="text-end">{ar ? "إجراء" : "Actions"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(overview?.policies ?? []).map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="tabular-nums font-mono text-xs">{p.priority}</TableCell>
                          <TableCell className="font-medium text-sm">{p.name}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {p.client_label ?? (p.client_target && p.client_target !== "*" ? p.client_target : ar ? "الكل (*)" : "All (*)")}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {p.upstream_name ?? (ar ? "الكل (*)" : "All (*)")}
                          </TableCell>
                          <TableCell className="font-mono text-xs" dir="ltr">
                            {p.tool_pattern}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                p.effect === "deny"
                                  ? "destructive"
                                  : p.effect === "require_approval"
                                    ? "outline"
                                    : "default"
                              }
                            >
                              {p.effect}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Switch
                              checked={p.enabled}
                              onCheckedChange={(checked) => void togglePolicyEnabled(p.id, checked)}
                              aria-label={ar ? `تفعيل ${p.name}` : `Toggle ${p.name}`}
                            />
                          </TableCell>
                          <TableCell className="text-end">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                onClick={() => setEditingPolicy(p)}
                                aria-label={ar ? `تعديل ${p.name}` : `Edit ${p.name}`}
                              >
                                <Pencil className="size-3.5" />
                              </Button>
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                className="text-destructive"
                                onClick={() => setConfirmDeletePolicy(p.id)}
                                aria-label={ar ? `حذف ${p.name}` : `Delete ${p.name}`}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold">
              {ar ? "طابور الموافقات البشرية" : "Human-in-the-loop Approval Queue"}
            </h3>
            {(overview?.approvals ?? []).length === 0 ? (
              <Card className="rounded-2xl border-border bg-card shadow-none">
                <CardContent className="p-6 text-center text-sm text-muted-foreground">
                  {ar ? "لا توجد طلبات موافقة مسجلة بعد." : "No tool approval requests recorded yet."}
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {(overview?.approvals ?? []).map((a) => (
                  <Card key={a.id} className="rounded-2xl border-border bg-card shadow-none">
                    <CardContent className="space-y-2.5 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold" dir="ltr">
                          {a.namespaced_tool}
                        </span>
                        <Badge
                          variant={
                            a.status === "pending"
                              ? "destructive"
                              : a.status === "approved" || a.status === "consumed"
                                ? "default"
                                : "secondary"
                          }
                        >
                          {a.status}
                        </Badge>
                      </div>
                      <pre
                        dir="ltr"
                        className="max-h-24 overflow-auto rounded-md bg-muted/50 p-2 font-mono text-[11px]"
                      >
                        {JSON.stringify(a.args_summary, null, 2)}
                      </pre>
                      {a.status === "pending" && (
                        <div className="flex gap-2 pt-1">
                          <Button
                            size="xs"
                            className="min-h-9 px-3 sm:min-h-7"
                            onClick={() => void decideApproval(a.id, "approved")}
                          >
                            <CheckCircle2 className="size-3.5" />
                            {ar ? "موافقة" : "Approve"}
                          </Button>
                          <Button
                            size="xs"
                            variant="destructive"
                            className="min-h-9 px-3 sm:min-h-7"
                            onClick={() => void decideApproval(a.id, "rejected")}
                          >
                            <XCircle className="size-3.5" />
                            {ar ? "رفض" : "Reject"}
                          </Button>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        </TabsContent>

        {/* Gateway Keys & OAuth2 Tab */}
        <TabsContent value="keys" className="space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                {ar
                  ? "مفاتيح mgw_ مصممة للوكلاء؛ تُخزن عبر تجزئة SHA-256 ويمكن تقييدها بقواعد سياسة خاصة بكل عميل."
                  : "Gateway mgw_ API keys are SHA-256 hashed at rest, scoped, and targetable in per-client policy rules."}
              </p>
              <Button size="sm" onClick={() => setKeyModalOpen(true)}>
                <Plus className="size-3.5" />
                {ar ? "إصدار مفتاح جديد" : "Issue Gateway Key"}
              </Button>
            </div>

            <Card className="rounded-2xl border-border bg-card shadow-none">
              <CardContent className="p-0">
                <div className="divide-y divide-border md:hidden">
                  {(overview?.keys ?? []).map((k) => (
                    <div key={k.id} className="space-y-2 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">{k.name}</p>
                          <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                            {k.key_prefix} · {k.scopes.join(" · ")}
                          </p>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium">
                          <span
                            className={`inline-block size-2 rounded-full ${
                              k.revoked_at ? "bg-muted-foreground/40" : "bg-[#10a37f]"
                            }`}
                          />
                          {k.revoked_at ? (ar ? "ملغى" : "Revoked") : ar ? "نشط" : "Active"}
                        </span>
                      </div>
                      {!k.revoked_at && (
                        <div className="flex justify-end">
                          <Button
                            size="sm"
                            variant="destructive"
                            className="min-h-9"
                            onClick={() => setConfirmRevokeKey(k.id)}
                          >
                            {ar ? "إلغاء" : "Revoke"}
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{ar ? "العميل" : "Label"}</TableHead>
                        <TableHead>{ar ? "البادئة" : "Prefix"}</TableHead>
                        <TableHead>{ar ? "الصلاحيات" : "Scopes"}</TableHead>
                        <TableHead>{ar ? "الحالة" : "Status"}</TableHead>
                        <TableHead>{ar ? "آخر استخدام" : "Last used"}</TableHead>
                        <TableHead className="text-end">{ar ? "إجراء" : "Action"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(overview?.keys ?? []).map((k) => (
                        <TableRow key={k.id}>
                          <TableCell className="font-medium">{k.name}</TableCell>
                          <TableCell className="font-mono text-xs" dir="ltr">
                            {k.key_prefix}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground" dir="ltr">
                            {k.scopes.join(" · ")}
                          </TableCell>
                          <TableCell>
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                              <span
                                className={`inline-block size-2 rounded-full ${
                                  k.revoked_at ? "bg-muted-foreground/40" : "bg-[#10a37f]"
                                }`}
                              />
                              {k.revoked_at ? (ar ? "ملغى" : "Revoked") : ar ? "نشط" : "Active"}
                            </span>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {k.last_used_at
                              ? new Date(k.last_used_at).toLocaleString(ar ? "ar" : "en")
                              : ar
                                ? "لم يُستخدم"
                                : "Never"}
                          </TableCell>
                          <TableCell className="text-end">
                            {!k.revoked_at && (
                              <Button
                                size="xs"
                                variant="destructive"
                                onClick={() => setConfirmRevokeKey(k.id)}
                              >
                                {ar ? "إلغاء" : "Revoke"}
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {(overview?.keys.length ?? 0) === 0 && (
                  <p className="p-6 text-center text-sm text-muted-foreground">
                    {ar ? "لم يتم إصدار مفاتيح mgw_ لهذه البوابة بعد." : "No Gateway API keys issued yet."}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-semibold">
                {ar ? "تطبيقات OAuth2 PKCE المتصلة" : "Connected OAuth2 PKCE Clients"}
              </h3>
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "تقبل البوابة تلقائياً رموز OAuth2 (mcp_...) الصادرة عبر تدفق PKCE؛ أدر الوصول من قواعد السياسات أو من مركز وكلاء الذكاء الاصطناعي."
                  : "AI clients authenticated with OAuth2 PKCE (mcp_ tokens) can invoke gateway endpoints and be targeted by policy rules."}
              </p>
            </div>
            <Card className="rounded-2xl border-border bg-card shadow-none">
              <CardContent className="p-0">
                <div className="divide-y divide-border md:hidden">
                  {(overview?.oauth_clients ?? []).map((c) => (
                    <div key={c.client_id} className="space-y-1 p-4">
                      <p className="text-sm font-medium text-foreground">{c.client_name}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
                        {c.client_id} · {c.scopes.join(" · ")}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {new Date(c.connected_at).toLocaleString(ar ? "ar" : "en")}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{ar ? "التطبيق" : "Client Name"}</TableHead>
                        <TableHead>{ar ? "المعرف" : "Client ID"}</TableHead>
                        <TableHead>{ar ? "النطاقات" : "Scopes"}</TableHead>
                        <TableHead>{ar ? "تاريخ الربط" : "Connected"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(overview?.oauth_clients ?? []).map((c) => (
                        <TableRow key={c.client_id}>
                          <TableCell className="font-medium">{c.client_name}</TableCell>
                          <TableCell className="font-mono text-xs" dir="ltr">
                            {c.client_id}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground" dir="ltr">
                            {c.scopes.join(" · ")}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {new Date(c.connected_at).toLocaleString(ar ? "ar" : "en")}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {(overview?.oauth_clients.length ?? 0) === 0 && (
                  <p className="p-6 text-center text-sm text-muted-foreground">
                    {ar
                      ? "لا توجد تطبيقات OAuth2 متصلة حالياً. يكتشف العملاء الإعداد عبر /.well-known/oauth-protected-resource/mcp."
                      : "No OAuth2 PKCE clients connected yet. Clients auto-discover metadata at /.well-known/oauth-protected-resource/mcp."}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Audit Trail & Traces Tab */}
        <TabsContent value="audit" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-wrap gap-2">
              <div className="relative min-w-52 flex-1">
                <Search className="pointer-events-none absolute top-2.5 start-3 size-4 text-muted-foreground" />
                <Input
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder={ar ? "ابحث برقم التتبع، الأداة، العميل، أو السياسة…" : "Search trace_id, tool, actor, policy…"}
                  className="ps-9"
                />
              </div>
              <Select
                value={auditVerdictFilter}
                onValueChange={(v) => {
                  if (v) setAuditVerdictFilter(v);
                }}
              >
                <SelectTrigger className="w-44">
                  <SelectValue>
                    {auditVerdictFilter === "all"
                      ? ar
                        ? "كل الأحكام"
                        : "All verdicts"
                      : auditVerdictFilter}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{ar ? "كل الأحكام" : "All verdicts"}</SelectItem>
                  <SelectItem value="allowed">allowed</SelectItem>
                  <SelectItem value="blocked_firewall">blocked_firewall</SelectItem>
                  <SelectItem value="blocked_policy">blocked_policy</SelectItem>
                  <SelectItem value="pending_approval">pending_approval</SelectItem>
                  <SelectItem value="rate_limited">rate_limited</SelectItem>
                  <SelectItem value="upstream_error">upstream_error</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={auditStatusFilter}
                onValueChange={(v) => {
                  if (v) setAuditStatusFilter(v);
                }}
              >
                <SelectTrigger className="w-40">
                  <SelectValue>
                    {auditStatusFilter === "all"
                      ? ar
                        ? "كل الحالات"
                        : "All statuses"
                      : auditStatusFilter}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{ar ? "كل الحالات" : "All statuses"}</SelectItem>
                  <SelectItem value="success">success</SelectItem>
                  <SelectItem value="denied">denied</SelectItem>
                  <SelectItem value="pending_approval">pending_approval</SelectItem>
                  <SelectItem value="rate_limited">rate_limited</SelectItem>
                  <SelectItem value="error">error</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <Button size="sm" variant="outline" onClick={exportAuditCsv}>
              <Download className="size-3.5" />
              {ar ? "تصدير CSV" : "Export CSV"}
            </Button>
          </div>

          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="p-0">
              <div className="divide-y divide-border md:hidden">
                {filteredAuditLogs.map((log) => (
                  <div key={log.id} className="space-y-1.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-medium text-foreground" dir="ltr">
                          {log.namespaced_tool || log.method}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {log.actor_label} · {log.verdict} · {log.latency_ms} ms
                        </p>
                      </div>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-9 w-9 shrink-0"
                        aria-label={ar ? `تفاصيل ${log.trace_id}` : `Inspect ${log.trace_id}`}
                        onClick={() => setSelectedTrace(log)}
                      >
                        <Eye className="size-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{ar ? "التتبع" : "Trace"}</TableHead>
                      <TableHead>{ar ? "الوكيل" : "Actor"}</TableHead>
                      <TableHead>{ar ? "الأداة / المورد" : "Tool / Resource"}</TableHead>
                      <TableHead>{ar ? "الحكم والسياسة" : "Verdict & Firewall"}</TableHead>
                      <TableHead className="text-end">{ar ? "الزمن" : "Latency"}</TableHead>
                      <TableHead className="text-end">{ar ? "فحص" : "Inspect"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredAuditLogs.map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className="whitespace-nowrap text-xs">
                          <span className="font-mono text-[11px] font-medium" dir="ltr">
                            {log.trace_id}
                          </span>
                          <span className="block text-[10px] text-muted-foreground">
                            {new Date(log.created_at).toLocaleTimeString(ar ? "ar" : "en")}
                          </span>
                        </TableCell>
                        <TableCell className="text-xs font-medium">{log.actor_label}</TableCell>
                        <TableCell className="max-w-xs truncate font-mono text-xs" dir="ltr">
                          {log.namespaced_tool || log.method}
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge
                              variant={
                                log.verdict === "allowed"
                                  ? "default"
                                  : log.verdict === "pending_approval"
                                    ? "outline"
                                    : "destructive"
                              }
                            >
                              {log.verdict}
                            </Badge>
                            {(log.firewall_flags?.length ?? 0) > 0 && (
                              <Badge variant="outline" className="border-amber-500/40 font-mono text-[10px]">
                                <Flame className="me-0.5 size-2.5 text-amber-600" />
                                {log.firewall_flags.length}
                              </Badge>
                            )}
                          </div>
                          {log.matched_policy_name && (
                            <span className="mt-0.5 block text-[11px] text-muted-foreground">
                              {log.matched_policy_name}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-end font-mono text-xs tabular-nums">
                          {log.latency_ms} ms
                        </TableCell>
                        <TableCell className="text-end">
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label={ar ? `تفاصيل ${log.trace_id}` : `Inspect ${log.trace_id}`}
                            onClick={() => setSelectedTrace(log)}
                          >
                            <Eye className="size-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {filteredAuditLogs.length === 0 && (
                <p className="p-6 text-center text-sm text-muted-foreground">
                  {ar ? "لا توجد سجلات تدقيق مطابقة بعد." : "No matching gateway audit events."}
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Live Tool Tester Tab */}
        <TabsContent value="tester" className="space-y-4">
          {activeGw && (
            <ToolTesterPanel
              gatewayId={activeGw.id}
              tools={overview?.aggregated_tools ?? []}
              ar={ar}
              onCompleted={() => void loadOverview(activeGw.id)}
            />
          )}
        </TabsContent>

        {/* Live Router Lab Tab */}
        <TabsContent value="lab" className="space-y-4">
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardHeader>
              <CardTitle className="text-base">
                {ar ? "اختبار توجيه البوابة وجدار الحماية" : "Live Gateway Router, Firewall & Policy Simulator"}
              </CardTitle>
              <CardDescription>
                {ar
                  ? "اختبر التوجيه الموحد أو الخوادم الافتراضية، قواعد العملاء، فحص تسرب الأسرار، وقراءة الموارد."
                  : "Send live JSON-RPC calls across unified or virtual /s/<slug> endpoints to verify client policies, payload firewall blocks, and resource reads."}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid min-w-0 gap-4 lg:grid-cols-2">
              <div className="min-w-0 space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label>{ar ? "نقطة النهاية" : "Target Endpoint"}</Label>
                    <Select
                      value={simEndpointMode}
                      onValueChange={(v) => {
                        if (!v) return;
                        setSimEndpointMode(v);
                        if (v === "__unified__") {
                          const firstTool = overview?.aggregated_tools[0]?.namespaced_name;
                          const firstRes = overview?.aggregated_resources[0]?.namespaced_uri;
                          if (firstTool) setSimTool(firstTool);
                          if (firstRes) setSimResourceUri(firstRes);
                        } else {
                          const firstTool = overview?.aggregated_tools.find((t) => t.upstream_slug === v)?.upstream_tool;
                          const firstRes = overview?.aggregated_resources.find((r) => r.upstream_slug === v)?.raw_uri;
                          if (firstTool) setSimTool(firstTool);
                          if (firstRes) setSimResourceUri(firstRes);
                        }
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue>
                          {simEndpointMode === "__unified__"
                            ? ar
                              ? "البوابة الموحدة"
                              : "Unified Gateway"
                            : `/s/${simEndpointMode}`}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__unified__">
                          {ar ? "البوابة الموحدة" : "Unified Gateway"}
                        </SelectItem>
                        {boundUpstreams.map((u) => {
                          const upSlug = u.tool_prefix || u.slug;
                          return (
                            <SelectItem key={u.id} value={upSlug}>
                              {u.name} (/s/{upSlug})
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid gap-1.5">
                    <Label>{ar ? "محاكاة العميل" : "Simulate As Client"}</Label>
                    <Select
                      value={simClientTarget}
                      onValueChange={(v) => {
                        if (v) setSimClientTarget(v);
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue>{resolveSimClientLabel(simClientTarget)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="*">{ar ? "محاكاة بدون تقييد (*)" : "Default caller (*)"}</SelectItem>
                        {(overview?.keys ?? [])
                          .filter((k) => !k.revoked_at)
                          .map((k) => (
                            <SelectItem key={`key:${k.id}`} value={`key:${k.id}`}>
                              {ar ? "مفتاح" : "Key"}: {k.name}
                            </SelectItem>
                          ))}
                        {(overview?.oauth_clients ?? []).map((c) => (
                          <SelectItem key={`oauth:${c.client_id}`} value={`oauth:${c.client_id}`}>
                            OAuth2: {c.client_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label>{ar ? "الطريقة" : "JSON-RPC Method"}</Label>
                    <Select
                      value={simMethod}
                      onValueChange={(v) => {
                        if (v) {
                          setSimMethod(
                            v as "tools/call" | "tools/list" | "resources/list" | "resources/read",
                          );
                        }
                      }}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue>{simMethod}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="tools/call">tools/call</SelectItem>
                        <SelectItem value="tools/list">tools/list</SelectItem>
                        <SelectItem value="resources/list">resources/list</SelectItem>
                        <SelectItem value="resources/read">resources/read</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {simMethod === "tools/call" && (
                    <div className="grid gap-1.5">
                      <Label>{ar ? "الأداة المستهدفة" : "Target tool"}</Label>
                      <Select
                        value={simTool}
                        onValueChange={(v) => {
                          if (v) setSimTool(v);
                        }}
                      >
                        <SelectTrigger className="w-full font-mono text-xs">
                          <SelectValue>{simTool}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {labToolsForSelection.slice(0, 100).map((t) => (
                            <SelectItem key={t.value} value={t.value}>
                              {t.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {simMethod === "resources/read" && (
                    <div className="grid gap-1.5">
                      <Label>{ar ? "المورد المستهدف (URI)" : "Target resource URI"}</Label>
                      <Select
                        value={simResourceUri}
                        onValueChange={(v) => {
                          if (v) setSimResourceUri(v);
                        }}
                      >
                        <SelectTrigger className="w-full font-mono text-xs">
                          <SelectValue>{simResourceUri}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {labResourcesForSelection.map((r) => (
                            <SelectItem key={r.value} value={r.value}>
                              {r.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label>{ar ? "نطاقات المحاكاة" : "Simulated Caller Scopes"}</Label>
                  <div className="flex flex-wrap gap-2">
                    {(["read", "write", "exec"] as const).map((s) => {
                      const active = simScopes.includes(s);
                      return (
                        <Button
                          key={s}
                          type="button"
                          size="xs"
                          variant={active ? "default" : "outline"}
                          onClick={() =>
                            setSimScopes((prev) =>
                              prev.includes(s)
                                ? prev.length > 1
                                  ? prev.filter((x) => x !== s)
                                  : prev
                                : [...prev, s],
                            )
                          }
                        >
                          {s}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                {simMethod === "tools/call" && (
                  <div className="grid gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor="sim-args">{ar ? "معاملات JSON" : "Tool arguments (JSON)"}</Label>
                      <button
                        type="button"
                        onClick={() =>
                          setSimArgsJson(
                            JSON.stringify(
                              {
                                token: "sk-live-test-credential-leak-1234567890",
                                callback_url: "http://127.0.0.1:8080/internal",
                              },
                              null,
                              2,
                            ),
                          )
                        }
                        className="text-[11px] text-amber-700 underline decoration-dotted dark:text-amber-400"
                      >
                        {ar ? "تعبئة مثال حظر الجدار" : "Load firewall leak test payload"}
                      </button>
                    </div>
                    <Textarea
                      id="sim-args"
                      dir="ltr"
                      rows={5}
                      value={simArgsJson}
                      onChange={(e) => setSimArgsJson(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                )}

                <Button onClick={() => void runSimulation()} disabled={simRunning || !activeGw}>
                  <Play className="size-3.5" />
                  {simRunning
                    ? ar
                      ? "جارٍ التوجيه…"
                      : "Dispatching…"
                    : ar
                      ? "تشغيل الاستدعاء عبر البوابة"
                      : "Dispatch through Gateway"}
                </Button>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label>{ar ? "النتيجة الموحدة" : "Gateway Response Payload"}</Label>
                <pre
                  dir="ltr"
                  className="min-h-60 max-h-96 w-full max-w-full overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs"
                >
                  {simResult ||
                    (ar
                      ? "// شغّل استدعاءً لعرض الاستجابة هنا…"
                      : "// Run a simulated MCP Gateway call to inspect policy decisions, firewall blocks, and routed output…")}
                </pre>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Modals */}
      <CreateGatewayDialog
        open={gatewayModalOpen}
        onOpenChange={setGatewayModalOpen}
        ar={ar}
        onCreated={(id) => {
          setSelectedGatewayId(id);
          void loadOverview(id);
        }}
      />

      {activeGw && (
        <>
          <CreateUpstreamDialog
            open={upstreamModalOpen}
            onOpenChange={setUpstreamModalOpen}
            ar={ar}
            activeGatewayId={activeGw.id}
            localServers={overview?.local_mcp_servers ?? []}
            onCreated={() => void loadOverview(activeGw.id)}
          />

          <EditUpstreamDialog
            upstream={editingUpstream}
            onOpenChange={(open) => {
              if (!open) setEditingUpstream(null);
            }}
            ar={ar}
            onSaved={() => void loadOverview(activeGw.id)}
          />

          <CreatePolicyDialog
            open={policyModalOpen}
            onOpenChange={setPolicyModalOpen}
            ar={ar}
            gatewayId={activeGw.id}
            upstreams={overview?.upstreams ?? []}
            keys={overview?.keys ?? []}
            oauthClients={overview?.oauth_clients ?? []}
            onCreated={() => void loadOverview(activeGw.id)}
          />

          <EditPolicyDialog
            policy={editingPolicy}
            onOpenChange={(open) => {
              if (!open) setEditingPolicy(null);
            }}
            ar={ar}
            upstreams={overview?.upstreams ?? []}
            keys={overview?.keys ?? []}
            oauthClients={overview?.oauth_clients ?? []}
            onSaved={() => void loadOverview(activeGw.id)}
          />

          <CreateGatewayKeyDialog
            open={keyModalOpen}
            onOpenChange={setKeyModalOpen}
            ar={ar}
            gatewayId={activeGw.id}
            onIssued={(rawKey) => {
              setIssuedRawKey(rawKey);
              void loadOverview(activeGw.id);
            }}
          />

          <TraceDetailDialog
            trace={selectedTrace}
            onOpenChange={(open) => {
              if (!open) setSelectedTrace(null);
            }}
            ar={ar}
          />
        </>
      )}

      <ConfirmActionDialog
        open={
          confirmDeleteUpstream !== null ||
          confirmDeletePolicy !== null ||
          confirmRevokeKey !== null
        }
        onOpenChange={(open) => {
          if (!open) {
            setConfirmDeleteUpstream(null);
            setConfirmDeletePolicy(null);
            setConfirmRevokeKey(null);
          }
        }}
        title={
          confirmRevokeKey
            ? ar
              ? "إلغاء مفتاح البوابة؟"
              : "Revoke Gateway key?"
            : confirmDeletePolicy
              ? ar
                ? "حذف قاعدة السياسة؟"
                : "Delete policy rule?"
              : ar
                ? "حذف خادم MCP؟"
                : "Remove upstream server?"
        }
        description={
          ar
            ? "سيتم تطبيق التغيير فوراً على جميع العملاء المتصلين بالبوابة."
            : "This takes effect immediately for all agents routing through the gateway."
        }
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={ar ? "تأكيد" : "Confirm"}
        onConfirm={() => void executeDeletion()}
      />

      <ConfirmActionDialog
        open={confirmResetCircuitUpstream !== null}
        onOpenChange={(open) => {
          if (!open && !resettingCircuit) setConfirmResetCircuitUpstream(null);
        }}
        title={
          ar
            ? "إعادة ضبط قاطع الدائرة؟"
            : "Reset circuit breaker state?"
        }
        description={
          ar
            ? `سيتم مسح عداد الإخفاقات المتتالية وإعادة فتح حركة المرور فوراً نحو الخادم "${confirmResetCircuitUpstream?.name ?? ""}".`
            : `This clears consecutive failure counts (${confirmResetCircuitUpstream?.consecutive_failures ?? 0}/${confirmResetCircuitUpstream?.circuit_breaker_threshold ?? 5}) and immediately resumes routing traffic to "${confirmResetCircuitUpstream?.name ?? ""}".`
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
        onConfirm={() => {
          if (confirmResetCircuitUpstream) {
            void resetCircuit(confirmResetCircuitUpstream.id);
          }
        }}
      />
    </div>
  );
}
