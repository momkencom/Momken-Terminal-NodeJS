"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BellRing,
  Bot,
  Check,
  CheckSquare,
  ChevronDown,
  Circle,
  Cpu,
  Folder,
  HardDrive,
  MemoryStick,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  SlidersHorizontal,
  TerminalSquare,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { useWorkspace } from "@/components/workspace-context";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/lib/preferences";
import { workspaceRouteBySection } from "@/lib/workspace-navigation";

type FleetDeviceMetrics = {
  cpu_percent: number | null;
  memory_percent: number | null;
  disk_percent: number | null;
  load_1m: number | null;
  os: string | null;
  uptime_seconds: number | null;
};

type FleetDevice = {
  id: string;
  name: string;
  hostname: string;
  connection_type: string;
  folder_id: string | null;
  tags: string[];
  agent_online: boolean;
  agent_last_seen_at: string | null;
  agent_version: string | null;
  active_alerts: number;
  collected_at: string | null;
  metrics: FleetDeviceMetrics | null;
};

type FleetSummary = {
  total: number;
  online: number;
  offline: number;
  active_alerts: number;
  avg_cpu: number | null;
  avg_memory: number | null;
  avg_disk: number | null;
};

type FleetOverviewPayload = {
  summary: FleetSummary;
  devices: FleetDevice[];
};

type JobTemplateSummary = {
  id: string;
  name: string;
  command: string;
  default_environment: "development" | "staging" | "production";
};

type ChecklistTelemetry = {
  loading: boolean;
  webhooksCount: number;
  upstreamsCount: number;
  gatewayKeysCount: number;
  oauthClientsCount: number;
  activeMcpTokensCount: number;
};

const ALL_FILTER = "__all__";
const NO_FOLDER = "__none__";
const KEEP_FOLDER = "__keep__";
const CUSTOM_TEMPLATE = "__custom__";

function formatPct(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}%`;
}

function MetricBar({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number | null | undefined;
  icon: typeof Cpu;
}) {
  const numeric =
    typeof value === "number" && Number.isFinite(value)
      ? Math.min(Math.max(value, 0), 100)
      : null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Icon className="size-3.5" />
          {label}
        </span>
        <span className="font-mono font-medium tabular-nums text-foreground">
          {formatPct(value)}
        </span>
      </div>
      <Progress value={numeric ?? 0} className="h-1.5" />
    </div>
  );
}

export function FleetOverviewView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { profile, hostFolders, setPreferredDeviceHost, refreshWorkspace } =
    useWorkspace();
  const isAdmin =
    profile.role === "admin" || profile.role === "super_admin";

  const [data, setData] = useState<FleetOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [checklist, setChecklist] = useState<ChecklistTelemetry>({
    loading: false,
    webhooksCount: 0,
    upstreamsCount: 0,
    gatewayKeysCount: 0,
    oauthClientsCount: 0,
    activeMcpTokensCount: 0,
  });
  const [expandedStepId, setExpandedStepId] = useState<string>("device");

  const [search, setSearch] = useState("");
  const [folderFilter, setFolderFilter] = useState(ALL_FILTER);
  const [tagFilter, setTagFilter] = useState(ALL_FILTER);
  const [statusFilter, setStatusFilter] = useState(ALL_FILTER);
  const [refreshInterval, setRefreshInterval] = useState("0");

  // Bulk selection & actions
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [templates, setTemplates] = useState<JobTemplateSummary[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState(CUSTOM_TEMPLATE);
  const [batchCommand, setBatchCommand] = useState("");
  const [batchEnv, setBatchEnv] = useState<"development" | "staging" | "production">(
    "development",
  );
  const [runningBatch, setRunningBatch] = useState(false);

  const [orgDialogOpen, setOrgDialogOpen] = useState(false);
  const [bulkFolder, setBulkFolder] = useState(KEEP_FOLDER);
  const [bulkTagsText, setBulkTagsText] = useState("");
  const [bulkTagsMode, setBulkTagsMode] = useState<"add" | "replace" | "remove">("add");
  const [savingOrg, setSavingOrg] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingBatch, setDeletingBatch] = useState(false);

  const folderNameById = useMemo(
    () => new Map(hostFolders.map((folder) => [folder.id, folder.name])),
    [hostFolders],
  );

  const loadChecklistStatus = useCallback(async () => {
    setChecklist((prev) => ({ ...prev, loading: true }));
    try {
      const [webhooksRes, gatewayRes, tokensRes] = await Promise.allSettled([
        fetch("/api/v1/webhooks", { cache: "no-store" }),
        fetch("/api/v1/mcp/gateway/overview", { cache: "no-store" }),
        isAdmin ? fetch("/api/v1/mcp/tokens", { cache: "no-store" }) : Promise.resolve(null),
      ]);

      let webhooksCount = 0;
      if (webhooksRes.status === "fulfilled" && webhooksRes.value.ok) {
        const list = (await webhooksRes.value.json().catch(() => [])) as unknown[];
        webhooksCount = Array.isArray(list) ? list.length : 0;
      }

      let upstreamsCount = 0;
      let gatewayKeysCount = 0;
      let oauthClientsCount = 0;
      if (gatewayRes.status === "fulfilled" && gatewayRes.value.ok) {
        const gw = (await gatewayRes.value.json().catch(() => ({}))) as {
          upstreams?: unknown[];
          keys?: unknown[];
          oauth_clients?: unknown[];
        };
        upstreamsCount = Array.isArray(gw.upstreams) ? gw.upstreams.length : 0;
        gatewayKeysCount = Array.isArray(gw.keys) ? gw.keys.length : 0;
        oauthClientsCount = Array.isArray(gw.oauth_clients) ? gw.oauth_clients.length : 0;
      }

      let activeMcpTokensCount = 0;
      if (tokensRes.status === "fulfilled" && tokensRes.value && tokensRes.value.ok) {
        const tokens = (await tokensRes.value.json().catch(() => [])) as Array<{
          revoked_at?: string | null;
        }>;
        activeMcpTokensCount = Array.isArray(tokens)
          ? tokens.filter((item) => !item.revoked_at).length
          : 0;
      }

      setChecklist({
        loading: false,
        webhooksCount,
        upstreamsCount,
        gatewayKeysCount,
        oauthClientsCount,
        activeMcpTokensCount,
      });
    } catch {
      setChecklist((prev) => ({ ...prev, loading: false }));
    }
  }, [isAdmin]);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      try {
        const response = await fetch("/api/v1/fleet/overview", { cache: "no-store" });
        const body = (await response.json().catch(() => ({}))) as FleetOverviewPayload & {
          error?: string;
          message?: string;
        };
        if (!response.ok) {
          throw new Error(body.error ?? body.message ?? "Could not load fleet overview");
        }
        setData(body);
        setError("");
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not load fleet overview";
        setError(message);
        if (!silent) toast.error(message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [],
  );

  useEffect(() => {
    void Promise.resolve().then(() => loadOverview(false));
  }, [loadOverview]);

  const totalDevices = data?.summary.total ?? 0;

  useEffect(() => {
    if (!loading && !error && data && totalDevices === 0) {
      void Promise.resolve().then(() => loadChecklistStatus());
    }
  }, [loading, error, data, totalDevices, loadChecklistStatus]);

  const loadOverviewRef = useRef(loadOverview);
  const sseRefreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    loadOverviewRef.current = loadOverview;
  }, [loadOverview]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/v1/events/stream", {
      withCredentials: true,
    });

    const scheduleFleetRefresh = () => {
      if (sseRefreshTimerRef.current !== null) return;
      sseRefreshTimerRef.current = window.setTimeout(() => {
        sseRefreshTimerRef.current = null;
        if (document.visibilityState === "visible") {
          void loadOverviewRef.current(true);
        }
      }, 250);
    };

    source.addEventListener("alert.updated", scheduleFleetRefresh);
    source.addEventListener("job.updated", scheduleFleetRefresh);

    return () => {
      source.removeEventListener("alert.updated", scheduleFleetRefresh);
      source.removeEventListener("job.updated", scheduleFleetRefresh);
      source.close();
      if (sseRefreshTimerRef.current !== null) {
        window.clearTimeout(sseRefreshTimerRef.current);
        sseRefreshTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const seconds = Number.parseInt(refreshInterval, 10);
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    const timer = window.setInterval(() => {
      void loadOverview(true);
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [refreshInterval, loadOverview]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const device of data?.devices ?? []) {
      for (const tag of device.tags) {
        set.add(tag);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [data]);

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return (data?.devices ?? []).filter((device) => {
      if (statusFilter === "online" && !device.agent_online) return false;
      if (statusFilter === "offline" && device.agent_online) return false;
      if (statusFilter === "alerts" && device.active_alerts === 0) return false;

      if (folderFilter === NO_FOLDER && device.folder_id) return false;
      if (
        folderFilter !== ALL_FILTER &&
        folderFilter !== NO_FOLDER &&
        device.folder_id !== folderFilter
      ) {
        return false;
      }

      if (tagFilter !== ALL_FILTER && !device.tags.includes(tagFilter)) return false;

      if (q) {
        const folderName = device.folder_id ? folderNameById.get(device.folder_id) ?? "" : "";
        const hay = [device.name, device.hostname, folderName, ...device.tags]
          .join(" ")
          .toLocaleLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [data, search, folderFilter, tagFilter, statusFilter, folderNameById]);

  const summary = data?.summary;

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allFilteredSelected =
    filteredDevices.length > 0 &&
    filteredDevices.every((device) => selectedSet.has(device.id));

  const onboardingSteps = useMemo(() => {
    const accountDone = Boolean(profile.email);
    const deviceDone = (summary?.total ?? 0) > 0;
    const webhooksDone = checklist.webhooksCount > 0;
    const mcpDone =
      checklist.upstreamsCount > 0 ||
      checklist.gatewayKeysCount > 0 ||
      checklist.oauthClientsCount > 0 ||
      checklist.activeMcpTokensCount > 0;

    return [
      {
        id: "account",
        done: accountDone,
        title: ar ? "حساب المسؤول ومساحة العمل جاهزان" : "Workspace & admin account ready",
        summary: accountDone
          ? ar
            ? `مسجل الدخول بصفتك ${profile.email}. التسجيل العام مغلق افتراضياً.`
            : `Signed in as ${profile.email}. Public registration stays closed by default.`
          : ar
            ? "تحقق من جلسة المستخدم الحالية."
            : "Verify your active workspace session.",
        primaryHref: workspaceRouteBySection.settings,
        primaryLabel: ar ? "إدارة الحساب" : "Account settings",
        secondaryHref: null as string | null,
        secondaryLabel: null as string | null,
      },
      {
        id: "device",
        done: deviceDone,
        title: ar ? "اربط أول جهاز Linux عبر الوكيل" : "Enroll your first Linux device",
        summary: ar
          ? "أنشئ رمز تثبيت لمرة واحدة وشغّل نص Connector Agent الصادر دون فتح منافذ SSH أو جدار الحماية."
          : "Generate a single-use enrollment token and run the outbound Connector Agent installer with zero open inbound ports.",
        primaryHref: workspaceRouteBySection.connect,
        primaryLabel: ar ? "إضافة جهاز" : "Enroll device",
        secondaryHref: workspaceRouteBySection.hosts,
        secondaryLabel: ar ? "صفحة الأجهزة" : "View devices",
      },
      {
        id: "webhooks",
        done: webhooksDone,
        title: ar ? "فعّل تنبيهات Webhook" : "Configure alert webhooks",
        summary: webhooksDone
          ? ar
            ? `تم إعداد ${checklist.webhooksCount} نقطة Webhook لاستقبال تنبيهات الموارد.`
            : `${checklist.webhooksCount} webhook endpoint configured for threshold alerts.`
          : ar
            ? "أضف نقطة Webhook محمية من SSRF لاستقبال تنبيهات المعالج والذاكرة والقرص وانقطاع الوكيل."
            : "Add an SSRF-safe signed webhook endpoint to get notified on CPU, memory, disk, or offline alerts.",
        primaryHref: workspaceRouteBySection.settings,
        primaryLabel: ar ? "إعداد Webhooks" : "Configure webhooks",
        secondaryHref: workspaceRouteBySection.alerts,
        secondaryLabel: ar ? "مركز التنبيهات" : "Alerts center",
      },
      {
        id: "mcp",
        done: mcpDone,
        title: ar ? "اربط وكيل ذكاء اصطناعي أو MCP" : "Connect an AI agent or MCP upstream",
        summary: mcpDone
          ? ar
            ? `${checklist.upstreamsCount} خادم MCP · ${checklist.gatewayKeysCount + checklist.activeMcpTokensCount} رمز وصول · ${checklist.oauthClientsCount} عميل OAuth.`
            : `${checklist.upstreamsCount} upstream server(s) · ${checklist.gatewayKeysCount + checklist.activeMcpTokensCount} key(s) · ${checklist.oauthClientsCount} OAuth client(s).`
          : ar
            ? "وجّه وكلاء MCP عبر البوابة الموحدة /mcp باستخدام OAuth2 PKCE أو مفاتيح وصول محددة النطاق."
            : "Route MCP-compatible assistants through /mcp with OAuth2 PKCE, upstream bindings, and scoped access keys.",
        primaryHref: workspaceRouteBySection.gateway,
        primaryLabel: ar ? "فتح بوابة MCP" : "Open MCP Gateway",
        secondaryHref: workspaceRouteBySection.agents,
        secondaryLabel: ar ? "وكلاء الذكاء" : "AI Agents",
      },
    ];
  }, [ar, profile.email, summary?.total, checklist]);

  const completedStepsCount = onboardingSteps.filter((step) => step.done).length;
  const onboardingProgressPct = Math.round(
    (completedStepsCount / onboardingSteps.length) * 100,
  );

  function toggleSelected(deviceId: string) {
    setSelectedIds((prev) =>
      prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId],
    );
  }

  function toggleSelectAllFiltered() {
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredDevices.map((d) => d.id));
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      setSelectedIds((prev) =>
        Array.from(new Set([...prev, ...filteredDevices.map((d) => d.id)])),
      );
    }
  }

  async function openRunDialog() {
    setSelectedTemplateId(CUSTOM_TEMPLATE);
    setBatchCommand("");
    setBatchEnv("development");
    setRunDialogOpen(true);
    try {
      const response = await fetch("/api/v1/job-templates", { cache: "no-store" });
      if (response.ok) {
        const list = (await response.json()) as JobTemplateSummary[];
        setTemplates(Array.isArray(list) ? list : []);
      }
    } catch {
      // Optional template preload; custom command still works
    }
  }

  function handleTemplatePick(nextId: string) {
    setSelectedTemplateId(nextId);
    const tpl = templates.find((item) => item.id === nextId);
    if (tpl) {
      setBatchCommand(tpl.command);
      setBatchEnv(tpl.default_environment);
    }
  }

  async function submitBatchJob() {
    if (selectedIds.length === 0 || !batchCommand.trim()) return;
    if (selectedIds.length > 20) {
      toast.error(
        ar
          ? "يمكن تشغيل الأمر على 20 جهازاً كحد أقصى في الدفعة الواحدة."
          : "Batch jobs support up to 20 devices at a time.",
      );
      return;
    }
    setRunningBatch(true);
    try {
      const response = await fetch("/api/v1/jobs/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host_ids: selectedIds,
          command: batchCommand,
          environment: batchEnv,
          timeout_seconds: 60,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        results?: Array<{ status?: string }>;
      };
      if (!response.ok) {
        throw new Error(body.error ?? body.message ?? "Could not run batch job");
      }
      const count = Array.isArray(body.results) ? body.results.length : selectedIds.length;
      toast.success(
        ar
          ? `تم تنفيذ الأمر على ${count} جهاز`
          : `Batch job dispatched to ${count} device(s)`,
      );
      setRunDialogOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Batch run failed");
    } finally {
      setRunningBatch(false);
    }
  }

  function openOrgDialog() {
    setBulkFolder(KEEP_FOLDER);
    setBulkTagsText("");
    setBulkTagsMode("add");
    setOrgDialogOpen(true);
  }

  async function submitBulkOrganization() {
    if (selectedIds.length === 0) return;
    const payload: Record<string, unknown> = {
      host_ids: selectedIds,
    };
    if (bulkFolder !== KEEP_FOLDER) {
      payload.folder_id = bulkFolder === NO_FOLDER ? null : bulkFolder;
    }
    const parsedTags = bulkTagsText
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (parsedTags.length > 0 || bulkTagsMode === "replace") {
      payload.tags_mode = bulkTagsMode;
      payload.tags = parsedTags;
    }
    if (!("folder_id" in payload) && !("tags" in payload)) {
      toast.error(
        ar
          ? "اختر مجلداً أو أدخل وسماً واحداً على الأقل للتطبيق."
          : "Choose a folder change or enter at least one tag to apply.",
      );
      return;
    }

    setSavingOrg(true);
    try {
      const response = await fetch("/api/v1/hosts/organization/batch", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        updated?: number;
      };
      if (!response.ok) {
        throw new Error(body.error ?? body.message ?? "Could not update devices");
      }
      toast.success(
        ar
          ? `تم تحديث ${body.updated ?? selectedIds.length} جهاز`
          : `Updated ${body.updated ?? selectedIds.length} device(s)`,
      );
      setOrgDialogOpen(false);
      setSelectedIds([]);
      await loadOverview(true);
      refreshWorkspace();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setSavingOrg(false);
    }
  }

  async function submitBulkDelete() {
    if (selectedIds.length === 0) return;
    setDeletingBatch(true);
    try {
      const response = await fetch("/api/v1/hosts/delete/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ host_ids: selectedIds }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        deleted?: number;
      };
      if (!response.ok) {
        throw new Error(body.error ?? body.message ?? "Could not remove selected devices");
      }
      const count = typeof body.deleted === "number" ? body.deleted : selectedIds.length;
      toast.success(
        ar
          ? `تم حذف ${count} جهاز`
          : `Removed ${count} device(s)`,
      );
      setDeleteDialogOpen(false);
      setSelectedIds([]);
      await loadOverview(true);
      refreshWorkspace();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Bulk removal failed");
    } finally {
      setDeletingBatch(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>{ar ? "إجمالي الأجهزة" : "Fleet devices"}</CardDescription>
            <CardTitle className="flex items-center justify-between text-2xl tabular-nums">
              <span>{summary ? summary.total : "—"}</span>
              <Server className="size-4 text-muted-foreground" />
            </CardTitle>
          </CardHeader>
          <CardContent className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
            {summary ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`size-2 rounded-full ${
                      summary.online > 0 ? "bg-[#10a37f]" : "bg-muted-foreground/40"
                    }`}
                  />
                  {summary.online} {ar ? "متصل" : "online"}
                </span>
                <span>·</span>
                <span>
                  {summary.offline} {ar ? "غير متصل" : "offline"}
                </span>
              </>
            ) : (
              "—"
            )}
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>{ar ? "متوسط المعالج (CPU)" : "Average CPU"}</CardDescription>
            <CardTitle className="flex items-center justify-between text-2xl tabular-nums">
              <span>{formatPct(summary?.avg_cpu)}</span>
              <Cpu className="size-4 text-muted-foreground" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Progress value={summary?.avg_cpu ?? 0} className="h-1.5" />
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>{ar ? "متوسط الذاكرة (RAM)" : "Average memory"}</CardDescription>
            <CardTitle className="flex items-center justify-between text-2xl tabular-nums">
              <span>{formatPct(summary?.avg_memory)}</span>
              <MemoryStick className="size-4 text-muted-foreground" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Progress value={summary?.avg_memory ?? 0} className="h-1.5" />
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>
              {ar ? "متوسط القرص / التنبيهات" : "Average disk / alerts"}
            </CardDescription>
            <CardTitle className="flex items-center justify-between text-2xl tabular-nums">
              <span>{formatPct(summary?.avg_disk)}</span>
              <HardDrive className="size-4 text-muted-foreground" />
            </CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">{ar ? "تنبيهات نشطة" : "Active alerts"}</span>
            <Link
              href={workspaceRouteBySection.alerts}
              className={`font-mono font-medium tabular-nums underline-offset-4 hover:underline ${
                (summary?.active_alerts ?? 0) > 0 ? "text-destructive" : "text-foreground"
              }`}
            >
              {summary?.active_alerts ?? 0}
            </Link>
          </CardContent>
        </Card>
      </div>

      {!loading && !error && summary && summary.total === 0 ? (
        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="gap-3 border-b border-border/70 pb-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="text-lg font-semibold">
                  {ar ? "أكمل إعداد مساحة العمل" : "Get your workspace ready"}
                </CardTitle>
                <CardDescription>
                  {ar
                    ? "تُحدّث هذه الخطوات تلقائياً من الحالة الفعلية لأجهزتك وتنبيهاتك وبوابة MCP."
                    : "Steps update live from your enrolled devices, webhook alerts, and MCP gateway state."}
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {ar
                    ? `${completedStepsCount} من ${onboardingSteps.length} مكتملة`
                    : `${completedStepsCount} of ${onboardingSteps.length} completed`}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-10 sm:min-h-9"
                  disabled={checklist.loading || refreshing}
                  onClick={() => {
                    void loadOverview(true);
                    void loadChecklistStatus();
                  }}
                >
                  <RefreshCw
                    className={`size-3.5 ${checklist.loading || refreshing ? "animate-spin" : ""}`}
                    data-icon="inline-start"
                  />
                  {ar ? "تحديث الحالة" : "Refresh status"}
                </Button>
                <Link
                  href={workspaceRouteBySection.connect}
                  className={buttonVariants({
                    variant: "default",
                    size: "sm",
                    className: "min-h-10 sm:min-h-9",
                  })}
                >
                  <Plus className="size-3.5" data-icon="inline-start" />
                  {ar ? "إضافة جهاز" : "Add device"}
                </Link>
              </div>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-[#10a37f] transition-all duration-300"
                style={{ width: `${onboardingProgressPct}%` }}
              />
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-border/70 p-0">
            {onboardingSteps.map((step, index) => {
              const expanded = expandedStepId === step.id;
              return (
                <div key={step.id} className="px-4 py-1 sm:px-6">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setExpandedStepId(expanded ? "" : step.id)}
                    className="flex min-h-12 w-full items-center justify-between gap-3 py-3 text-start transition-colors hover:text-foreground"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`grid size-6 shrink-0 place-items-center rounded-full border text-xs ${
                          step.done
                            ? "border-[#10a37f]/30 bg-[#10a37f]/12 text-[#10a37f]"
                            : "border-border bg-background text-muted-foreground"
                        }`}
                      >
                        {step.done ? (
                          <Check className="size-3.5" strokeWidth={2.5} />
                        ) : (
                          <Circle className="size-2.5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-muted-foreground">
                            0{index + 1}
                          </span>
                          <span
                            className={`text-sm font-medium ${
                              step.done ? "text-muted-foreground" : "text-foreground"
                            }`}
                          >
                            {step.title}
                          </span>
                        </div>
                      </div>
                    </div>
                    <ChevronDown
                      className={`size-4 shrink-0 text-muted-foreground transition-transform ${
                        expanded ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {expanded && (
                    <div className="pb-4 ps-9 pe-2">
                      <p className="text-sm leading-relaxed text-muted-foreground">
                        {step.summary}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Link
                          href={step.primaryHref}
                          className={buttonVariants({
                            variant: step.done ? "outline" : "default",
                            size: "sm",
                            className: "min-h-10 sm:min-h-9",
                          })}
                        >
                          {step.id === "webhooks" && (
                            <BellRing className="size-3.5" data-icon="inline-start" />
                          )}
                          {step.id === "mcp" && (
                            <Bot className="size-3.5" data-icon="inline-start" />
                          )}
                          {step.primaryLabel}
                          <ArrowRight
                            className={`size-3.5 ${ar ? "rotate-180" : ""}`}
                            data-icon="inline-end"
                          />
                        </Link>
                        {step.secondaryHref && step.secondaryLabel && (
                          <Link
                            href={step.secondaryHref}
                            className={buttonVariants({
                              variant: "outline",
                              size: "sm",
                              className: "min-h-10 sm:min-h-9",
                            })}
                          >
                            {step.secondaryLabel}
                          </Link>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardContent className="grid grid-cols-2 gap-2 pt-5 sm:flex sm:flex-wrap sm:items-center">
              <div className="relative col-span-2 sm:min-w-52 sm:flex-1">
                <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={
                    ar ? "ابحث بالاسم أو المضيف أو الوسم…" : "Filter by name, hostname, or tag…"
                  }
                  className="min-h-10 ps-9 sm:min-h-9"
                />
              </div>

              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v ?? ALL_FILTER)}>
                <SelectTrigger className="min-h-10 w-full sm:min-h-9 sm:w-36">
                  <SelectValue>
                    {statusFilter === ALL_FILTER
                      ? ar
                        ? "كل الحالات"
                        : "All statuses"
                      : statusFilter === "online"
                        ? ar
                          ? "متصل"
                          : "Online"
                        : statusFilter === "offline"
                          ? ar
                            ? "غير متصل"
                            : "Offline"
                          : ar
                            ? "بها تنبيهات"
                            : "With alerts"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_FILTER}>{ar ? "كل الحالات" : "All statuses"}</SelectItem>
                  <SelectItem value="online">{ar ? "متصل" : "Online"}</SelectItem>
                  <SelectItem value="offline">{ar ? "غير متصل" : "Offline"}</SelectItem>
                  <SelectItem value="alerts">{ar ? "بها تنبيهات" : "With alerts"}</SelectItem>
                </SelectContent>
              </Select>

              <Select value={folderFilter} onValueChange={(v) => setFolderFilter(v ?? ALL_FILTER)}>
                <SelectTrigger className="min-h-10 w-full sm:min-h-9 sm:w-40">
                  <SelectValue>
                    {folderFilter === ALL_FILTER
                      ? ar
                        ? "كل المجلدات"
                        : "All folders"
                      : folderFilter === NO_FOLDER
                        ? ar
                          ? "بدون مجلد"
                          : "Unfiled"
                        : hostFolders.find((f) => f.id === folderFilter)?.name ?? folderFilter}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_FILTER}>{ar ? "كل المجلدات" : "All folders"}</SelectItem>
                  <SelectItem value={NO_FOLDER}>{ar ? "بدون مجلد" : "Unfiled"}</SelectItem>
                  {hostFolders.map((folder) => (
                    <SelectItem key={folder.id} value={folder.id}>
                      {folder.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {allTags.length > 0 && (
                <Select value={tagFilter} onValueChange={(v) => setTagFilter(v ?? ALL_FILTER)}>
                  <SelectTrigger className="min-h-10 w-full sm:min-h-9 sm:w-36">
                    <SelectValue>
                      {tagFilter === ALL_FILTER ? (ar ? "كل الوسوم" : "All tags") : tagFilter}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_FILTER}>{ar ? "كل الوسوم" : "All tags"}</SelectItem>
                    {allTags.map((tag) => (
                      <SelectItem key={tag} value={tag}>
                        {tag}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <Select
                value={refreshInterval}
                onValueChange={(v) => setRefreshInterval(v ?? "0")}
              >
                <SelectTrigger className="min-h-10 w-full sm:min-h-9 sm:w-36">
                  <SelectValue>
                    {refreshInterval === "0"
                      ? ar
                        ? "تحديث: يدوي"
                        : "Auto: Off"
                      : refreshInterval === "15"
                        ? ar
                          ? "كل 15 ثانية"
                          : "Every 15s"
                        : ar
                          ? "كل 30 ثانية"
                          : "Every 30s"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">{ar ? "تحديث: يدوي" : "Auto: Off"}</SelectItem>
                  <SelectItem value="15">{ar ? "كل 15 ثانية" : "Every 15s"}</SelectItem>
                  <SelectItem value="30">{ar ? "كل 30 ثانية" : "Every 30s"}</SelectItem>
                </SelectContent>
              </Select>

              <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-10 flex-1 sm:min-h-9 sm:flex-initial"
                  disabled={filteredDevices.length === 0}
                  onClick={toggleSelectAllFiltered}
                >
                  <CheckSquare className="size-4" data-icon="inline-start" />
                  {allFilteredSelected
                    ? ar
                      ? "إلغاء تحديد الكل"
                      : "Deselect filtered"
                    : ar
                      ? "تحديد الكل"
                      : "Select filtered"}
                </Button>

                <Button
                  variant="outline"
                  size="icon"
                  className="min-h-10 min-w-10 sm:min-h-9 sm:min-w-9"
                  disabled={refreshing}
                  onClick={() => void loadOverview(true)}
                  aria-label={ar ? "تحديث الأسطول" : "Refresh fleet"}
                >
                  <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
                </Button>
              </div>
            </CardContent>
          </Card>

          {selectedIds.length > 0 && (
            <Card className="rounded-2xl border-foreground/25 bg-muted/40 shadow-none">
              <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="flex items-center gap-2 text-sm font-medium tabular-nums">
                  <span className="inline-flex size-6 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background">
                    {selectedIds.length}
                  </span>
                  <span>{ar ? "أجهزة محددة" : "device(s) selected"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    className="min-h-10 sm:min-h-9"
                    onClick={() => void openRunDialog()}
                  >
                    <Play className="size-3.5" data-icon="inline-start" />
                    {ar ? "تشغيل أمر أو قالب" : "Run command / template"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-10 sm:min-h-9"
                    onClick={openOrgDialog}
                  >
                    <Folder className="size-3.5" data-icon="inline-start" />
                    {ar ? "تعيين مجلد / وسوم" : "Assign folder / tags"}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    className="min-h-10 sm:min-h-9"
                    onClick={() => setDeleteDialogOpen(true)}
                  >
                    <Trash2 className="size-3.5" data-icon="inline-start" />
                    {ar ? "حذف المحددة" : "Remove selected"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="min-h-10 sm:min-h-9"
                    onClick={() => setSelectedIds([])}
                  >
                    <X className="size-3.5" data-icon="inline-start" />
                    {ar ? "مسح التحديد" : "Clear"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {loading ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 3 }).map((_, idx) => (
                <Skeleton key={idx} className="h-56 w-full rounded-2xl" />
              ))}
            </div>
          ) : error && !data ? (
            <Card className="rounded-2xl border-border bg-card shadow-none">
              <CardContent className="py-8 text-center text-sm text-destructive">
                {error}
              </CardContent>
            </Card>
          ) : filteredDevices.length === 0 ? (
            <Empty className="rounded-2xl border border-dashed py-12">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Server />
                </EmptyMedia>
                <EmptyTitle>{ar ? "لا توجد أجهزة مطابقة" : "No matching devices"}</EmptyTitle>
                <EmptyDescription>
                  {ar
                    ? "عدّل عوامل التصفية أعلاه أو أضف جهازاً جديداً عبر Connector Agent."
                    : "Adjust your filters above or enroll another device with Connector Agent."}
                </EmptyDescription>
              </EmptyHeader>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter(ALL_FILTER);
                    setFolderFilter(ALL_FILTER);
                    setTagFilter(ALL_FILTER);
                  }}
                >
                  {ar ? "إعادة ضبط التصفية" : "Reset filters"}
                </Button>
                <Link
                  href={workspaceRouteBySection.connect}
                  className={buttonVariants({ variant: "default", size: "sm" })}
                >
                  {ar ? "إضافة جهاز عبر Agent" : "Add device with Agent"}
                </Link>
              </div>
            </Empty>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filteredDevices.map((device) => {
                const folderName = device.folder_id
                  ? folderNameById.get(device.folder_id)
                  : undefined;
                const metadataItems = [
                  device.agent_version ? `v${device.agent_version}` : null,
                  folderName ?? null,
                  ...device.tags.slice(0, 3),
                ].filter((item): item is string => Boolean(item));

                return (
                  <Card
                    key={device.id}
                    className={`flex flex-col rounded-2xl border-border bg-card shadow-none transition-colors ${
                      selectedSet.has(device.id)
                        ? "border-foreground/50 ring-1 ring-foreground/20"
                        : ""
                    }`}
                  >
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <Checkbox
                            className="mt-1"
                            checked={selectedSet.has(device.id)}
                            onCheckedChange={() => toggleSelected(device.id)}
                            aria-label={ar ? `تحديد ${device.name}` : `Select ${device.name}`}
                          />
                          <div className="min-w-0">
                            <CardTitle className="truncate text-base font-semibold">
                              {device.name}
                            </CardTitle>
                            <CardDescription className="truncate font-mono text-xs">
                              {device.hostname}
                            </CardDescription>
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                          <span
                            className={`size-2 rounded-full ${
                              device.agent_online ? "bg-[#10a37f]" : "bg-muted-foreground/40"
                            }`}
                          />
                          <span className={device.agent_online ? "text-foreground" : ""}>
                            {device.agent_online
                              ? ar
                                ? "متصل"
                                : "Online"
                              : ar
                                ? "غير متصل"
                                : "Offline"}
                          </span>
                        </span>
                      </div>

                      {(metadataItems.length > 0 || device.active_alerts > 0) && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-[11px] text-muted-foreground">
                          {device.active_alerts > 0 && (
                            <span className="inline-flex items-center gap-1 font-medium text-destructive">
                              <AlertTriangle className="size-3" />
                              {device.active_alerts} {ar ? "تنبيه" : "alert(s)"}
                            </span>
                          )}
                          {metadataItems.map((meta, idx) => (
                            <span key={`${meta}-${idx}`} className="font-mono">
                              {(idx > 0 || device.active_alerts > 0) && "· "}
                              {meta}
                            </span>
                          ))}
                        </div>
                      )}
                    </CardHeader>

                    <CardContent className="flex flex-1 flex-col justify-between space-y-4">
                      {device.metrics ? (
                        <div className="space-y-2.5">
                          <MetricBar label="CPU" value={device.metrics.cpu_percent} icon={Cpu} />
                          <MetricBar
                            label="Memory"
                            value={device.metrics.memory_percent}
                            icon={MemoryStick}
                          />
                          <MetricBar label="Disk" value={device.metrics.disk_percent} icon={HardDrive} />
                          <div className="flex items-center justify-between pt-1 text-[11px] text-muted-foreground tabular-nums">
                            <span>
                              {ar ? "الحمل (1م): " : "Load 1m: "}
                              {device.metrics.load_1m !== null ? device.metrics.load_1m : "—"}
                            </span>
                            <span>
                              {device.collected_at
                                ? new Date(device.collected_at).toLocaleTimeString(
                                    ar ? "ar-EG" : "en-US",
                                  )
                                : "—"}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
                          {ar
                            ? "لا توجد قياسات مسجلة لهذا الجهاز بعد."
                            : "No telemetry collected for this device yet."}
                        </div>
                      )}

                      <div className="space-y-2.5 border-t border-border/70 pt-3">
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {device.agent_last_seen_at
                            ? `${ar ? "آخر اتصال: " : "Last seen: "}${new Date(
                                device.agent_last_seen_at,
                              ).toLocaleString(ar ? "ar-EG" : "en-US")}`
                            : ar
                              ? "لم يُسجل نبض اتصال"
                              : "No heartbeat recorded"}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          <Link
                            href={`${workspaceRouteBySection.device}?host=${encodeURIComponent(
                              device.id,
                            )}`}
                            onClick={() => setPreferredDeviceHost(device.id)}
                            className={buttonVariants({
                              variant: "outline",
                              size: "sm",
                              className: "min-h-10 sm:min-h-8",
                            })}
                          >
                            <Activity className="size-3.5" data-icon="inline-start" />
                            {ar ? "التفاصيل" : "Overview"}
                          </Link>
                          <Link
                            href={`${workspaceRouteBySection.control}?host=${encodeURIComponent(
                              device.id,
                            )}`}
                            onClick={() => setPreferredDeviceHost(device.id)}
                            className={buttonVariants({
                              variant: "outline",
                              size: "sm",
                              className: "min-h-10 sm:min-h-8",
                            })}
                          >
                            <SlidersHorizontal className="size-3.5" data-icon="inline-start" />
                            {ar ? "التحكم" : "Control"}
                          </Link>
                          <Link
                            href={`${workspaceRouteBySection.jobs}?host=${encodeURIComponent(
                              device.id,
                            )}`}
                            onClick={() => setPreferredDeviceHost(device.id)}
                            className={buttonVariants({
                              variant: "outline",
                              size: "sm",
                              className: "min-h-10 sm:min-h-8",
                            })}
                          >
                            <TerminalSquare className="size-3.5" data-icon="inline-start" />
                            {ar ? "المهام" : "Jobs"}
                          </Link>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      <Dialog open={runDialogOpen} onOpenChange={setRunDialogOpen}>
        <DialogContent
          dir={ar ? "rtl" : "ltr"}
          className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-lg"
        >
          <DialogHeader>
            <DialogTitle>
              {ar ? "تشغيل أمر على الأجهزة المحددة" : "Run command on selected devices"}
            </DialogTitle>
            <DialogDescription>
              {ar
                ? `سيتم إرسال الأمر إلى ${selectedIds.length} جهاز عبر Connector Agent.`
                : `Dispatch a command or saved template to ${selectedIds.length} selected device(s).`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{ar ? "قالب محفوظ (اختياري)" : "Saved template (optional)"}</Label>
              <Select
                value={selectedTemplateId}
                onValueChange={(value) => handleTemplatePick(value ?? CUSTOM_TEMPLATE)}
              >
                <SelectTrigger className="min-h-10 sm:min-h-9">
                  <SelectValue>
                    {selectedTemplateId === CUSTOM_TEMPLATE
                      ? ar
                        ? "أمر مخصص"
                        : "Custom command"
                      : templates.find((tpl) => tpl.id === selectedTemplateId)?.name ??
                        (ar ? "أمر مخصص" : "Custom command")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={CUSTOM_TEMPLATE}>
                    {ar ? "أمر مخصص" : "Custom command"}
                  </SelectItem>
                  {templates.map((tpl) => (
                    <SelectItem key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fleet-batch-cmd">{ar ? "الأمر" : "Command"}</Label>
              <Textarea
                id="fleet-batch-cmd"
                rows={4}
                dir="ltr"
                value={batchCommand}
                onChange={(event) => setBatchCommand(event.target.value)}
                placeholder="df -h && uptime"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label>{ar ? "البيئة" : "Environment"}</Label>
              <Select
                value={batchEnv}
                onValueChange={(value) =>
                  setBatchEnv((value as "development" | "staging" | "production") ?? "development")
                }
              >
                <SelectTrigger className="min-h-10 sm:min-h-9">
                  <SelectValue>{batchEnv}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="development">development</SelectItem>
                  <SelectItem value="staging">staging</SelectItem>
                  <SelectItem value="production">production</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRunDialogOpen(false)}
              disabled={runningBatch}
            >
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={runningBatch || !batchCommand.trim()}
              onClick={() => void submitBatchJob()}
            >
              <Play className="size-3.5" data-icon="inline-start" />
              {runningBatch ? (ar ? "جارٍ التنفيذ…" : "Running…") : ar ? "تشغيل الدفعة" : "Run batch"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={orgDialogOpen} onOpenChange={setOrgDialogOpen}>
        <DialogContent
          dir={ar ? "rtl" : "ltr"}
          className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-lg"
        >
          <DialogHeader>
            <DialogTitle>
              {ar ? "تنظيم الأجهزة المحددة" : "Assign folder & tags"}
            </DialogTitle>
            <DialogDescription>
              {ar
                ? `تحديث المجلد والوسوم لـ ${selectedIds.length} جهاز دفعة واحدة.`
                : `Update folder placement and tags across ${selectedIds.length} selected device(s).`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{ar ? "المجلد" : "Folder"}</Label>
              <Select value={bulkFolder} onValueChange={(value) => setBulkFolder(value ?? KEEP_FOLDER)}>
                <SelectTrigger className="min-h-10 sm:min-h-9">
                  <SelectValue>
                    {bulkFolder === KEEP_FOLDER
                      ? ar
                        ? "الإبقاء على المجلد الحالي"
                        : "Keep unchanged"
                      : bulkFolder === NO_FOLDER
                        ? ar
                          ? "بدون مجلد"
                          : "Unfiled"
                        : hostFolders.find((f) => f.id === bulkFolder)?.name ?? bulkFolder}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={KEEP_FOLDER}>
                    {ar ? "الإبقاء على المجلد الحالي" : "Keep unchanged"}
                  </SelectItem>
                  <SelectItem value={NO_FOLDER}>{ar ? "بدون مجلد" : "Unfiled"}</SelectItem>
                  {hostFolders.map((folder) => (
                    <SelectItem key={folder.id} value={folder.id}>
                      {folder.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>{ar ? "وضع تحديث الوسوم" : "Tags update mode"}</Label>
                <Select
                  value={bulkTagsMode}
                  onValueChange={(value) =>
                    setBulkTagsMode((value as "add" | "replace" | "remove") ?? "add")
                  }
                >
                  <SelectTrigger className="min-h-10 sm:min-h-9">
                    <SelectValue>
                      {bulkTagsMode === "add"
                        ? ar
                          ? "إضافة إلى الحالية"
                          : "Add to existing"
                        : bulkTagsMode === "replace"
                          ? ar
                            ? "استبدال الكل"
                            : "Replace all"
                          : ar
                            ? "إزالة المحددة"
                            : "Remove listed"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="add">{ar ? "إضافة إلى الحالية" : "Add to existing"}</SelectItem>
                    <SelectItem value="replace">{ar ? "استبدال الكل" : "Replace all"}</SelectItem>
                    <SelectItem value="remove">{ar ? "إزالة المحددة" : "Remove listed"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fleet-bulk-tags">
                  {ar ? "الوسوم (مفصولة بفاصلة)" : "Tags (comma-separated)"}
                </Label>
                <Input
                  id="fleet-bulk-tags"
                  dir="ltr"
                  value={bulkTagsText}
                  onChange={(event) => setBulkTagsText(event.target.value)}
                  placeholder="prod, eu-west"
                  className="min-h-10 font-mono text-xs sm:min-h-9"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOrgDialogOpen(false)}
              disabled={savingOrg}
            >
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              type="button"
              disabled={savingOrg}
              onClick={() => void submitBulkOrganization()}
            >
              {savingOrg ? (ar ? "جارٍ الحفظ…" : "Saving…") : ar ? "تطبيق التغييرات" : "Apply changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmActionDialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          if (!deletingBatch) setDeleteDialogOpen(open);
        }}
        title={
          ar
            ? `حذف ${selectedIds.length} جهاز؟`
            : `Remove ${selectedIds.length} selected device(s)?`
        }
        description={(() => {
          const names = (data?.devices ?? [])
            .filter((device) => selectedSet.has(device.id))
            .map((device) => device.name);
          const preview = names.slice(0, 3).join(", ");
          const extra = names.length > 3 ? (ar ? ` و${names.length - 3} أخرى` : ` and ${names.length - 3} more`) : "";
          const label = preview ? ` (${preview}${extra})` : "";
          return ar
            ? `سيتم حذف الأجهزة المحددة${label} نهائياً وإزالة بيانات الاتصال واعتمادات Agent وسجل القياسات المرتبط بها.`
            : `This permanently removes the selected device(s)${label}, including saved connection credentials, Agent enrollments, and telemetry history.`;
        })()}
        cancelLabel={ar ? "إلغاء" : "Cancel"}
        confirmLabel={
          deletingBatch
            ? ar
              ? "جارٍ الحذف…"
              : "Removing…"
            : ar
              ? "حذف الأجهزة"
              : "Remove devices"
        }
        busy={deletingBatch}
        onConfirm={() => void submitBulkDelete()}
      />
    </div>
  );
}
