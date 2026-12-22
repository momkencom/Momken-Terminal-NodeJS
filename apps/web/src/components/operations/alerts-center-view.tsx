"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BellRing,
  CheckCheck,
  CheckCircle2,
  Download,
  RefreshCw,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useWorkspace } from "@/components/workspace-context";
import { useLocale } from "@/lib/preferences";
import { workspaceRouteBySection } from "@/lib/workspace-navigation";

type AlertRow = {
  id: number;
  host_id: string;
  host_name: string;
  key: string;
  metric: string;
  severity: string;
  value: number;
  threshold: number;
  message: string;
  status: "active" | "acknowledged" | "resolved";
  first_seen_at: string;
  last_seen_at: string;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  resolved_at: string | null;
};

type AlertsResponse = {
  summary: {
    total: number;
    active: number;
    acknowledged: number;
    resolved: number;
  };
  metrics: string[];
  hosts: Array<{ id: string; name: string }>;
  items: AlertRow[];
};

function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

function downloadAlertsCsv(rows: AlertRow[]) {
  const header = [
    "id",
    "status",
    "severity",
    "metric",
    "host_name",
    "value",
    "threshold",
    "message",
    "first_seen_at",
    "last_seen_at",
    "acknowledged_by",
    "acknowledged_at",
    "resolved_at",
  ];
  const lines = [
    header.map(csvCell).join(","),
    ...rows.map((row) =>
      [
        row.id,
        row.status,
        row.severity,
        row.metric,
        row.host_name,
        row.value,
        row.threshold,
        row.message,
        row.first_seen_at,
        row.last_seen_at,
        row.acknowledged_by ?? "",
        row.acknowledged_at ?? "",
        row.resolved_at ?? "",
      ]
        .map(csvCell)
        .join(","),
    ),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `momken-alerts-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function AlertsCenterView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { setPreferredDeviceHost } = useWorkspace();

  const [data, setData] = useState<AlertsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [metricFilter, setMetricFilter] = useState("all");
  const [hostFilter, setHostFilter] = useState("all");

  const loadAlerts = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      try {
        const params = new URLSearchParams();
        if (search.trim()) params.set("q", search.trim());
        if (statusFilter !== "all") params.set("status", statusFilter);
        if (severityFilter !== "all") params.set("severity", severityFilter);
        if (metricFilter !== "all") params.set("metric", metricFilter);
        if (hostFilter !== "all") params.set("host_id", hostFilter);
        const response = await fetch(`/api/v1/alerts?${params.toString()}`, {
          cache: "no-store",
        });
        const body = (await response.json().catch(() => ({}))) as AlertsResponse & {
          error?: string;
          message?: string;
        };
        if (!response.ok) {
          throw new Error(body.error ?? body.message ?? "Could not load alerts");
        }
        setData(body);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not load alerts");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [search, statusFilter, severityFilter, metricFilter, hostFilter],
  );

  const [sseConnected, setSseConnected] = useState(false);
  const loadAlertsRef = useRef(loadAlerts);
  const sseRefreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    loadAlertsRef.current = loadAlerts;
  }, [loadAlerts]);

  useEffect(() => {
    void Promise.resolve().then(() => loadAlerts(false));
  }, [loadAlerts]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/v1/events/stream", {
      withCredentials: true,
    });

    const scheduleReload = () => {
      if (sseRefreshTimerRef.current !== null) return;
      sseRefreshTimerRef.current = window.setTimeout(() => {
        sseRefreshTimerRef.current = null;
        void loadAlertsRef.current(true);
      }, 250);
    };

    const onConnected = () => setSseConnected(true);
    const onError = () => setSseConnected(false);

    source.addEventListener("connected", onConnected);
    source.addEventListener("alert.updated", scheduleReload);
    source.addEventListener("error", onError);

    return () => {
      source.removeEventListener("connected", onConnected);
      source.removeEventListener("alert.updated", scheduleReload);
      source.removeEventListener("error", onError);
      source.close();
      setSseConnected(false);
      if (sseRefreshTimerRef.current !== null) {
        window.clearTimeout(sseRefreshTimerRef.current);
        sseRefreshTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (sseConnected) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadAlerts(true);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [loadAlerts, sseConnected]);

  async function mutateAlert(id: number, action: "acknowledge" | "resolve") {
    setBusyId(id);
    try {
      const response = await fetch(`/api/v1/alerts/${id}/${action}`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error ?? body.message ?? "Action failed");
      }
      toast.success(
        action === "acknowledge"
          ? ar
            ? "تم الإقرار بالتنبيه"
            : "Alert acknowledged"
          : ar
            ? "تم إغلاق التنبيه كمحلول"
            : "Alert marked resolved",
      );
      await loadAlerts(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  }

  const summary = data?.summary;
  const items = data?.items ?? [];

  function statusDotClass(alert: AlertRow) {
    if (alert.status === "resolved") return "bg-[#10a37f]";
    if (alert.status === "acknowledged") return "bg-amber-500";
    return alert.severity === "critical" ? "bg-destructive" : "bg-amber-500";
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>{ar ? "إجمالي التنبيهات" : "Total alerts"}</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{summary?.total ?? "—"}</CardTitle>
          </CardHeader>
        </Card>
        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>{ar ? "نشط" : "Active"}</CardDescription>
            <CardTitle className="text-2xl text-destructive tabular-nums">
              {summary?.active ?? "—"}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>{ar ? "تم الإقرار به" : "Acknowledged"}</CardDescription>
            <CardTitle className="text-2xl text-amber-600 tabular-nums dark:text-amber-400">
              {summary?.acknowledged ?? "—"}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="rounded-2xl border-border bg-card shadow-none">
          <CardHeader className="pb-2">
            <CardDescription>{ar ? "تم حله" : "Resolved"}</CardDescription>
            <CardTitle className="text-2xl text-[#10a37f] tabular-nums">
              {summary?.resolved ?? "—"}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card className="rounded-2xl border-border bg-card shadow-none">
        <CardContent className="grid grid-cols-2 gap-2 pt-5 sm:flex sm:flex-wrap sm:items-center">
          <div className="relative col-span-2 sm:min-w-52 sm:flex-1">
            <Search className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={ar ? "ابحث في التنبيهات…" : "Search alerts…"}
              className="ps-9"
            />
          </div>

          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v ?? "all")}>
            <SelectTrigger className="w-full sm:w-36">
              <SelectValue>
                {statusFilter === "all"
                  ? ar
                    ? "كل الحالات"
                    : "All statuses"
                  : statusFilter === "active"
                    ? ar
                      ? "نشط"
                      : "Active"
                    : statusFilter === "acknowledged"
                      ? ar
                        ? "مُقَر به"
                        : "Acknowledged"
                      : ar
                        ? "محلول"
                        : "Resolved"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{ar ? "كل الحالات" : "All statuses"}</SelectItem>
              <SelectItem value="active">{ar ? "نشط" : "Active"}</SelectItem>
              <SelectItem value="acknowledged">{ar ? "مُقَر به" : "Acknowledged"}</SelectItem>
              <SelectItem value="resolved">{ar ? "محلول" : "Resolved"}</SelectItem>
            </SelectContent>
          </Select>

          <Select value={severityFilter} onValueChange={(v) => setSeverityFilter(v ?? "all")}>
            <SelectTrigger className="w-full sm:w-32">
              <SelectValue>
                {severityFilter === "all"
                  ? ar
                    ? "كل الدرجات"
                    : "All severity"
                  : severityFilter === "critical"
                    ? ar
                      ? "حرج"
                      : "Critical"
                    : ar
                      ? "تحذير"
                      : "Warning"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{ar ? "كل الدرجات" : "All severity"}</SelectItem>
              <SelectItem value="critical">{ar ? "حرج" : "Critical"}</SelectItem>
              <SelectItem value="warning">{ar ? "تحذير" : "Warning"}</SelectItem>
            </SelectContent>
          </Select>

          <Select value={metricFilter} onValueChange={(v) => setMetricFilter(v ?? "all")}>
            <SelectTrigger className="w-full sm:w-36">
              <SelectValue>
                {metricFilter === "all" ? (ar ? "كل المقاييس" : "All metrics") : metricFilter}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{ar ? "كل المقاييس" : "All metrics"}</SelectItem>
              {(data?.metrics ?? []).map((metric) => (
                <SelectItem key={metric} value={metric}>
                  {metric}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={hostFilter} onValueChange={(v) => setHostFilter(v ?? "all")}>
            <SelectTrigger className="w-full sm:w-40">
              <SelectValue>
                {hostFilter === "all"
                  ? ar
                    ? "كل الأجهزة"
                    : "All devices"
                  : (data?.hosts ?? []).find((h) => h.id === hostFilter)?.name ?? hostFilter}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{ar ? "كل الأجهزة" : "All devices"}</SelectItem>
              {(data?.hosts ?? []).map((host) => (
                <SelectItem key={host.id} value={host.id}>
                  {host.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
            <Button
              variant="outline"
              size="sm"
              className="min-h-10 flex-1 sm:min-h-8 sm:flex-initial"
              disabled={items.length === 0}
              onClick={() => downloadAlertsCsv(items)}
            >
              <Download className="size-4" data-icon="inline-start" />
              {ar ? "تصدير CSV" : "Export CSV"}
            </Button>

            <Button
              variant="outline"
              size="icon"
              className="min-h-10 min-w-10 sm:min-h-8 sm:min-w-8"
              disabled={refreshing}
              onClick={() => void loadAlerts(true)}
              aria-label={ar ? "تحديث التنبيهات" : "Refresh alerts"}
            >
              <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-2xl border-border bg-card shadow-none">
        <CardHeader>
          <CardTitle className="text-base">
            {ar ? "سجل تنبيهات الأسطول" : "Fleet alerts"}
          </CardTitle>
          <CardDescription>
            {ar
              ? "تابع تنبيهات الموارد وانقطاع اتصال Connector Agent وأقرّ بها أو أغلقها."
              : "Review resource threshold and offline Agent alerts, acknowledge triage, or mark resolved."}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 sm:px-6 sm:pb-6">
          {loading ? (
            <div className="space-y-2 p-4 sm:p-0">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : items.length === 0 ? (
            <div className="p-4 sm:p-0">
              <Empty className="border border-dashed py-10">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <BellRing />
                  </EmptyMedia>
                  <EmptyTitle>{ar ? "لا توجد تنبيهات مطابقة" : "No matching alerts"}</EmptyTitle>
                  <EmptyDescription>
                    {ar
                      ? "جميع الأجهزة ضمن الحدود المسموح بها أو لا توجد نتائج مطابقة لعوامل التصفية."
                      : "All devices are healthy or no alert events match the active filters."}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </div>
          ) : (
            <>
              <div className="divide-y divide-border md:hidden">
                {items.map((alert) => (
                  <div key={alert.id} className="space-y-2.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          href={`${workspaceRouteBySection.device}?host=${encodeURIComponent(alert.host_id)}`}
                          onClick={() => setPreferredDeviceHost(alert.host_id)}
                          className="block truncate text-sm font-semibold text-foreground hover:underline"
                        >
                          {alert.host_name}
                        </Link>
                        <span className="font-mono text-xs text-muted-foreground">
                          {alert.metric} ·{" "}
                          {new Date(alert.last_seen_at).toLocaleString(ar ? "ar-EG" : "en-US")}
                        </span>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-foreground">
                        <span className={`size-1.5 rounded-full ${statusDotClass(alert)}`} />
                        {alert.status}
                      </span>
                    </div>
                    <p className="text-xs leading-5 text-foreground/90">{alert.message}</p>
                    {alert.acknowledged_by && (
                      <p className="text-[11px] text-muted-foreground">
                        {ar ? "أقرّ به: " : "Ack by: "}
                        {alert.acknowledged_by}
                      </p>
                    )}
                    {alert.status !== "resolved" && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {alert.status === "active" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="min-h-10 flex-1"
                            disabled={busyId === alert.id}
                            onClick={() => void mutateAlert(alert.id, "acknowledge")}
                          >
                            <CheckCheck className="size-3.5" data-icon="inline-start" />
                            {ar ? "إقرار" : "Ack"}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          className="min-h-10 flex-1"
                          disabled={busyId === alert.id}
                          onClick={() => void mutateAlert(alert.id, "resolve")}
                        >
                          <CheckCircle2 className="size-3.5" data-icon="inline-start" />
                          {ar ? "حل" : "Resolve"}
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
                      <TableHead>{ar ? "الحالة" : "Status"}</TableHead>
                      <TableHead>{ar ? "الجهاز" : "Device"}</TableHead>
                      <TableHead>{ar ? "المقياس" : "Metric"}</TableHead>
                      <TableHead>{ar ? "التفاصيل" : "Message"}</TableHead>
                      <TableHead>{ar ? "آخر ظهور" : "Last seen"}</TableHead>
                      <TableHead className="text-end">{ar ? "إجراءات" : "Actions"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((alert) => (
                      <TableRow key={alert.id}>
                        <TableCell>
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                            <span className={`size-1.5 rounded-full ${statusDotClass(alert)}`} />
                            {alert.status}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Link
                            href={`${workspaceRouteBySection.device}?host=${encodeURIComponent(alert.host_id)}`}
                            onClick={() => setPreferredDeviceHost(alert.host_id)}
                            className="font-medium hover:underline"
                          >
                            {alert.host_name}
                          </Link>
                        </TableCell>
                        <TableCell>
                          <span className="font-mono text-xs">{alert.metric}</span>
                        </TableCell>
                        <TableCell className="max-w-md text-xs">
                          <p>{alert.message}</p>
                          {alert.acknowledged_by && (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {ar ? "أقرّ به: " : "Ack by: "}
                              {alert.acknowledged_by}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">
                          {new Date(alert.last_seen_at).toLocaleString(ar ? "ar-EG" : "en-US")}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1.5">
                            {alert.status === "active" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busyId === alert.id}
                                onClick={() => void mutateAlert(alert.id, "acknowledge")}
                              >
                                <CheckCheck className="size-3.5" data-icon="inline-start" />
                                {ar ? "إقرار" : "Ack"}
                              </Button>
                            )}
                            {alert.status !== "resolved" && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busyId === alert.id}
                                onClick={() => void mutateAlert(alert.id, "resolve")}
                              >
                                <CheckCircle2 className="size-3.5" data-icon="inline-start" />
                                {ar ? "حل" : "Resolve"}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
