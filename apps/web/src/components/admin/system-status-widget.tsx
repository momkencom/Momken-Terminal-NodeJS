"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Clock, Database, Radio, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLocale } from "@/lib/preferences";
import {
  createReconnectingSseClient,
  type ReconnectingSseClient,
  type SseConnectionState,
} from "@/lib/sse-reconnect";
import {
  formatDatabaseEngineLabel,
  formatLatencyMs,
  formatUptime,
  getRedisErrorDescription,
  getRedisStatusLabel,
  type SystemStatusPayload,
} from "@/lib/system-status";

const POLL_INTERVAL_MS = 10_000;
const INITIAL_SSE_STATE: SseConnectionState = {
  status: "connecting",
  attempt: 0,
  backoffMs: null,
  nextRetryAt: null,
  lastErrorAt: null,
};

function statusDotClass(state: "ok" | "warn" | "error" | "muted") {
  switch (state) {
    case "ok":
      return "bg-[#10a37f]";
    case "warn":
      return "bg-amber-500";
    case "error":
      return "bg-rose-500";
    case "muted":
      return "bg-muted-foreground/45";
  }
}

function getDbTone(db: SystemStatusPayload["database"] | null | undefined): "ok" | "warn" | "error" | "muted" {
  if (!db) return "muted";
  if (db.status !== "connected") return "error";
  if (db.latency_ms !== null && db.latency_ms >= 50) return "warn";
  return "ok";
}

function getRedisTone(redis: SystemStatusPayload["redis"] | null | undefined): "ok" | "warn" | "error" | "muted" {
  if (!redis || redis.status === "not_configured") return "muted";
  if (redis.status === "connected") {
    return redis.latency_ms !== null && redis.latency_ms >= 50 ? "warn" : "ok";
  }
  return "error";
}

function getOverallTone(
  data: SystemStatusPayload | null,
  fetchError: boolean,
): "ok" | "warn" | "error" | "muted" {
  if (fetchError) return "error";
  if (!data) return "muted";
  if (data.overall_status === "error") return "error";
  if (data.overall_status === "degraded") return "warn";
  return "ok";
}

export function SystemStatusWidget({
  refreshNonce = 0,
  onOperationalUpdate,
  onStreamStateChange,
}: {
  refreshNonce?: number;
  onOperationalUpdate?: (payload: unknown) => void;
  onStreamStateChange?: (state: SseConnectionState) => void;
}) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [status, setStatus] = useState<SystemStatusPayload | null>(null);
  const [fetchError, setFetchError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sseState, setSseState] = useState<SseConnectionState>(INITIAL_SSE_STATE);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const onOperationalRef = useRef(onOperationalUpdate);
  const onStreamStateRef = useRef(onStreamStateChange);
  const sseClientRef = useRef<ReconnectingSseClient | null>(null);
  const sseConnected = sseState.status === "connected";

  useEffect(() => {
    onOperationalRef.current = onOperationalUpdate;
  }, [onOperationalUpdate]);

  useEffect(() => {
    onStreamStateRef.current = onStreamStateChange;
  }, [onStreamStateChange]);

  const fetchStatus = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const res = await fetch("/api/v1/admin/system-status", { cache: "no-store" });
      if (!res.ok) {
        setFetchError(true);
        return;
      }
      const data = (await res.json()) as SystemStatusPayload;
      setStatus(data);
      setFetchError(false);
      setNowMs(Date.now());
    } catch {
      setFetchError(true);
    } finally {
      setLoading(false);
      if (manual) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const res = await fetch("/api/v1/admin/system-status", { cache: "no-store" });
        if (cancelled) return;
        if (!res.ok) {
          setFetchError(true);
          return;
        }
        const data = (await res.json()) as SystemStatusPayload;
        if (cancelled) return;
        setStatus(data);
        setFetchError(false);
        setNowMs(Date.now());
      } catch {
        if (!cancelled) setFetchError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [refreshNonce]);

  useEffect(() => {
    if (refreshNonce > 0 && sseClientRef.current) {
      const current = sseClientRef.current.getState().status;
      if (current !== "connected") {
        sseClientRef.current.reconnectNow();
      }
    }
  }, [refreshNonce]);

  useEffect(() => {
    if (typeof EventSource === "undefined") {
      return;
    }

    const client = createReconnectingSseClient({
      url: "/api/v1/admin/system-status/stream",
      withCredentials: true,
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      jitterRatio: 0.25,
      onStateChange: (nextState) => {
        setSseState(nextState);
        onStreamStateRef.current?.(nextState);
      },
      events: {
        status: (event) => {
          try {
            const data = JSON.parse(event.data) as SystemStatusPayload;
            setStatus(data);
            setFetchError(false);
            setLoading(false);
            setNowMs(Date.now());
          } catch {
            // ignore malformed frame
          }
        },
        operational: (event) => {
          try {
            const data = JSON.parse(event.data) as unknown;
            onOperationalRef.current?.(data);
          } catch {
            // ignore malformed frame
          }
        },
      },
    });

    sseClientRef.current = client;

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      client.pause();
    } else {
      client.connect();
    }

    const handleOnline = () => {
      client.reconnectNow();
      void fetchStatus(false);
    };
    const handleOffline = () => {
      client.pause();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      client.close();
      sseClientRef.current = null;
    };
  }, [fetchStatus]);

  useEffect(() => {
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (pollTimer) clearInterval(pollTimer);
      if (sseConnected) return;
      pollTimer = setInterval(() => {
        if (document.visibilityState === "visible") {
          void fetchStatus(false);
        }
      }, POLL_INTERVAL_MS);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        const currentStatus = sseClientRef.current?.getState().status;
        if (
          currentStatus === "reconnecting" &&
          (typeof navigator === "undefined" || navigator.onLine !== false)
        ) {
          sseClientRef.current?.reconnectNow();
        }
        if (!sseConnected) {
          void fetchStatus(false);
        }
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      if (pollTimer) clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [fetchStatus, sseConnected]);

  const shouldTickClock = Boolean(status?.started_at) || sseState.status === "reconnecting";
  useEffect(() => {
    if (!shouldTickClock) return;
    const tick = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(tick);
  }, [shouldTickClock]);

  const liveUptimeSeconds = status?.started_at
    ? Math.max(
        status.uptime_seconds,
        Math.floor((nowMs - Date.parse(status.started_at)) / 1000),
      )
    : null;

  const overallTone = getOverallTone(status, fetchError);
  const dbTone = fetchError ? "error" : getDbTone(status?.database);
  const redisTone = fetchError ? "error" : getRedisTone(status?.redis);

  const dbDisplay = loading && !status
    ? "…"
    : fetchError && !status
      ? ar ? "خطأ" : "Error"
      : status?.database.status === "connected"
        ? formatLatencyMs(status.database.latency_ms)
        : ar ? "غير متصل" : "Error";

  const redisDisplay = loading && !status
    ? "…"
    : fetchError && !status
      ? ar ? "خطأ" : "Error"
      : getRedisStatusLabel(status?.redis, ar ? "ar" : "en");

  const overallLabel = fetchError
    ? ar ? "تعذّر الفحص" : "Check failed"
    : !status
      ? ar ? "جارٍ الفحص" : "Checking"
      : status.overall_status === "healthy"
        ? ar ? "النظام سليم" : "System healthy"
        : status.overall_status === "degraded"
          ? ar ? "أداء متراجع" : "Degraded"
          : ar ? "خطأ في النظام" : "System error";

  const checkedTime = status?.checked_at
    ? new Date(status.checked_at).toLocaleTimeString(ar ? "ar" : "en", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "—";

  const retrySecondsRemaining =
    sseState.status === "reconnecting"
      ? sseState.nextRetryAt !== null
        ? Math.max(1, Math.ceil((sseState.nextRetryAt - nowMs) / 1000))
        : Math.max(1, Math.round((sseState.backoffMs ?? 1000) / 1000))
      : null;

  const streamStatusFooter =
    sseState.status === "connected"
      ? ar
        ? "بث مباشر متصل · يتحدث كل 5 ثوانٍ."
        : "Live stream connected · updates every 5s."
      : sseState.status === "reconnecting"
        ? ar
          ? `انقطع البث المباشر · إعادة المحاولة #${sseState.attempt} خلال ${retrySecondsRemaining}ث (فحص احتياطي كل 10ث).`
          : `Stream disconnected · retrying (#${sseState.attempt}) in ${retrySecondsRemaining}s (10s fallback polling).`
        : sseState.status === "paused"
          ? ar
            ? "الشبكة غير متصلة · تم إيقاف البث مؤقتاً حتى عودة الاتصال."
            : "Network offline · live stream paused until connectivity returns."
          : sseState.status === "connecting"
            ? ar
              ? "جارٍ الاتصال بالبث المباشر…"
              : "Connecting to live stream…"
            : ar
              ? "يتحدث تلقائياً كل 10 ثوانٍ عند فتح الصفحة."
              : "Auto-refreshes every 10s while visible.";

  return (
    <div
      className="flex max-w-full items-center gap-1 rounded-xl border border-border bg-card px-1.5 py-1 text-xs"
      role="region"
      aria-label={ar ? "حالة النظام الفورية" : "Real-time system status"}
    >
      <Popover>
        <PopoverTrigger
          type="button"
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg px-2 py-1 text-start transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={ar ? "عرض تفاصيل حالة النظام" : "View system status details"}
        >
          {/* Overall / Uptime */}
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              className={`size-2 shrink-0 rounded-full ${statusDotClass(overallTone)} ${overallTone === "ok" ? "animate-pulse" : ""}`}
              aria-hidden="true"
            />
            <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground">{ar ? "التشغيل" : "Uptime"}</span>
            <span className="font-mono font-medium tabular-nums text-foreground" dir={ar ? "rtl" : "ltr"}>
              {loading && !status ? "…" : formatUptime(liveUptimeSeconds, ar ? "ar" : "en")}
            </span>
          </span>

          <span className="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />

          {/* Database latency */}
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              className={`size-1.5 shrink-0 rounded-full ${statusDotClass(dbTone)}`}
              aria-hidden="true"
            />
            <Database className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground">{ar ? "قاعدة البيانات" : "DB"}</span>
            <span className="font-mono font-medium tabular-nums text-foreground" dir="ltr">
              {dbDisplay}
            </span>
          </span>

          <span className="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />

          {/* Redis connectivity */}
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              className={`size-1.5 shrink-0 rounded-full ${statusDotClass(redisTone)}`}
              aria-hidden="true"
            />
            <Radio className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground">Redis</span>
            <span
              className={`font-medium tabular-nums ${
                redisTone === "muted"
                  ? "text-muted-foreground"
                  : redisTone === "error"
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-foreground"
              }`}
            >
              {redisDisplay}
            </span>
          </span>

          {(sseState.status === "reconnecting" || sseState.status === "paused") && (
            <>
              <span className="hidden h-3.5 w-px bg-border sm:inline-block" aria-hidden="true" />
              <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-amber-600 dark:text-amber-400 tabular-nums">
                {sseState.status === "paused"
                  ? ar
                    ? "غير متصل"
                    : "Offline"
                  : ar
                    ? `إعادة #${sseState.attempt}`
                    : `Retry #${sseState.attempt}`}
              </span>
            </>
          )}
        </PopoverTrigger>

        <PopoverContent
          align={ar ? "start" : "end"}
          className="w-80 rounded-2xl border-border bg-card p-4 shadow-lg"
          dir={ar ? "rtl" : "ltr"}
        >
          <div className="mb-3 flex items-center justify-between border-b border-border pb-2.5">
            <div className="flex items-center gap-2">
              <span className={`size-2 rounded-full ${statusDotClass(overallTone)}`} aria-hidden="true" />
              <span className="text-sm font-semibold text-foreground">{overallLabel}</span>
            </div>
            <span className="font-mono text-[11px] text-muted-foreground" dir="ltr">
              {checkedTime}
            </span>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">{ar ? "مدة تشغيل الخادم" : "Process uptime"}</span>
              <span className="font-mono font-medium tabular-nums text-foreground" dir={ar ? "rtl" : "ltr"}>
                {formatUptime(liveUptimeSeconds, ar ? "ar" : "en")}
              </span>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">
                  {ar
                    ? `قاعدة البيانات (${formatDatabaseEngineLabel(status?.database.engine)})`
                    : `Database (${formatDatabaseEngineLabel(status?.database.engine)})`}
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <span className={`size-1.5 rounded-full ${statusDotClass(dbTone)}`} aria-hidden="true" />
                  {status?.database.status === "connected" ? (
                    <span className="font-mono tabular-nums" dir="ltr">
                      {formatLatencyMs(status.database.latency_ms)}
                    </span>
                  ) : (
                    <span>{ar ? "غير متصل" : "Error"}</span>
                  )}
                </span>
              </div>
              {status?.database.target && (
                <p className="truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                  {status.database.orm === "drizzle" ? "Drizzle ORM · " : ""}
                  {status.database.target}
                </p>
              )}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Redis</span>
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <span className={`size-1.5 rounded-full ${statusDotClass(redisTone)}`} aria-hidden="true" />
                  <span>{redisDisplay}</span>
                </span>
              </div>
              {status?.redis.status === "not_configured" && (
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {ar
                    ? "لم يتم ضبط REDIS_URL في البيئة الحالية. أضفه لتفعيل فحص الاتصال الفوري."
                    : "REDIS_URL is not set in this environment. Configure it to enable live ping checks."}
                </p>
              )}
              {status?.redis.configured && status.redis.status !== "connected" && (
                <p className="text-[11px] leading-relaxed text-rose-600 dark:text-rose-400">
                  {getRedisErrorDescription(status.redis.error_code, ar ? "ar" : "en")}
                </p>
              )}
            </div>

            {fetchError && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-300">
                {ar
                  ? "تعذّر جلب أحدث قراءة لحالة النظام. حاول التحديث مجدداً."
                  : "Failed to fetch the latest system status reading. Try refreshing again."}
              </p>
            )}

            <p className="border-t border-border pt-2 text-[11px] leading-relaxed text-muted-foreground">
              {streamStatusFooter}
            </p>
          </div>
        </PopoverContent>
      </Popover>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-9 shrink-0 rounded-lg text-muted-foreground hover:text-foreground sm:size-7"
        onClick={() => {
          if (sseClientRef.current && sseClientRef.current.getState().status !== "connected") {
            sseClientRef.current.reconnectNow();
          }
          void fetchStatus(true);
        }}
        disabled={refreshing}
        aria-label={ar ? "تحديث حالة النظام وإعادة الاتصال" : "Refresh system status and reconnect stream"}
      >
        <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
      </Button>
    </div>
  );
}
