"use client";

import { useId } from "react";
import { Activity, AlertTriangle, Cpu, MemoryStick, Pause, Play } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { type DeviceTelemetryPoint, summarizeTelemetry } from "@/lib/device-telemetry";

type DeviceTelemetryChartProps = {
  points: DeviceTelemetryPoint[];
  locale: "ar" | "en";
  loading: boolean;
  live: boolean;
  paused: boolean;
  isStale: boolean;
  error?: string;
  pollIntervalSeconds: number;
  onTogglePause: () => void;
  formatBytes: (value: number) => string;
};

type TooltipPayloadItem = {
  payload?: DeviceTelemetryPoint;
};

function TelemetryTooltip({
  active,
  payload,
  locale,
  formatBytes,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  locale: "ar" | "en";
  formatBytes: (value: number) => string;
}) {
  if (!active || !payload?.length || !payload[0]?.payload) return null;
  const point = payload[0].payload;
  const ar = locale === "ar";

  return (
    <div
      dir={ar ? "rtl" : "ltr"}
      className="min-w-48 rounded-xl border border-border bg-popover p-3 text-xs text-popover-foreground shadow-md"
    >
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-border pb-1.5">
        <span className="font-medium text-foreground">
          {new Date(point.timestamp).toLocaleTimeString(ar ? "ar-EG" : "en-US", {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })}
        </span>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {ar ? "حمل 1د" : "Load 1m"}: {point.load1m.toFixed(2)}
        </span>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span
              className="size-2 rounded-full"
              style={{ backgroundColor: "var(--chart-1)" }}
              aria-hidden="true"
            />
            {ar ? "المعالج (CPU)" : "CPU"}
          </span>
          <span className="font-semibold tabular-nums">
            {point.cpuPercent !== null ? `${point.cpuPercent.toFixed(1)}%` : "—"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span
              className="size-2 rounded-full"
              style={{ backgroundColor: "var(--chart-2)" }}
              aria-hidden="true"
            />
            {ar ? "الذاكرة (RAM)" : "Memory"}
          </span>
          <span className="font-semibold tabular-nums">
            {point.memoryPercent !== null ? `${point.memoryPercent.toFixed(1)}%` : "—"}
          </span>
        </div>
        {point.memoryTotalBytes > 0 && (
          <p className="pt-0.5 text-[11px] text-muted-foreground tabular-nums">
            {formatBytes(point.memoryUsedBytes)} / {formatBytes(point.memoryTotalBytes)}
          </p>
        )}
      </div>
    </div>
  );
}

export function DeviceTelemetryChart({
  points,
  locale,
  loading,
  live,
  paused,
  isStale,
  error,
  pollIntervalSeconds,
  onTogglePause,
  formatBytes,
}: DeviceTelemetryChartProps) {
  const ar = locale === "ar";
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const cpuGradientId = `cpu-gradient-${uid}`;
  const memGradientId = `mem-gradient-${uid}`;

  const summary = summarizeTelemetry(points);
  const hasCpuData = points.some((point) => point.cpuPercent !== null);
  const latestCpu = summary.latest?.cpuPercent ?? null;
  const latestMem = summary.latest?.memoryPercent ?? null;

  const statusLabel = isStale
    ? ar
      ? "بيانات تاريخية"
      : "Historical / Stale"
    : paused
      ? ar
        ? "متوقف مؤقتاً"
        : "Paused"
      : live
        ? ar
          ? `مباشر · ${pollIntervalSeconds}ث`
          : `Live · ${pollIntervalSeconds}s`
        : ar
          ? "غير متصل"
          : "Offline";

  return (
    <Card className="shadow-none" data-testid="device-telemetry-chart">
      <CardHeader className="gap-3 border-b border-border/60 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="size-4 text-muted-foreground" />
              {ar ? "استهلاك المعالج والذاكرة في الوقت الفعلي" : "Real-time CPU & memory usage"}
            </CardTitle>
            <Badge
              variant={isStale ? "outline" : paused ? "secondary" : live ? "default" : "outline"}
              className="gap-1.5"
            >
              <span
                className={
                  live && !paused && !isStale
                    ? "size-1.5 rounded-full bg-emerald-400 animate-pulse"
                    : isStale
                      ? "size-1.5 rounded-full bg-amber-500"
                      : "size-1.5 rounded-full bg-muted-foreground"
                }
                aria-hidden="true"
              />
              {statusLabel}
            </Badge>
          </div>
          <CardDescription>
            {ar
              ? `يعرض آخر ${points.length} عينة متزامنة لنسبة المعالج والذاكرة المستخدمة`
              : `Synchronized percentage timeline across the latest ${points.length} collected samples`}
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onTogglePause}
            aria-pressed={paused}
            aria-label={
              paused
                ? ar
                  ? "استئناف التحديث المباشر"
                  : "Resume live updates"
                : ar
                  ? "إيقاف التحديث المباشر مؤقتاً"
                  : "Pause live updates"
            }
          >
            {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
            {paused ? (ar ? "استئناف المباشر" : "Resume live") : ar ? "إيقاف مؤقت" : "Pause live"}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        {isStale && points.length > 0 && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">
                {ar
                  ? "تعذّر جلب القراءات المباشرة؛ يتم عرض أحدث العينات التاريخية المخزّنة."
                  : "Live telemetry is currently unavailable; showing stored historical samples."}
              </p>
              {error && <p className="mt-0.5 text-[11px] opacity-85">{error}</p>}
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/20 px-3.5 py-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: "var(--chart-1)" }}
                  aria-hidden="true"
                />
                <Cpu className="size-3.5 shrink-0" />
                <span>{ar ? "استخدام المعالج (CPU)" : "CPU usage"}</span>
              </div>
              <p className="text-xl font-semibold tabular-nums">
                {latestCpu !== null ? `${latestCpu.toFixed(1)}%` : "—"}
              </p>
            </div>
            <div className="text-end text-[11px] text-muted-foreground tabular-nums">
              <p>
                {ar ? "الذروة" : "Peak"}:{" "}
                {summary.peakCpuPercent !== null ? `${summary.peakCpuPercent.toFixed(1)}%` : "—"}
              </p>
              <p>
                {ar ? "المتوسط" : "Avg"}:{" "}
                {summary.avgCpuPercent !== null ? `${summary.avgCpuPercent.toFixed(1)}%` : "—"}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/20 px-3.5 py-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: "var(--chart-2)" }}
                  aria-hidden="true"
                />
                <MemoryStick className="size-3.5 shrink-0" />
                <span>{ar ? "استخدام الذاكرة (RAM)" : "Memory usage"}</span>
              </div>
              <p className="text-xl font-semibold tabular-nums">
                {latestMem !== null ? `${latestMem.toFixed(1)}%` : "—"}
              </p>
            </div>
            <div className="text-end text-[11px] text-muted-foreground tabular-nums">
              <p>
                {ar ? "الذروة" : "Peak"}:{" "}
                {summary.peakMemoryPercent !== null
                  ? `${summary.peakMemoryPercent.toFixed(1)}%`
                  : "—"}
              </p>
              <p>
                {summary.latest && summary.latest.memoryTotalBytes > 0
                  ? `${formatBytes(summary.latest.memoryUsedBytes)} / ${formatBytes(summary.latest.memoryTotalBytes)}`
                  : "—"}
              </p>
            </div>
          </div>
        </div>

        {loading && points.length === 0 ? (
          <Skeleton className="h-64 w-full rounded-xl" />
        ) : points.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 text-center">
            <Activity className="size-6 text-muted-foreground" />
            <p className="text-sm font-medium">
              {ar ? "لا توجد قراءات معالج وذاكرة متاحة بعد" : "No CPU or memory telemetry yet"}
            </p>
            <p className="max-w-md text-xs text-muted-foreground">
              {error
                ? error
                : ar
                  ? "بمجرد اتصال الجهاز عبر SSH أو Agent ستظهر القراءات الحية والخط الزمني تلقائياً."
                  : "Once this device responds over SSH or the outbound Agent, real-time utilization points will plot here automatically."}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {!hasCpuData && (
              <p className="text-xs text-muted-foreground">
                {ar
                  ? "العينات التاريخية المعروضة لا تتضمن قراءة المعالج المباشرة؛ ستُضاف تلقائياً مع القراءات الحية الجديدة."
                  : "Stored samples in this window predate CPU % capture; live samples will populate the CPU curve."}
              </p>
            )}
            <div dir="ltr" className="h-64 w-full min-w-0 text-xs">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={points} margin={{ top: 10, right: 12, bottom: 0, left: -12 }}>
                  <defs>
                    <linearGradient id={cpuGradientId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id={memGradientId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={0.24} />
                      <stop offset="100%" stopColor="var(--chart-2)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                  <XAxis
                    dataKey="timeLabel"
                    tickLine={false}
                    axisLine={false}
                    minTickGap={28}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                  />
                  <YAxis
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 75, 100]}
                    tickFormatter={(value) => `${value}%`}
                    tickLine={false}
                    axisLine={false}
                    width={44}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                  />
                  <Tooltip
                    content={<TelemetryTooltip locale={locale} formatBytes={formatBytes} />}
                  />
                  <Area
                    type="monotone"
                    dataKey="memoryPercent"
                    name={ar ? "الذاكرة" : "Memory"}
                    stroke="var(--chart-2)"
                    strokeWidth={2}
                    fill={`url(#${memGradientId})`}
                    dot={points.length === 1 ? { r: 3, strokeWidth: 0 } : false}
                    activeDot={{ r: 4, strokeWidth: 0 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="cpuPercent"
                    name={ar ? "المعالج" : "CPU"}
                    stroke="var(--chart-1)"
                    strokeWidth={2}
                    fill={`url(#${cpuGradientId})`}
                    dot={points.length === 1 ? { r: 3, strokeWidth: 0 } : false}
                    activeDot={{ r: 4, strokeWidth: 0 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
