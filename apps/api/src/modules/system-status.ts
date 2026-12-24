import net from "node:net";
import tls from "node:tls";
import { performance } from "node:perf_hooks";

export type OverallSystemStatus = "healthy" | "degraded" | "error";

export interface DatabaseStatusReport {
  engine: "sqlite" | "postgres";
  orm?: "drizzle";
  target?: string;
  status: "connected" | "error";
  latency_ms: number | null;
}

export type RedisErrorCode =
  | "invalid_url"
  | "auth_failed"
  | "timeout"
  | "connection_refused"
  | "connection_error";

export interface RedisStatusReport {
  configured: boolean;
  status: "not_configured" | "connected" | "error";
  latency_ms: number | null;
  error_code: RedisErrorCode | null;
}

export interface SystemStatusReport {
  overall_status: OverallSystemStatus;
  checked_at: string;
  uptime_seconds: number;
  started_at: string;
  database: DatabaseStatusReport;
  redis: RedisStatusReport;
}

export interface ParsedRedisUrl {
  host: string;
  port: number;
  tls: boolean;
  username: string | null;
  password: string | null;
}

function roundLatency(ms: number): number {
  return Math.round(Math.max(0, ms) * 100) / 100;
}

export function parseRedisUrl(rawUrl: string): ParsedRedisUrl | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    return null;
  }
  if (!parsed.hostname) return null;

  const port = parsed.port ? Number(parsed.port) : 6379;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }

  let username: string | null = null;
  let password: string | null = null;
  try {
    username = parsed.username ? decodeURIComponent(parsed.username) : null;
    password = parsed.password ? decodeURIComponent(parsed.password) : null;
  } catch {
    return null;
  }

  return {
    host: parsed.hostname,
    port,
    tls: parsed.protocol === "rediss:",
    username,
    password,
  };
}

export function encodeRespCommand(args: string[]): string {
  const parts: string[] = [`*${args.length}\r\n`];
  for (const arg of args) {
    const byteLen = Buffer.byteLength(arg, "utf8");
    parts.push(`$${byteLen}\r\n${arg}\r\n`);
  }
  return parts.join("");
}

function classifySocketError(err: unknown): RedisErrorCode {
  if (err && typeof err === "object" && "code" in err) {
    const code = String((err as { code?: unknown }).code ?? "");
    if (code === "ECONNREFUSED") return "connection_refused";
    if (code === "ETIMEDOUT") return "timeout";
  }
  return "connection_error";
}

function readFirstRespLine(buffer: string): { line: string; rest: string } | null {
  const idx = buffer.indexOf("\r\n");
  if (idx === -1) return null;
  return {
    line: buffer.slice(0, idx),
    rest: buffer.slice(idx + 2),
  };
}

export async function probeRedis(
  rawUrl: string | undefined | null,
  options: { timeoutMs?: number } = {},
): Promise<RedisStatusReport> {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) {
    return {
      configured: false,
      status: "not_configured",
      latency_ms: null,
      error_code: null,
    };
  }

  const target = parseRedisUrl(trimmed);
  if (!target) {
    return {
      configured: true,
      status: "error",
      latency_ms: null,
      error_code: "invalid_url",
    };
  }

  const requestedTimeout = options.timeoutMs ?? 1500;
  const timeoutMs = Math.min(5000, Math.max(100, Math.floor(requestedTimeout)));

  return new Promise<RedisStatusReport>((resolve) => {
    let settled = false;
    let buffer = "";
    let stage: "auth" | "ping" = target.password ? "auth" : "ping";
    let pingStart = 0;

    const socket = target.tls
      ? tls.connect({
          host: target.host,
          port: target.port,
          servername: target.host,
        })
      : net.createConnection({
          host: target.host,
          port: target.port,
        });

    const finish = (report: RedisStatusReport) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(report);
    };

    const timer = setTimeout(() => {
      finish({
        configured: true,
        status: "error",
        latency_ms: null,
        error_code: "timeout",
      });
    }, timeoutMs);

    const safeFinish = (report: RedisStatusReport) => {
      clearTimeout(timer);
      finish(report);
    };

    const sendPing = () => {
      stage = "ping";
      pingStart = performance.now();
      socket.write(encodeRespCommand(["PING"]));
    };

    const onConnect = () => {
      if (target.password) {
        const authArgs = target.username
          ? ["AUTH", target.username, target.password]
          : ["AUTH", target.password];
        socket.write(encodeRespCommand(authArgs));
      } else {
        sendPing();
      }
    };

    socket.once(target.tls ? "secureConnect" : "connect", onConnect);

    socket.on("data", (chunk: Buffer | string) => {
      buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      while (true) {
        const parsed = readFirstRespLine(buffer);
        if (!parsed) break;
        buffer = parsed.rest;
        const { line } = parsed;

        if (stage === "auth") {
          if (line.startsWith("+OK")) {
            sendPing();
            continue;
          }
          if (line.startsWith("-")) {
            safeFinish({
              configured: true,
              status: "error",
              latency_ms: null,
              error_code: "auth_failed",
            });
            return;
          }
          safeFinish({
            configured: true,
            status: "error",
            latency_ms: null,
            error_code: "connection_error",
          });
          return;
        }

        if (line.startsWith("+PONG")) {
          safeFinish({
            configured: true,
            status: "connected",
            latency_ms: roundLatency(performance.now() - pingStart),
            error_code: null,
          });
          return;
        }
        if (line.startsWith("-NOAUTH") || line.startsWith("-WRONGPASS")) {
          safeFinish({
            configured: true,
            status: "error",
            latency_ms: null,
            error_code: "auth_failed",
          });
          return;
        }
        safeFinish({
          configured: true,
          status: "error",
          latency_ms: null,
          error_code: "connection_error",
        });
        return;
      }
    });

    socket.once("error", (err) => {
      safeFinish({
        configured: true,
        status: "error",
        latency_ms: null,
        error_code: classifySocketError(err),
      });
    });

    socket.once("close", () => {
      safeFinish({
        configured: true,
        status: "error",
        latency_ms: null,
        error_code: "connection_error",
      });
    });
  });
}

export function measureSqliteHealth(sqlite: {
  prepare(sql: string): { get(): unknown };
}): DatabaseStatusReport {
  const start = performance.now();
  try {
    const row = sqlite.prepare("SELECT 1 AS ok").get() as { ok?: unknown } | undefined;
    const latencyMs = roundLatency(performance.now() - start);
    if (!row || Number(row.ok) !== 1) {
      return {
        engine: "sqlite",
        status: "error",
        latency_ms: null,
      };
    }
    return {
      engine: "sqlite",
      status: "connected",
      latency_ms: latencyMs,
    };
  } catch {
    return {
      engine: "sqlite",
      status: "error",
      latency_ms: null,
    };
  }
}

export function resolveOverallSystemStatus(
  database: DatabaseStatusReport,
  redis: RedisStatusReport,
): OverallSystemStatus {
  if (database.status !== "connected") return "error";
  if (redis.configured && redis.status !== "connected") return "degraded";
  return "healthy";
}

export async function collectSystemStatus(input: {
  sqlite?: { prepare(sql: string): { get(): unknown } };
  databaseHealth?: DatabaseStatusReport;
  redisUrl?: string | null;
  uptimeSeconds?: number;
  now?: Date;
  redisTimeoutMs?: number;
}): Promise<SystemStatusReport> {
  const now = input.now ?? new Date();
  const uptimeSeconds = Math.max(0, Math.floor(input.uptimeSeconds ?? process.uptime()));
  const startedAt = new Date(now.getTime() - uptimeSeconds * 1000).toISOString();

  const database = input.databaseHealth
    ? input.databaseHealth
    : input.sqlite
      ? measureSqliteHealth(input.sqlite)
      : { engine: "sqlite" as const, status: "error" as const, latency_ms: null };
  const redis = await probeRedis(input.redisUrl, { timeoutMs: input.redisTimeoutMs });
  const overall_status = resolveOverallSystemStatus(database, redis);

  return {
    overall_status,
    checked_at: now.toISOString(),
    uptime_seconds: uptimeSeconds,
    started_at: startedAt,
    database,
    redis,
  };
}
