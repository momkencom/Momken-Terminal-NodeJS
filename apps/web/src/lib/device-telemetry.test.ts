import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCpuPercent,
  computeMemoryPercent,
  mergeTelemetrySeries,
  summarizeTelemetry,
  toTelemetryPoint,
} from './device-telemetry.ts';

test('computeMemoryPercent computes percentage and handles edge cases', () => {
  assert.equal(computeMemoryPercent(1000, 250), 75);
  assert.equal(computeMemoryPercent(1024, 512), 50);
  assert.equal(computeMemoryPercent(0, 0), null);
  assert.equal(computeMemoryPercent(-100, 10), null);
  assert.equal(computeMemoryPercent(1000, 1500), 0);
  assert.equal(computeMemoryPercent(1000, -50), 100);
});

test('computeCpuPercent validates bounds and omits missing values', () => {
  assert.equal(computeCpuPercent(42.36), 42.4);
  assert.equal(computeCpuPercent(0), 0);
  assert.equal(computeCpuPercent(100), 100);
  assert.equal(computeCpuPercent(undefined), null);
  assert.equal(computeCpuPercent(null), null);
  assert.equal(computeCpuPercent(-1), null);
  assert.equal(computeCpuPercent(101), null);
});

test('toTelemetryPoint preserves missing cpu_percent as null instead of fabricating', () => {
  const point = toTelemetryPoint(
    {
      collected_at: '2026-12-17T10:15:30.000Z',
      metrics: {
        memory_total_bytes: 8 * 1024 ** 3,
        memory_available_bytes: 2 * 1024 ** 3,
        load_1m: 1.25,
      },
    },
    'en',
  );
  assert.ok(point);
  assert.equal(point.cpuPercent, null);
  assert.equal(point.memoryPercent, 75);
  assert.equal(point.memoryUsedBytes, 6 * 1024 ** 3);
  assert.equal(point.load1m, 1.25);
});

test('toTelemetryPoint returns null on invalid date', () => {
  assert.equal(
    toTelemetryPoint({
      collected_at: 'invalid-date',
      metrics: {
        cpu_percent: 12,
        memory_total_bytes: 1000,
        memory_available_bytes: 500,
        load_1m: 0.5,
      },
    }),
    null,
  );
});

test('mergeTelemetrySeries deduplicates chronologically and enforces sliding window cap', () => {
  const p1 = toTelemetryPoint({
    collected_at: '2026-12-17T10:00:05.000Z',
    metrics: { cpu_percent: 15, memory_total_bytes: 1000, memory_available_bytes: 500, load_1m: 0.4 },
  })!;
  const p2NoCpu = toTelemetryPoint({
    collected_at: '2026-12-17T10:00:10.000Z',
    metrics: { memory_total_bytes: 1000, memory_available_bytes: 400, load_1m: 0.6 },
  })!;
  const p2WithCpu = toTelemetryPoint({
    collected_at: '2026-12-17T10:00:10.000Z',
    metrics: { cpu_percent: 28.4, memory_total_bytes: 1000, memory_available_bytes: 400, load_1m: 0.6 },
  })!;
  const p0 = toTelemetryPoint({
    collected_at: '2026-12-17T10:00:00.000Z',
    metrics: { cpu_percent: 10, memory_total_bytes: 1000, memory_available_bytes: 600, load_1m: 0.2 },
  })!;
  const p3 = toTelemetryPoint({
    collected_at: '2026-12-17T10:00:15.000Z',
    metrics: { cpu_percent: 33.1, memory_total_bytes: 1000, memory_available_bytes: 300, load_1m: 0.9 },
  })!;

  const merged = mergeTelemetrySeries([p1, p2NoCpu], [p3, p2WithCpu, p0], 3);
  assert.equal(merged.length, 3);
  assert.deepEqual(
    merged.map((p) => p.timestamp),
    [
      '2026-12-17T10:00:05.000Z',
      '2026-12-17T10:00:10.000Z',
      '2026-12-17T10:00:15.000Z',
    ],
  );
  assert.equal(merged[1].cpuPercent, 28.4);
});

test('summarizeTelemetry computes latest, peak, and averages while ignoring nulls', () => {
  const empty = summarizeTelemetry([]);
  assert.equal(empty.latest, null);
  assert.equal(empty.sampleCount, 0);

  const p1 = toTelemetryPoint({
    collected_at: '2026-12-17T10:00:00.000Z',
    metrics: { memory_total_bytes: 1000, memory_available_bytes: 600, load_1m: 0.3 },
  })!;
  const p2 = toTelemetryPoint({
    collected_at: '2026-12-17T10:00:05.000Z',
    metrics: { cpu_percent: 20, memory_total_bytes: 1000, memory_available_bytes: 400, load_1m: 0.5 },
  })!;
  const p3 = toTelemetryPoint({
    collected_at: '2026-12-17T10:00:10.000Z',
    metrics: { cpu_percent: 50, memory_total_bytes: 1000, memory_available_bytes: 200, load_1m: 1.1 },
  })!;

  const summary = summarizeTelemetry([p1, p2, p3]);
  assert.equal(summary.sampleCount, 3);
  assert.equal(summary.latest?.timestamp, p3.timestamp);
  assert.equal(summary.peakCpuPercent, 50);
  assert.equal(summary.avgCpuPercent, 35);
  assert.equal(summary.peakMemoryPercent, 80);
  assert.equal(summary.avgMemoryPercent, 60);
});
