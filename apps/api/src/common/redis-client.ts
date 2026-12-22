import net from "node:net";
import tls from "node:tls";
import { encodeRespCommand, parseRedisUrl, type ParsedRedisUrl } from "../modules/system-status";

type RespValue = string | number | null | RespValue[] | RespError;

class RespError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RespError";
  }
}

interface PendingCommand {
  resolve: (value: RespValue) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const CRLF = Buffer.from("\r\n");

export function parseRespReply(
  buf: Buffer,
  offset = 0,
): { value: RespValue; nextOffset: number } | null {
  if (offset >= buf.length) return null;
  const lineEnd = buf.indexOf(CRLF, offset);
  if (lineEnd === -1) return null;

  const prefix = String.fromCharCode(buf[offset]!);
  const line = buf.toString("utf8", offset + 1, lineEnd);

  if (prefix === "+") {
    return { value: line, nextOffset: lineEnd + 2 };
  }
  if (prefix === "-") {
    return { value: new RespError(line), nextOffset: lineEnd + 2 };
  }
  if (prefix === ":") {
    return { value: Number(line), nextOffset: lineEnd + 2 };
  }
  if (prefix === "$") {
    const byteLen = Number(line);
    if (!Number.isFinite(byteLen)) {
      throw new RespError("Malformed RESP bulk length");
    }
    if (byteLen === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const dataStart = lineEnd + 2;
    const dataEnd = dataStart + byteLen;
    if (buf.length < dataEnd + 2) return null;
    const value = buf.toString("utf8", dataStart, dataEnd);
    return { value, nextOffset: dataEnd + 2 };
  }
  if (prefix === "*") {
    const count = Number(line);
    if (!Number.isFinite(count)) {
      throw new RespError("Malformed RESP array length");
    }
    if (count === -1) {
      return { value: null, nextOffset: lineEnd + 2 };
    }
    const items: RespValue[] = [];
    let cursor = lineEnd + 2;
    for (let i = 0; i < count; i++) {
      const parsed = parseRespReply(buf, cursor);
      if (!parsed) return null;
      items.push(parsed.value);
      cursor = parsed.nextOffset;
    }
    return { value: items, nextOffset: cursor };
  }

  throw new RespError(`Unsupported RESP prefix: ${prefix}`);
}

export class RedisClient {
  private url: string;
  private parsed: ParsedRedisUrl | null;
  private socket: net.Socket | tls.TLSSocket | null = null;
  private connectPromise: Promise<net.Socket | tls.TLSSocket> | null = null;
  private recvBuffer: Buffer = Buffer.alloc(0);
  private pending: PendingCommand[] = [];
  private closed = false;

  constructor(url: string) {
    this.url = url.trim();
    this.parsed = parseRedisUrl(this.url);
  }

  get configured(): boolean {
    return Boolean(this.parsed);
  }

  matchesUrl(rawUrl: string): boolean {
    return this.url === rawUrl.trim();
  }

  private rejectAllPending(err: Error): void {
    const items = this.pending.splice(0, this.pending.length);
    for (const item of items) {
      clearTimeout(item.timer);
      item.reject(err);
    }
  }

  private cleanupSocket(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.destroy();
      this.socket = null;
    }
    this.connectPromise = null;
    this.recvBuffer = Buffer.alloc(0);
  }

  private async ensureSocket(): Promise<net.Socket | tls.TLSSocket> {
    if (this.closed) {
      throw new Error("Redis client closed");
    }
    if (!this.parsed) {
      throw new Error("Invalid REDIS_URL");
    }
    if (this.socket && !this.socket.destroyed) {
      return this.socket;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    const target = this.parsed;
    this.connectPromise = new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
      let settled = false;
      const sock = target.tls
        ? tls.connect({
            host: target.host,
            port: target.port,
            servername: target.host,
          })
        : net.createConnection({
            host: target.host,
            port: target.port,
          });
      sock.setNoDelay(true);
      if (typeof sock.unref === "function") {
        sock.unref();
      }

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        sock.destroy();
        this.connectPromise = null;
        reject(new Error("Redis connection timeout"));
      }, 1200);

      sock.on("data", (chunk: Buffer) => {
        this.recvBuffer =
          this.recvBuffer.length === 0 ? chunk : Buffer.concat([this.recvBuffer, chunk]);
        this.drainReplies();
      });

      sock.on("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          sock.destroy();
          this.connectPromise = null;
          reject(err instanceof Error ? err : new Error("Redis socket error"));
          return;
        }
        this.cleanupSocket();
        this.rejectAllPending(err instanceof Error ? err : new Error("Redis connection lost"));
      });

      sock.on("close", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.connectPromise = null;
          reject(new Error("Redis connection closed"));
          return;
        }
        this.cleanupSocket();
        this.rejectAllPending(new Error("Redis connection closed"));
      });

      const onConnected = async () => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        this.socket = sock;
        this.connectPromise = null;
        try {
          if (target.password) {
            const authArgs = target.username
              ? ["AUTH", target.username, target.password]
              : ["AUTH", target.password];
            await this.sendDirect(sock, authArgs, 1200);
          }
          resolve(sock);
        } catch (err) {
          this.cleanupSocket();
          reject(err instanceof Error ? err : new Error("Redis auth failed"));
        }
      };

      sock.once(target.tls ? "secureConnect" : "connect", () => {
        void onConnected();
      });
    });

    return this.connectPromise;
  }

  private drainReplies(): void {
    while (this.pending.length > 0) {
      let parsed: { value: RespValue; nextOffset: number } | null;
      try {
        parsed = parseRespReply(this.recvBuffer, 0);
      } catch (err) {
        this.cleanupSocket();
        this.rejectAllPending(err instanceof Error ? err : new Error("RESP parse error"));
        return;
      }
      if (!parsed) break;
      this.recvBuffer =
        parsed.nextOffset >= this.recvBuffer.length
          ? Buffer.alloc(0)
          : this.recvBuffer.subarray(parsed.nextOffset);

      const next = this.pending.shift();
      if (!next) break;
      clearTimeout(next.timer);
      if (parsed.value instanceof RespError) {
        next.reject(parsed.value);
      } else {
        next.resolve(parsed.value);
      }
    }
  }

  private sendDirect(
    sock: net.Socket | tls.TLSSocket,
    args: string[],
    timeoutMs = 1000,
  ): Promise<RespValue> {
    return new Promise<RespValue>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.pending.findIndex((p) => p.timer === timer);
        if (idx !== -1) this.pending.splice(idx, 1);
        this.cleanupSocket();
        reject(new Error("Redis command timeout"));
      }, timeoutMs);
      this.pending.push({ resolve, reject, timer });
      sock.write(encodeRespCommand(args));
    });
  }

  async command(args: string[], timeoutMs = 1000): Promise<RespValue> {
    const sock = await this.ensureSocket();
    return this.sendDirect(sock, args, timeoutMs);
  }

  async get(key: string): Promise<string | null> {
    if (!this.configured) return null;
    try {
      const res = await this.command(["GET", key]);
      return typeof res === "string" ? res : null;
    } catch {
      return null;
    }
  }

  async setEx(key: string, ttlSeconds: number, value: string): Promise<boolean> {
    if (!this.configured) return false;
    const ttl = Math.max(1, Math.floor(ttlSeconds));
    try {
      const res = await this.command(["SET", key, value, "EX", String(ttl)]);
      return res === "OK";
    } catch {
      return false;
    }
  }

  async del(...keys: string[]): Promise<number> {
    if (!this.configured || keys.length === 0) return 0;
    try {
      const res = await this.command(["DEL", ...keys]);
      return typeof res === "number" ? res : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Increments a shared rate-limit bucket key and ensures expiry windowMs.
   * Returns null if Redis is unavailable so callers can gracefully fall back.
   */
  async incrRateWindow(
    key: string,
    windowMs: number,
  ): Promise<{ count: number; resetAtMs: number } | null> {
    if (!this.configured) return null;
    const boundedWindowMs = Math.max(1000, Math.floor(windowMs));
    try {
      const countRaw = await this.command(["INCR", key]);
      if (typeof countRaw !== "number") return null;
      let pttlRaw = await this.command(["PTTL", key]);
      let pttl = typeof pttlRaw === "number" ? pttlRaw : -1;
      if (countRaw === 1 || pttl < 0) {
        await this.command(["PEXPIRE", key, String(boundedWindowMs)]);
        pttl = boundedWindowMs;
      }
      return {
        count: countRaw,
        resetAtMs: Date.now() + Math.max(0, pttl),
      };
    } catch {
      return null;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.rejectAllPending(new Error("Redis client closed"));
    this.cleanupSocket();
  }
}

const globalForRedis = globalThis as typeof globalThis & {
  __momkenRedisClient?: RedisClient;
};

export function isRedisConfigured(): boolean {
  return Boolean(parseRedisUrl(process.env.REDIS_URL?.trim() ?? ""));
}

export function getRedisClient(): RedisClient | null {
  const rawUrl = process.env.REDIS_URL?.trim() ?? "";
  if (!rawUrl) {
    if (globalForRedis.__momkenRedisClient) {
      void globalForRedis.__momkenRedisClient.close();
      globalForRedis.__momkenRedisClient = undefined;
    }
    return null;
  }
  if (globalForRedis.__momkenRedisClient && globalForRedis.__momkenRedisClient.matchesUrl(rawUrl)) {
    return globalForRedis.__momkenRedisClient.configured
      ? globalForRedis.__momkenRedisClient
      : null;
  }
  if (globalForRedis.__momkenRedisClient) {
    void globalForRedis.__momkenRedisClient.close();
  }
  const client = new RedisClient(rawUrl);
  globalForRedis.__momkenRedisClient = client;
  return client.configured ? client : null;
}

export async function closeRedisClient(): Promise<void> {
  if (globalForRedis.__momkenRedisClient) {
    const client = globalForRedis.__momkenRedisClient;
    globalForRedis.__momkenRedisClient = undefined;
    await client.close();
  }
}
