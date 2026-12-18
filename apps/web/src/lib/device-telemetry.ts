export type TelemetrySampleInput = {
  collected_at: string;
  metrics: {
    cpu_percent?: number | null;
    memory_total_bytes: number;
    memory_available_bytes: number;
    load_1m: number;
  };
};

export type DeviceTelemetryPoint = {
  timestamp: string;
  epochMs: number;
  timeLabel: string;
  cpuPercent: number | null;
  memoryPercent: number | null;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  load1m: number;
};

export type TelemetrySummary = {
  latest: DeviceTelemetryPoint | null;
  peakCpuPercent: number | null;
  peakMemoryPercent: number | null;
  avgCpuPercent: number | null;
  avgMemoryPercent: number | null;
  sampleCount: number;
};

function roundOne(value: number): number {
  return Math.round(value * 10) / 10;
}

export function computeMemoryPercent(totalBytes: number, availableBytes: number): number | null {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;
  if (!Number.isFinite(availableBytes)) return null;
  const clampedAvailable = Math.min(totalBytes, Math.max(0, availableBytes));
  const used = totalBytes - clampedAvailable;
  return roundOne(Math.min(100, Math.max(0, (used / totalBytes) * 100)));
}

export function computeCpuPercent(rawCpu: unknown): number | null {
  if (typeof rawCpu !== "number" || !Number.isFinite(rawCpu)) return null;
  if (rawCpu < 0 || rawCpu > 100) return null;
  return roundOne(rawCpu);
}

export function formatTelemetryTime(date: Date, locale: "ar" | "en"): string {
  return date.toLocaleTimeString(locale === "ar" ? "ar-EG" : "en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function toTelemetryPoint(
  sample: TelemetrySampleInput,
  locale: "ar" | "en" = "en",
): DeviceTelemetryPoint | null {
  const date = new Date(sample.collected_at);
  const epochMs = date.getTime();
  if (!Number.isFinite(epochMs)) return null;

  const total = Number.isFinite(sample.metrics.memory_total_bytes)
    ? Math.max(0, sample.metrics.memory_total_bytes)
    : 0;
  const available = Number.isFinite(sample.metrics.memory_available_bytes)
    ? Math.min(total, Math.max(0, sample.metrics.memory_available_bytes))
    : 0;
  const used = Math.max(0, total - available);

  return {
    timestamp: sample.collected_at,
    epochMs,
    timeLabel: formatTelemetryTime(date, locale),
    cpuPercent: computeCpuPercent(sample.metrics.cpu_percent),
    memoryPercent: computeMemoryPercent(total, available),
    memoryUsedBytes: used,
    memoryTotalBytes: total,
    load1m: Number.isFinite(sample.metrics.load_1m) ? sample.metrics.load_1m : 0,
  };
}

export function mergeTelemetrySeries(
  existing: DeviceTelemetryPoint[],
  incoming: DeviceTelemetryPoint[],
  maxPoints = 60,
): DeviceTelemetryPoint[] {
  const byEpoch = new Map<number, DeviceTelemetryPoint>();

  for (const point of existing) {
    byEpoch.set(point.epochMs, point);
  }
  for (const point of incoming) {
    const prev = byEpoch.get(point.epochMs);
    if (!prev) {
      byEpoch.set(point.epochMs, point);
    } else {
      byEpoch.set(point.epochMs, {
        ...prev,
        ...point,
        cpuPercent: point.cpuPercent ?? prev.cpuPercent,
        memoryPercent: point.memoryPercent ?? prev.memoryPercent,
      });
    }
  }

  const sorted = Array.from(byEpoch.values()).sort((a, b) => a.epochMs - b.epochMs);
  if (maxPoints > 0 && sorted.length > maxPoints) {
    return sorted.slice(sorted.length - maxPoints);
  }
  return sorted;
}

export function summarizeTelemetry(points: DeviceTelemetryPoint[]): TelemetrySummary {
  if (points.length === 0) {
    return {
      latest: null,
      peakCpuPercent: null,
      peakMemoryPercent: null,
      avgCpuPercent: null,
      avgMemoryPercent: null,
      sampleCount: 0,
    };
  }

  const latest = points[points.length - 1];
  const cpuValues = points
    .map((point) => point.cpuPercent)
    .filter((value): value is number => value !== null);
  const memoryValues = points
    .map((point) => point.memoryPercent)
    .filter((value): value is number => value !== null);

  return {
    latest,
    peakCpuPercent: cpuValues.length > 0 ? Math.max(...cpuValues) : null,
    peakMemoryPercent: memoryValues.length > 0 ? Math.max(...memoryValues) : null,
    avgCpuPercent:
      cpuValues.length > 0
        ? roundOne(cpuValues.reduce((sum, value) => sum + value, 0) / cpuValues.length)
        : null,
    avgMemoryPercent:
      memoryValues.length > 0
        ? roundOne(memoryValues.reduce((sum, value) => sum + value, 0) / memoryValues.length)
        : null,
    sampleCount: points.length,
  };
}
