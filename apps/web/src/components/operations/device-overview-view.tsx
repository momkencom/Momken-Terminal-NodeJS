"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpLeft,
  ArrowUpRight,
  HardDrive,
  MemoryStick,
  Server,
  SlidersHorizontal,
  TerminalSquare,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DeviceTelemetryChart } from "@/components/device-telemetry-chart";
import {
  OperationDeviceBar,
  OperationErrorState,
  OperationNoHostState,
} from "@/components/operations/operation-device-bar";
import { useWorkspace } from "@/components/workspace-context";
import {
  type DeviceTelemetryPoint,
  type TelemetrySampleInput,
  formatTelemetryTime,
  mergeTelemetrySeries,
  toTelemetryPoint,
} from "@/lib/device-telemetry";
import { formatBytesCompact, resolveOperationHostID } from "@/lib/operation-host";
import { useLocale } from "@/lib/preferences";
import { workspaceRouteBySection } from "@/lib/workspace-navigation";

type Snapshot = {
  collected_at: string;
  metrics: {
    hostname: string;
    os: string;
    kernel: string;
    uptime_seconds: number;
    cpu_percent?: number;
    load_1m: number;
    load_5m: number;
    load_15m: number;
    memory_total_bytes: number;
    memory_available_bytes: number;
    disk_total_bytes: number;
    disk_used_bytes: number;
    disk_available_bytes: number;
  };
  processes: { pid: number }[];
  containers: { id: string; image: string; name: string; status: string }[];
  services?: { unit: string; active: string }[];
  warnings: string[];
};

type AlertRow = {
  id: number;
  key: string;
  metric: string;
  severity: string;
  value: number;
  threshold: number;
  message: string;
  status: "active" | "resolved";
};

const POLL_SECONDS = 5;

export function DeviceOverviewView() {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { hosts, preferredDeviceHost, setPreferredDeviceHost } = useWorkspace();

  const [selectedHostID, setSelectedHostID] = useState(preferredDeviceHost);
  const hostID = useMemo(
    () => resolveOperationHostID(hosts, selectedHostID, preferredDeviceHost),
    [hosts, selectedHostID, preferredDeviceHost],
  );
  const selectedHost = hosts.find((host) => host.id === hostID);

  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [telemetryByHost, setTelemetryByHost] = useState<Record<string, DeviceTelemetryPoint[]>>({});
  const [historyLoadedHost, setHistoryLoadedHost] = useState("");
  const [telemetryPaused, setTelemetryPaused] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!hostID) return;
    let cancelled = false;
    const targetHost = hostID;

    fetch(`/api/v1/hosts/${encodeURIComponent(targetHost)}/monitoring/history?hours=1`, {
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) return { points: [] as TelemetrySampleInput[] };
        return (await res.json().catch(() => ({ points: [] }))) as {
          points?: TelemetrySampleInput[];
        };
      })
      .then((body) => {
        if (cancelled) return;
        const parsed = (body.points ?? [])
          .map((item) => toTelemetryPoint(item, "en"))
          .filter((item): item is DeviceTelemetryPoint => item !== null);
        setTelemetryByHost((prev) => ({
          ...prev,
          [targetHost]: mergeTelemetrySeries(prev[targetHost] ?? [], parsed),
        }));
      })
      .catch(() => {
        // History is best-effort; live polling reports explicit connectivity errors.
      })
      .finally(() => {
        if (!cancelled) setHistoryLoadedHost(targetHost);
      });

    fetch(`/api/v1/hosts/${encodeURIComponent(targetHost)}/alerts`, { cache: "no-store" })
      .then(async (res) => (res.ok ? ((await res.json()) as AlertRow[]) : []))
      .then((rows) => {
        if (!cancelled) setAlerts(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setAlerts([]);
      });

    return () => {
      cancelled = true;
    };
  }, [hostID]);

  const refresh = useCallback(async () => {
    if (!hostID) {
      setSnapshot(null);
      return;
    }
    const targetHost = hostID;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/hosts/${encodeURIComponent(targetHost)}/monitoring`,
        { cache: "no-store" },
      );
      const body = (await response.json().catch(() => ({}))) as Snapshot & { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setSnapshot(body);
      const livePoint = toTelemetryPoint(body, "en");
      if (livePoint) {
        setTelemetryByHost((prev) => ({
          ...prev,
          [targetHost]: mergeTelemetrySeries(prev[targetHost] ?? [], [livePoint]),
        }));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Monitoring unavailable");
      setSnapshot(null);
    } finally {
      setLoading(false);
    }
  }, [hostID]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  const hostIdRef = useRef(hostID);
  const alertRefreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    hostIdRef.current = hostID;
  }, [hostID]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/v1/events/stream", {
      withCredentials: true,
    });

    const onAlertUpdated = (event: MessageEvent<string>) => {
      const currentHost = hostIdRef.current;
      if (!currentHost) return;
      try {
        const parsed = JSON.parse(event.data) as { hostId?: string };
        if (parsed.hostId && parsed.hostId !== currentHost) return;
      } catch {
        // Refresh anyway on unparseable payload
      }
      if (alertRefreshTimerRef.current !== null) return;
      alertRefreshTimerRef.current = window.setTimeout(() => {
        alertRefreshTimerRef.current = null;
        const target = hostIdRef.current;
        if (!target) return;
        fetch(`/api/v1/hosts/${encodeURIComponent(target)}/alerts`, { cache: "no-store" })
          .then(async (res) => (res.ok ? ((await res.json()) as AlertRow[]) : null))
          .then((rows) => {
            if (Array.isArray(rows) && hostIdRef.current === target) {
              setAlerts(rows);
            }
          })
          .catch(() => {});
      }, 200);
    };

    source.addEventListener("alert.updated", onAlertUpdated as EventListener);
    return () => {
      source.removeEventListener("alert.updated", onAlertUpdated as EventListener);
      source.close();
      if (alertRefreshTimerRef.current !== null) {
        window.clearTimeout(alertRefreshTimerRef.current);
        alertRefreshTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!hostID || telemetryPaused) return;
    const timer = window.setInterval(() => void refresh(), POLL_SECONDS * 1000);
    return () => window.clearInterval(timer);
  }, [hostID, telemetryPaused, refresh]);

  const historyLoading = Boolean(hostID) && historyLoadedHost !== hostID;
  const localizedTelemetryPoints = useMemo(() => {
    if (!hostID) return [];
    const points = telemetryByHost[hostID] ?? [];
    return points.map((point) => ({
      ...point,
      timeLabel: formatTelemetryTime(new Date(point.epochMs), locale),
    }));
  }, [telemetryByHost, hostID, locale]);

  function toggleTelemetryPause() {
    setTelemetryPaused((prev) => {
      const next = !prev;
      if (!next) void refresh();
      return next;
    });
  }

  const isAgentOffline =
    selectedHost?.connection_type === "agent" && !selectedHost.agent_online;
  const activeAlerts = alerts.filter((item) => item.status === "active");

  const quickModules = [
    {
      id: "control" as const,
      icon: SlidersHorizontal,
      title: ar ? "التحكم وإدارة الجهاز" : "Device control & policy",
      desc: ar ? "تعديل الاسم، سياسات العميل، إعادة التشغيل" : "Agent config, privileged policy & reboot",
    },
    {
      id: "jobs" as const,
      icon: TerminalSquare,
      title: ar ? "المهام والتنبيهات" : "Jobs & Alerts",
      desc: ar ? "تنفيذ أوامر عن بُعد ومتابعة التنبيهات" : "Background jobs & alert history",
    },
  ];

  return (
    <div className="space-y-4">
      <OperationDeviceBar
        section="device"
        title={ar ? "نظرة عامة على الجهاز" : "Device overview"}
        description={
          ar
            ? "مؤشرات الجهاز وحالته في الوقت الفعلي مع الوصول السريع لوحدات التشغيل"
            : "Live device health, CPU/memory timeline and direct jump to service consoles"
        }
        hosts={hosts}
        hostID={hostID}
        selectedHost={selectedHost}
        locale={locale}
        loading={loading}
        onSelectHost={(next) => {
          setSnapshot(null);
          setError("");
          setSelectedHostID(next);
        }}
        onRefresh={() => void refresh()}
      />

      {!hostID ? (
        <OperationNoHostState locale={locale} />
      ) : isAgentOffline ? (
        <div className="space-y-4">
          <OperationErrorState locale={locale} offlineAgent onRetry={() => void refresh()} />
          <DeviceTelemetryChart
            points={localizedTelemetryPoints}
            locale={locale}
            loading={historyLoading}
            live={false}
            paused={telemetryPaused}
            isStale={localizedTelemetryPoints.length > 0}
            error={ar ? "الجهاز غير متصل" : "Device is offline"}
            pollIntervalSeconds={POLL_SECONDS}
            onTogglePause={toggleTelemetryPause}
            formatBytes={formatBytesCompact}
          />
        </div>
      ) : error && !snapshot ? (
        <div className="space-y-4">
          <OperationErrorState locale={locale} error={error} onRetry={() => void refresh()} />
          <DeviceTelemetryChart
            points={localizedTelemetryPoints}
            locale={locale}
            loading={historyLoading}
            live={false}
            paused={telemetryPaused}
            isStale={localizedTelemetryPoints.length > 0}
            error={error}
            pollIntervalSeconds={POLL_SECONDS}
            onTogglePause={toggleTelemetryPause}
            formatBytes={formatBytesCompact}
          />
        </div>
      ) : loading && !snapshot ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[1, 2, 3, 4].map((item) => (
              <Skeleton key={item} className="h-28 rounded-xl" />
            ))}
          </div>
          <DeviceTelemetryChart
            points={localizedTelemetryPoints}
            locale={locale}
            loading={true}
            live={true}
            paused={telemetryPaused}
            isStale={false}
            pollIntervalSeconds={POLL_SECONDS}
            onTogglePause={toggleTelemetryPause}
            formatBytes={formatBytesCompact}
          />
        </div>
      ) : snapshot ? (
        <>
          {snapshot.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
              {snapshot.warnings.join(" · ")}
            </div>
          )}

          {activeAlerts.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <div className="space-y-1">
                <p className="font-medium">
                  {ar
                    ? `يوجد ${activeAlerts.length} تنبيهات نشطة على هذا الجهاز`
                    : `${activeAlerts.length} active resource alert(s) on this device`}
                </p>
                <p className="text-muted-foreground">
                  {activeAlerts.map((item) => item.message).join(" · ")}
                </p>
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: ar ? "استخدام الذاكرة" : "Memory used",
                value: formatBytesCompact(
                  snapshot.metrics.memory_total_bytes - snapshot.metrics.memory_available_bytes,
                ),
                detail: `${formatBytesCompact(snapshot.metrics.memory_total_bytes)} ${ar ? "الإجمالي" : "total"}`,
                icon: MemoryStick,
              },
              {
                label: ar ? "مساحة القرص" : "Disk usage",
                value: formatBytesCompact(snapshot.metrics.disk_used_bytes),
                detail: `${formatBytesCompact(snapshot.metrics.disk_total_bytes)} ${ar ? "الإجمالي" : "total"}`,
                icon: HardDrive,
              },
              {
                label:
                  snapshot.metrics.cpu_percent !== undefined
                    ? ar
                      ? "المعالج والحمل"
                      : "CPU & system load"
                    : ar
                      ? "حمل النظام"
                      : "System load",
                value:
                  snapshot.metrics.cpu_percent !== undefined
                    ? `${snapshot.metrics.cpu_percent.toFixed(1)}%`
                    : snapshot.metrics.load_1m.toFixed(2),
                detail: `1m ${snapshot.metrics.load_1m.toFixed(2)} · 5m ${snapshot.metrics.load_5m.toFixed(2)} · 15m ${snapshot.metrics.load_15m.toFixed(2)}`,
                icon: Activity,
              },
              {
                label: ar ? "مدة تشغيل النظام" : "System uptime",
                value: `${Math.floor(snapshot.metrics.uptime_seconds / 3600)}h ${Math.floor((snapshot.metrics.uptime_seconds % 3600) / 60)}m`,
                detail: `${snapshot.metrics.os} · ${snapshot.metrics.kernel}`,
                icon: Server,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Card key={item.label} className="rounded-2xl border-border bg-card shadow-none">
                  <CardHeader className="flex-row items-center justify-between pb-2">
                    <CardDescription>{item.label}</CardDescription>
                    <Icon className="size-4 text-muted-foreground" />
                  </CardHeader>
                  <CardContent>
                    <p className="text-2xl font-semibold tabular-nums">{item.value}</p>
                    <p className="mt-1 truncate text-xs text-muted-foreground tabular-nums">
                      {item.detail}
                    </p>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <DeviceTelemetryChart
            points={localizedTelemetryPoints}
            locale={locale}
            loading={historyLoading && localizedTelemetryPoints.length === 0}
            live={!error}
            paused={telemetryPaused}
            isStale={Boolean(error)}
            error={error || undefined}
            pollIntervalSeconds={POLL_SECONDS}
            onTogglePause={toggleTelemetryPause}
            formatBytes={formatBytesCompact}
          />

          <Card className="rounded-2xl border-border bg-card shadow-none">
            <CardHeader>
              <CardTitle>{snapshot.metrics.hostname}</CardTitle>
              <CardDescription>
                {snapshot.metrics.os} · {snapshot.metrics.kernel}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-xs text-muted-foreground">{ar ? "نوع الاتصال" : "Transport"}</p>
                <p className="font-semibold">{ar ? "عميل Connector Agent" : "Outbound Connector Agent"}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{ar ? "حالة الاتصال" : "Status"}</p>
                <p className="inline-flex items-center gap-1.5 font-semibold text-[#10a37f]">
                  <span className="size-1.5 rounded-full bg-[#10a37f]" aria-hidden="true" />
                  {ar ? "نشط ومتصل" : "Online & Healthy"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{ar ? "مدة التشغيل" : "Uptime"}</p>
                <p className="font-semibold tabular-nums">
                  {Math.floor(snapshot.metrics.uptime_seconds / 3600)} {ar ? "ساعة" : "hours"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{ar ? "آخر تحديث" : "Last update"}</p>
                <p className="font-semibold tabular-nums">
                  {new Date(snapshot.collected_at).toLocaleTimeString(ar ? "ar-EG" : "en-US")}
                </p>
              </div>
            </CardContent>
          </Card>
        </>
      ) : null}

      {hostID && (
        <section className="space-y-2 pt-2">
          <h3 className="text-sm font-semibold text-foreground">
            {ar ? "أقسام إدارة الجهاز" : "Device service consoles"}
          </h3>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {quickModules.map((mod) => {
              const Icon = mod.icon;
              return (
                <Link
                  key={mod.id}
                  href={workspaceRouteBySection[mod.id]}
                  onClick={() => setPreferredDeviceHost(hostID)}
                  className="group flex items-start gap-3 rounded-2xl border border-border bg-card p-3.5 transition-colors hover:bg-muted/40"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-background">
                    <Icon className="size-4 text-muted-foreground" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{mod.title}</span>
                      {ar ? (
                        <ArrowUpLeft className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{mod.desc}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
