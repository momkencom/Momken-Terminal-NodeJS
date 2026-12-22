import { BadRequestException } from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";

export interface AlertThresholdValues {
  cpu_percent: number;
  memory_percent: number;
  disk_percent: number;
  load_1m: number;
}

export interface AlertThresholdOverride {
  cpu_percent: number | null;
  memory_percent: number | null;
  disk_percent: number | null;
  load_1m: number | null;
  updated_at: string | null;
}

function envFallback(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getBuiltInDefaultThresholds(): AlertThresholdValues {
  return {
    cpu_percent: envFallback("MONITORING_CPU_ALERT_PERCENT", 85),
    memory_percent: envFallback("MONITORING_MEMORY_ALERT_PERCENT", 85),
    disk_percent: envFallback("MONITORING_DISK_ALERT_PERCENT", 85),
    load_1m: envFallback("MONITORING_LOAD_ALERT_THRESHOLD", 4),
  };
}

function thresholdRowId(userId: string, hostId: string | null): string {
  return `${userId}:${hostId ?? "__global__"}`;
}

function validatePercentField(value: unknown, label: string): number | null {
  if (value === null) return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1 || num > 100) {
    throw new BadRequestException(`${label} must be a number between 1 and 100`);
  }
  return Math.round(num * 10) / 10;
}

function validateLoadField(value: unknown): number | null {
  if (value === null) return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0.1 || num > 1000) {
    throw new BadRequestException("load_1m must be a number between 0.1 and 1000");
  }
  return Math.round(num * 100) / 100;
}

export function validateThresholdPatch(body: Record<string, unknown>): {
  cpuPercent?: number | null;
  memoryPercent?: number | null;
  diskPercent?: number | null;
  load1m?: number | null;
} {
  const patch: {
    cpuPercent?: number | null;
    memoryPercent?: number | null;
    diskPercent?: number | null;
    load1m?: number | null;
  } = {};

  if (Object.prototype.hasOwnProperty.call(body, "cpu_percent")) {
    patch.cpuPercent = validatePercentField(body.cpu_percent, "cpu_percent");
  }
  if (Object.prototype.hasOwnProperty.call(body, "memory_percent")) {
    patch.memoryPercent = validatePercentField(body.memory_percent, "memory_percent");
  }
  if (Object.prototype.hasOwnProperty.call(body, "disk_percent")) {
    patch.diskPercent = validatePercentField(body.disk_percent, "disk_percent");
  }
  if (Object.prototype.hasOwnProperty.call(body, "load_1m")) {
    patch.load1m = validateLoadField(body.load_1m);
  }
  return patch;
}

export async function getGlobalThresholdRecord(userId: string): Promise<AlertThresholdOverride> {
  const { db, tables } = getAsyncDb();
  const row = firstRow(
    await db
      .select()
      .from(tables.alertThresholds)
      .where(
        and(eq(tables.alertThresholds.userId, userId), isNull(tables.alertThresholds.hostId)),
      )
      .limit(1),
  );
  if (!row) {
    return {
      cpu_percent: null,
      memory_percent: null,
      disk_percent: null,
      load_1m: null,
      updated_at: null,
    };
  }
  return {
    cpu_percent: row.cpuPercent,
    memory_percent: row.memoryPercent,
    disk_percent: row.diskPercent,
    load_1m: row.load1m,
    updated_at: row.updatedAt,
  };
}

export async function getHostThresholdOverride(
  userId: string,
  hostId: string,
): Promise<AlertThresholdOverride> {
  const { db, tables } = getAsyncDb();
  const row = firstRow(
    await db
      .select()
      .from(tables.alertThresholds)
      .where(and(eq(tables.alertThresholds.userId, userId), eq(tables.alertThresholds.hostId, hostId)))
      .limit(1),
  );
  if (!row) {
    return {
      cpu_percent: null,
      memory_percent: null,
      disk_percent: null,
      load_1m: null,
      updated_at: null,
    };
  }
  return {
    cpu_percent: row.cpuPercent,
    memory_percent: row.memoryPercent,
    disk_percent: row.diskPercent,
    load_1m: row.load1m,
    updated_at: row.updatedAt,
  };
}

export async function getEffectiveGlobalThresholds(
  userId: string,
): Promise<AlertThresholdValues> {
  const defaults = getBuiltInDefaultThresholds();
  const saved = await getGlobalThresholdRecord(userId);
  return {
    cpu_percent: saved.cpu_percent ?? defaults.cpu_percent,
    memory_percent: saved.memory_percent ?? defaults.memory_percent,
    disk_percent: saved.disk_percent ?? defaults.disk_percent,
    load_1m: saved.load_1m ?? defaults.load_1m,
  };
}

export async function getEffectiveThresholds(
  userId: string,
  hostId: string,
): Promise<AlertThresholdValues> {
  const [global, override] = await Promise.all([
    getEffectiveGlobalThresholds(userId),
    getHostThresholdOverride(userId, hostId),
  ]);
  return {
    cpu_percent: override.cpu_percent ?? global.cpu_percent,
    memory_percent: override.memory_percent ?? global.memory_percent,
    disk_percent: override.disk_percent ?? global.disk_percent,
    load_1m: override.load_1m ?? global.load_1m,
  };
}

export async function upsertThresholds(
  userId: string,
  hostId: string | null,
  patch: ReturnType<typeof validateThresholdPatch>,
): Promise<AlertThresholdOverride> {
  const { db, tables } = getAsyncDb();
  const id = thresholdRowId(userId, hostId);
  const now = new Date().toISOString();
  const existing = firstRow(
    await db.select().from(tables.alertThresholds).where(eq(tables.alertThresholds.id, id)).limit(1),
  );

  const next = {
    cpuPercent:
      patch.cpuPercent !== undefined ? patch.cpuPercent : (existing?.cpuPercent ?? null),
    memoryPercent:
      patch.memoryPercent !== undefined ? patch.memoryPercent : (existing?.memoryPercent ?? null),
    diskPercent:
      patch.diskPercent !== undefined ? patch.diskPercent : (existing?.diskPercent ?? null),
    load1m: patch.load1m !== undefined ? patch.load1m : (existing?.load1m ?? null),
  };

  if (existing) {
    await db
      .update(tables.alertThresholds)
      .set({ ...next, updatedAt: now })
      .where(eq(tables.alertThresholds.id, id));
  } else {
    await db.insert(tables.alertThresholds).values({
      id,
      userId,
      hostId,
      ...next,
      updatedAt: now,
    });
  }

  return {
    cpu_percent: next.cpuPercent,
    memory_percent: next.memoryPercent,
    disk_percent: next.diskPercent,
    load_1m: next.load1m,
    updated_at: now,
  };
}

export async function clearHostThresholdOverride(
  userId: string,
  hostId: string,
): Promise<boolean> {
  const { db, tables } = getAsyncDb();
  const id = thresholdRowId(userId, hostId);
  const deleted = await db
    .delete(tables.alertThresholds)
    .where(and(eq(tables.alertThresholds.id, id), eq(tables.alertThresholds.userId, userId)))
    .returning({ id: tables.alertThresholds.id });
  return deleted.length > 0;
}
