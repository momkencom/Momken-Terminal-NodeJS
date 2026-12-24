export type OverallSystemStatus = "healthy" | "degraded" | "error";

export type RedisErrorCode =
  | "invalid_url"
  | "auth_failed"
  | "timeout"
  | "connection_refused"
  | "connection_error";

export interface SystemStatusPayload {
  overall_status: OverallSystemStatus;
  checked_at: string;
  uptime_seconds: number;
  started_at: string;
  database: {
    engine: "sqlite" | "postgres";
    orm?: "drizzle";
    target?: string;
    status: "connected" | "error";
    latency_ms: number | null;
  };
  redis: {
    configured: boolean;
    status: "not_configured" | "connected" | "error";
    latency_ms: number | null;
    error_code: RedisErrorCode | null;
  };
}

export function formatDatabaseEngineLabel(engine: "sqlite" | "postgres" | null | undefined): string {
  return engine === "postgres" ? "PostgreSQL" : "SQLite";
}

export function formatUptime(seconds: number | null | undefined, locale: "en" | "ar" = "en"): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return "—";
  }
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (locale === "ar") {
    if (days > 0) return `${days}ي ${hours}س`;
    if (hours > 0) return `${hours}س ${mins}د`;
    if (mins > 0) return `${mins}د ${secs}ث`;
    return `${secs}ث`;
  }

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function formatLatencyMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return "—";
  }
  if (ms < 1) return `${ms.toFixed(2)} ms`;
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  return `${Math.round(ms)} ms`;
}

export function getRedisStatusLabel(
  redis: SystemStatusPayload["redis"] | null | undefined,
  locale: "en" | "ar" = "en",
): string {
  const ar = locale === "ar";
  if (!redis || redis.status === "not_configured") {
    return ar ? "غير مهيأ" : "Not configured";
  }
  if (redis.status === "connected") {
    return redis.latency_ms !== null
      ? formatLatencyMs(redis.latency_ms)
      : ar ? "متصل" : "Connected";
  }
  return ar ? "غير متصل" : "Disconnected";
}

export function getRedisErrorDescription(
  code: RedisErrorCode | null | undefined,
  locale: "en" | "ar" = "en",
): string {
  const ar = locale === "ar";
  switch (code) {
    case "invalid_url":
      return ar
        ? "صيغة REDIS_URL غير صالحة. استخدم redis:// أو rediss://."
        : "Invalid REDIS_URL format. Use redis:// or rediss://.";
    case "auth_failed":
      return ar
        ? "فشل التحقق من بيانات اعتماد Redis."
        : "Redis authentication failed.";
    case "timeout":
      return ar
        ? "انتهت مهلة الاتصال بخادم Redis."
        : "Connection to Redis timed out.";
    case "connection_refused":
      return ar
        ? "تم رفض الاتصال بخادم Redis."
        : "Connection to Redis was refused.";
    default:
      return ar
        ? "تعذّر الاتصال بخادم Redis."
        : "Unable to connect to Redis.";
  }
}
