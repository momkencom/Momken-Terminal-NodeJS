import { BadRequestException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { getDatabase } from "../db";
import { monitoringSettings } from "../db/schema";
import { SUPPORTED_SECRET_ENVIRONMENTS } from "../common/validation";

export type CadenceType = "interval_minutes" | "daily" | "weekly";

export interface MonitoringSettingsView {
  scheduler_enabled: boolean;
  offline_check_interval_sec: number;
  offline_threshold_sec: number;
  updated_at: string | null;
}

export const DEFAULT_MONITORING_SETTINGS: MonitoringSettingsView = {
  scheduler_enabled: true,
  offline_check_interval_sec: 30,
  offline_threshold_sec: 90,
  updated_at: null,
};

export function getMonitoringSettings(userId: string): MonitoringSettingsView {
  const { db } = getDatabase();
  const row = db
    .select()
    .from(monitoringSettings)
    .where(eq(monitoringSettings.userId, userId))
    .get();
  if (!row) return { ...DEFAULT_MONITORING_SETTINGS };
  return {
    scheduler_enabled: Boolean(row.schedulerEnabled),
    offline_check_interval_sec: row.offlineCheckIntervalSec,
    offline_threshold_sec: row.offlineThresholdSec,
    updated_at: row.updatedAt,
  };
}

export function validateMonitoringSettingsPatch(body: Record<string, unknown>) {
  const patch: {
    schedulerEnabled?: boolean;
    offlineCheckIntervalSec?: number;
    offlineThresholdSec?: number;
  } = {};

  if ("scheduler_enabled" in body) {
    patch.schedulerEnabled = Boolean(body.scheduler_enabled);
  }
  if ("offline_check_interval_sec" in body) {
    const val = Number(body.offline_check_interval_sec);
    if (!Number.isInteger(val) || (val !== 0 && (val < 15 || val > 300))) {
      throw new BadRequestException(
        "offline_check_interval_sec must be 0 (disabled) or an integer between 15 and 300 seconds",
      );
    }
    patch.offlineCheckIntervalSec = val;
  }
  if ("offline_threshold_sec" in body) {
    const val = Number(body.offline_threshold_sec);
    if (!Number.isInteger(val) || val < 30 || val > 900) {
      throw new BadRequestException(
        "offline_threshold_sec must be an integer between 30 and 900 seconds",
      );
    }
    patch.offlineThresholdSec = val;
  }

  return patch;
}

export function upsertMonitoringSettings(
  userId: string,
  patch: ReturnType<typeof validateMonitoringSettingsPatch>,
): MonitoringSettingsView {
  const current = getMonitoringSettings(userId);
  const next = {
    schedulerEnabled: patch.schedulerEnabled ?? current.scheduler_enabled,
    offlineCheckIntervalSec:
      patch.offlineCheckIntervalSec ?? current.offline_check_interval_sec,
    offlineThresholdSec: patch.offlineThresholdSec ?? current.offline_threshold_sec,
  };
  const now = new Date().toISOString();
  const { db } = getDatabase();
  const existing = db
    .select({ userId: monitoringSettings.userId })
    .from(monitoringSettings)
    .where(eq(monitoringSettings.userId, userId))
    .get();

  if (existing) {
    db.update(monitoringSettings)
      .set({ ...next, updatedAt: now })
      .where(eq(monitoringSettings.userId, userId))
      .run();
  } else {
    db.insert(monitoringSettings)
      .values({ userId, ...next, updatedAt: now })
      .run();
  }

  return {
    scheduler_enabled: next.schedulerEnabled,
    offline_check_interval_sec: next.offlineCheckIntervalSec,
    offline_threshold_sec: next.offlineThresholdSec,
    updated_at: now,
  };
}

export interface ScheduleCadenceInput {
  cadenceType: CadenceType;
  intervalMinutes: number | null;
  timeOfDay: string | null;
  dayOfWeek: number | null;
}

export function computeNextRunAt(
  cadence: ScheduleCadenceInput,
  fromDate = new Date(),
): string {
  const baseMs = fromDate.getTime();

  if (cadence.cadenceType === "interval_minutes") {
    const mins = Math.min(Math.max(cadence.intervalMinutes ?? 60, 5), 10_080);
    return new Date(baseMs + mins * 60_000).toISOString();
  }

  const [hhStr, mmStr] = String(cadence.timeOfDay ?? "03:00").split(":");
  const hh = Math.min(Math.max(Number.parseInt(hhStr, 10) || 0, 0), 23);
  const mm = Math.min(Math.max(Number.parseInt(mmStr, 10) || 0, 0), 59);

  const next = new Date(Date.UTC(
    fromDate.getUTCFullYear(),
    fromDate.getUTCMonth(),
    fromDate.getUTCDate(),
    hh,
    mm,
    0,
    0,
  ));

  if (cadence.cadenceType === "daily") {
    if (next.getTime() <= baseMs) {
      next.setUTCDate(next.getUTCDate() + 1);
    }
    return next.toISOString();
  }

  const targetDay = Math.min(Math.max(cadence.dayOfWeek ?? 1, 0), 6);
  const currentDay = next.getUTCDay();
  let deltaDays = (targetDay - currentDay + 7) % 7;
  if (deltaDays === 0 && next.getTime() <= baseMs) {
    deltaDays = 7;
  }
  next.setUTCDate(next.getUTCDate() + deltaDays);
  return next.toISOString();
}

export function validateScheduleBody(body: Record<string, unknown>) {
  const name = String(body?.name ?? "").trim();
  const templateId = body?.template_id ? String(body.template_id).trim() : null;
  const command = String(body?.command ?? "");
  const rawHostIds = Array.isArray(body?.host_ids) ? body.host_ids : [];
  const hostIds = Array.from(
    new Set(rawHostIds.map((item) => String(item ?? "").trim()).filter(Boolean)),
  );
  const cadenceRaw = String(body?.cadence_type ?? "interval_minutes").trim();
  const environment = String(body?.environment ?? "development").trim() || "development";
  const timeoutSeconds =
    body?.timeout_seconds !== undefined ? Number(body.timeout_seconds) : 60;
  const enabled = body?.enabled !== undefined ? Boolean(body.enabled) : true;

  if (name.length < 1 || name.length > 80) {
    throw new BadRequestException("Schedule name must be between 1 and 80 characters");
  }
  if (!command.trim() || Buffer.byteLength(command, "utf8") > 16384 || command.includes("\0")) {
    throw new BadRequestException("command must be non-empty and at most 16 KiB");
  }
  if (hostIds.length === 0) {
    throw new BadRequestException("Select at least one target device in host_ids");
  }
  if (hostIds.length > 20) {
    throw new BadRequestException("At most 20 devices can be targeted per schedule");
  }
  if (!SUPPORTED_SECRET_ENVIRONMENTS.has(environment)) {
    throw new BadRequestException("environment must be development, staging, or production");
  }
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 60) {
    throw new BadRequestException("timeout_seconds must be an integer between 1 and 60");
  }

  let cadenceType: CadenceType;
  let intervalMinutes: number | null = null;
  let timeOfDay: string | null = null;
  let dayOfWeek: number | null = null;

  if (cadenceRaw === "interval_minutes") {
    cadenceType = "interval_minutes";
    const parsed = Number(body?.interval_minutes ?? 60);
    if (!Number.isInteger(parsed) || parsed < 5 || parsed > 10_080) {
      throw new BadRequestException("interval_minutes must be an integer between 5 and 10080");
    }
    intervalMinutes = parsed;
  } else if (cadenceRaw === "daily") {
    cadenceType = "daily";
    const timeStr = String(body?.time_of_day ?? "03:00").trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr)) {
      throw new BadRequestException("time_of_day must be HH:MM (UTC)");
    }
    timeOfDay = timeStr;
  } else if (cadenceRaw === "weekly") {
    cadenceType = "weekly";
    const timeStr = String(body?.time_of_day ?? "03:00").trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr)) {
      throw new BadRequestException("time_of_day must be HH:MM (UTC)");
    }
    const day = Number(body?.day_of_week ?? 1);
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      throw new BadRequestException("day_of_week must be an integer between 0 (Sun) and 6 (Sat)");
    }
    timeOfDay = timeStr;
    dayOfWeek = day;
  } else {
    throw new BadRequestException("cadence_type must be interval_minutes, daily, or weekly");
  }

  return {
    name,
    templateId,
    command,
    hostIds,
    cadenceType,
    intervalMinutes,
    timeOfDay,
    dayOfWeek,
    environment,
    timeoutSeconds,
    enabled,
  };
}
