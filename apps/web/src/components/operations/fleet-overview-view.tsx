"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckSquare,
  Cpu,
  Folder,
  HardDrive,
  MemoryStick,
  Play,
  RefreshCw,
  Search,
  Server,
  Tag,
  Terminal,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useWorkspace } from "@/components/workspace-context";
import { Badge } from "@/components/ui/badge";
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
  const numeric = typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, 0), 100) : null;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Icon className="size-3.5" />
          {label}
        </span>
        <span className="font-mono font-medium tabular-nums">{formatPct(value)}</span>
      </div>
      <Progress value={numeric ?? 0} className="h-1.5" />
    </div>
  );
}

export function FleetOverviewView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { hostFolders, setPreferredDeviceHost, refreshWorkspace } = useWorkspace();

  const [data, setData] = useState<FleetOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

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
  const [batchEnv, setBatchEnv] = useState<"development" | "staging" | "production">("development");
  const [runningBatch, setRunningBatch] = useState(false);

  const [orgDialogOpen, setOrgDialogOpen] = useState(false);
  const [bulkFolder, setBulkFolder] = useState(KEEP_FOLDER);
  const [bulkTagsText, setBulkTagsText] = useState("");
  const [bulkTagsMode, setBulkTagsMode] = useState<"add" | "replace" | "remove">("add");
  const [savingOrg, setSavingOrg] = useState(false);

  const folderNameById = useMemo(
    () => new Map(hostFolders.map((folder) => [folder.id, folder.name])),
    [hostFolders],
  );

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
      if (folderFilter !== ALL_FILTER && folderFilter !== NO_FOLDER && device.folder_id !== folderFilter) {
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
    filteredDevices.length > 0 && filteredDevices.every((device) => selectedSet.has(device.id));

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

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>{ar ? "إجمالي الأجهزة" : "Fleet devices"}</CardDescription>
            <CardTitle className="flex items-center justify-between text-2xl tabular-nums">
              <span>{summary ? summary.total : "—"}</span>
              <Server className="size-4 text-muted-foreground" />
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            {summary
              ? ar
                ? `${summary.online} متصل · ${summary.offline} غير متصل`
                : `${summary.online} online · ${summary.offline} offline`
              : "—"}
          </CardContent>
        </Card>

        <Card className="shadow-none">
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

        <Card className="shadow-none">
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

        <Card className="shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>{ar ? "متوسط القرص / التنبيهات" : "Average disk / alerts"}</CardDescription>
            <CardTitle className="flex items-center justify-between text-2xl tabular-nums">
              <span>{formatPct(summary?.avg_disk)}</span>
              <HardDrive className="size-4 text-muted-foreground" />
            </CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">{ar ? "تنبيهات نشطة" : "Active alerts"}</span>
            <Badge variant={(summary?.active_alerts ?? 0) > 0 ? "destructive" : "secondary"}>
              {summary?.active_alerts ?? 0}
            </Badge>
          </CardContent>
        </Card>
      </div>

      <Card className="shadow-none">
        <CardContent className="grid grid-cols-2 gap-2 pt-5 sm:flex sm:flex-wrap sm:items-center">
          <div className="relative col-span-2 sm:min-w-52 sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={ar ? "ابحث بالاسم أو المضيف أو الوسم…" : "Filter by name, hostname, or tag…"}
              className="ps-9"
            />
          </div>

          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v ?? ALL_FILTER)}>
            <SelectTrigger className="w-full sm:w-36">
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
            <SelectTrigger className="w-full sm:w-40">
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
              <SelectTrigger className="w-full sm:w-36">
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

          <Select value={refreshInterval} onValueChange={(v) => setRefreshInterval(v ?? "0")}>
            <SelectTrigger className="w-full sm:w-36">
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
              className="flex-1 sm:flex-initial"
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
        <Card className="border-primary/40 bg-primary/5 shadow-none">
          <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="flex items-center gap-2 text-sm font-medium tabular-nums">
              <Badge variant="default">{selectedIds.length}</Badge>
              <span>{ar ? "أجهزة محددة" : "device(s) selected"}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => void openRunDialog()}>
                <Play className="size-3.5" data-icon="inline-start" />
                {ar ? "تشغيل أمر أو قالب" : "Run command / template"}
              </Button>
              <Button size="sm" variant="outline" onClick={openOrgDialog}>
                <Folder className="size-3.5" data-icon="inline-start" />
                {ar ? "تعيين مجلد / وسوم" : "Assign folder / tags"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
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
            <Skeleton key={idx} className="h-56 w-full rounded-xl" />
          ))}
        </div>
      ) : error && !data ? (
        <Card className="shadow-none">
          <CardContent className="py-8 text-center text-sm text-destructive">
            {error}
          </CardContent>
        </Card>
      ) : filteredDevices.length === 0 ? (
        <Empty className="border border-dashed py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Server />
            </EmptyMedia>
            <EmptyTitle>{ar ? "لا توجد أجهزة مطابقة" : "No matching devices"}</EmptyTitle>
            <EmptyDescription>
              {ar
                ? "أضف جهازاً عبر Connector Agent أو عدّل عوامل التصفية أعلاه."
                : "Enroll a device with Connector Agent or adjust your filters above."}
            </EmptyDescription>
          </EmptyHeader>
          <Link
            href={workspaceRouteBySection.connect}
            className={buttonVariants({ variant: "default", size: "sm" })}
          >
            {ar ? "إضافة جهاز عبر Agent" : "Add device with Agent"}
          </Link>
        </Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filteredDevices.map((device) => {
            const folderName = device.folder_id ? folderNameById.get(device.folder_id) : undefined;
            return (
              <Card
                key={device.id}
                className={`flex flex-col shadow-none transition-colors ${
                  selectedSet.has(device.id) ? "border-primary ring-1 ring-primary/30" : ""
                }`}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Checkbox
                        className="mt-0.5"
                        checked={selectedSet.has(device.id)}
                        onCheckedChange={() => toggleSelected(device.id)}
                        aria-label={ar ? `تحديد ${device.name}` : `Select ${device.name}`}
                      />
                      <div className="min-w-0">
                        <CardTitle className="truncate text-base">{device.name}</CardTitle>
                        <CardDescription className="truncate font-mono text-xs">
                          {device.hostname}
                        </CardDescription>
                      </div>
                    </div>
                    <Badge
                      variant={device.agent_online ? "default" : "secondary"}
                      className="shrink-0 gap-1"
                    >
                      {device.agent_online ? (
                        <Wifi className="size-3" />
                      ) : (
                        <WifiOff className="size-3" />
                      )}
                      {device.agent_online
                        ? ar
                          ? "متصل"
                          : "Online"
                        : ar
                          ? "غير متصل"
                          : "Offline"}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {device.agent_version && (
                      <Badge variant="outline" className="font-mono text-[10px]">
                        v{device.agent_version}
                      </Badge>
                    )}
                    {folderName && (
                      <Badge variant="outline" className="gap-1 text-[10px]">
                        <Folder className="size-2.5" />
                        {folderName}
                      </Badge>
                    )}
                    {device.active_alerts > 0 && (
                      <Badge variant="destructive" className="gap-1 text-[10px]">
                        <AlertTriangle className="size-2.5" />
                        {device.active_alerts} {ar ? "تنبيه" : "alert(s)"}
                      </Badge>
                    )}
                    {device.tags.slice(0, 3).map((tag) => (
                      <Badge key={tag} variant="secondary" className="gap-1 font-mono text-[10px]">
                        <Tag className="size-2.5" />
                        {tag}
                      </Badge>
                    ))}
                  </div>
                </CardHeader>

                <CardContent className="flex flex-1 flex-col justify-between space-y-4">
                  {device.metrics ? (
                    <div className="space-y-2.5">
                      <MetricBar label="CPU" value={device.metrics.cpu_percent} icon={Cpu} />
                      <MetricBar label="Memory" value={device.metrics.memory_percent} icon={MemoryStick} />
                      <MetricBar label="Disk" value={device.metrics.disk_percent} icon={HardDrive} />
                      <div className="flex items-center justify-between pt-1 text-[11px] text-muted-foreground tabular-nums">
                        <span>
                          {ar ? "الحمل (1م): " : "Load 1m: "}
                          {device.metrics.load_1m !== null ? device.metrics.load_1m : "—"}
                        </span>
                        <span>
                          {device.collected_at
                            ? new Date(device.collected_at).toLocaleTimeString(ar ? "ar-EG" : "en-US")
                            : "—"}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                      {ar
                        ? "لا توجد قياسات مسجلة لهذا الجهاز بعد."
                        : "No telemetry collected for this device yet."}
                    </div>
                  )}

                  <div className="space-y-2 border-t pt-3">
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
                        href={`${workspaceRouteBySection.device}?host=${encodeURIComponent(device.id)}`}
                        onClick={() => setPreferredDeviceHost(device.id)}
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        <Activity className="size-3.5" data-icon="inline-start" />
                        {ar ? "التفاصيل" : "Overview"}
                      </Link>
                      <Link
                        href={`${workspaceRouteBySection.terminal}?host=${encodeURIComponent(device.id)}`}
                        onClick={() => setPreferredDeviceHost(device.id)}
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        <Terminal className="size-3.5" data-icon="inline-start" />
                        {ar ? "الطرفية" : "Terminal"}
                      </Link>
                      <Link
                        href={`${workspaceRouteBySection.files}?host=${encodeURIComponent(device.id)}`}
                        onClick={() => setPreferredDeviceHost(device.id)}
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        <Folder className="size-3.5" data-icon="inline-start" />
                        {ar ? "الملفات" : "Files"}
                      </Link>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={runDialogOpen} onOpenChange={setRunDialogOpen}>
        <DialogContent dir={ar ? "rtl" : "ltr"} className="sm:max-w-lg">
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
                <SelectTrigger>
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
                <SelectTrigger>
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
              {runningBatch ? (ar ? "جارٍ التنفيذ…" : "Running…") : (ar ? "تشغيل الدفعة" : "Run batch")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={orgDialogOpen} onOpenChange={setOrgDialogOpen}>
        <DialogContent dir={ar ? "rtl" : "ltr"} className="sm:max-w-lg">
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
                <SelectTrigger>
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
                  <SelectTrigger>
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
                <Label htmlFor="fleet-bulk-tags">{ar ? "الوسوم (مفصولة بفاصلة)" : "Tags (comma-separated)"}</Label>
                <Input
                  id="fleet-bulk-tags"
                  dir="ltr"
                  value={bulkTagsText}
                  onChange={(event) => setBulkTagsText(event.target.value)}
                  placeholder="prod, eu-west"
                  className="font-mono text-xs"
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
              {savingOrg ? (ar ? "جارٍ الحفظ…" : "Saving…") : (ar ? "تطبيق التغييرات" : "Apply changes")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
