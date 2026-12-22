import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";

import type * as NestHandlerMod from "../src/nest-handler";
// @ts-expect-error Compiled JS output has declarations disabled
import * as dbIndexMod from "../dist/db/index.js";
// @ts-expect-error Compiled JS output has declarations disabled
import * as dbRepoMod from "../dist/db/repository.js";
// @ts-expect-error Compiled JS output has declarations disabled
import * as pgSchema from "../dist/db/schema.pg.js";
// @ts-expect-error Compiled JS output has declarations disabled
import * as redisClientMod from "../dist/common/redis-client.js";
// @ts-expect-error Compiled JS output has declarations disabled
import * as liveEventsMod from "../dist/modules/live-events.service.js";

// @ts-expect-error Compiled JS output has declarations disabled
import * as hostLoaderMod from "../dist/terminal-engine/host-loader.js";

const { closeDatabase, getDatabase } = dbIndexMod as typeof import("../src/db/index");
const {
  firstRow,
  getAsyncDb,
  isUniqueConstraintError,
  reconcileDatabaseStartupAsync,
  seedSubscriptionPlansAsync,
  wrapSqliteAsAsync,
} = dbRepoMod as typeof import("../src/db/repository");
const { closeRedisClient } = redisClientMod as typeof import("../src/common/redis-client");
const { emitAlertUpdatedEvent, emitAuditLoggedEvent, emitJobUpdatedEvent } =
  liveEventsMod as typeof import("../src/modules/live-events.service");
const { recordAuditEvent } =
  hostLoaderMod as typeof import("../src/terminal-engine/host-loader");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "momken-dual-redis-sse-test-"));
const dbPath = path.join(tmpDir, "test.sqlite");
const signingKeyPath = path.join(tmpDir, "privileged-ed25519.pem");
const signingKeyPair = crypto.generateKeyPairSync("ed25519");
fs.writeFileSync(
  signingKeyPath,
  signingKeyPair.privateKey.export({ type: "pkcs8", format: "pem" }),
  { mode: 0o600 },
);
fs.chmodSync(signingKeyPath, 0o600);

process.env.PRIVILEGED_SIGNING_KEY_ID = "test-ed25519-key";
process.env.PRIVILEGED_SIGNING_PRIVATE_KEY_FILE = signingKeyPath;
process.env.SQLITE_DB_PATH = dbPath;
process.env.CREDENTIAL_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.REGISTRATION_MODE = "open";

interface MockRedisState {
  kv: Map<string, { value: string; expiresAt: number | null }>;
  commands: string[][];
}

function parseRespCommands(buffer: Buffer): { commands: string[][]; remaining: Buffer } {
  const commands: string[][] = [];
  let offset = 0;

  while (offset < buffer.length) {
    if (buffer[offset] !== 42) {
      break;
    }
    const lineEnd = buffer.indexOf("\r\n", offset);
    if (lineEnd === -1) break;
    const count = Number.parseInt(buffer.subarray(offset + 1, lineEnd).toString("utf8"), 10);
    if (!Number.isFinite(count) || count < 0) break;

    let cursor = lineEnd + 2;
    const args: string[] = [];
    let incomplete = false;
    for (let i = 0; i < count; i += 1) {
      if (cursor >= buffer.length || buffer[cursor] !== 36) {
        incomplete = true;
        break;
      }
      const lenEnd = buffer.indexOf("\r\n", cursor);
      if (lenEnd === -1) {
        incomplete = true;
        break;
      }
      const len = Number.parseInt(buffer.subarray(cursor + 1, lenEnd).toString("utf8"), 10);
      const valStart = lenEnd + 2;
      const valEnd = valStart + len;
      if (buffer.length < valEnd + 2) {
        incomplete = true;
        break;
      }
      args.push(buffer.subarray(valStart, valEnd).toString("utf8"));
      cursor = valEnd + 2;
    }
    if (incomplete) break;
    commands.push(args);
    offset = cursor;
  }

  return { commands, remaining: buffer.subarray(offset) };
}

function startMockRedisServer(): Promise<{
  port: number;
  state: MockRedisState;
  close: () => Promise<void>;
}> {
  const state: MockRedisState = {
    kv: new Map(),
    commands: [],
  };

  const server = net.createServer((socket) => {
    let recv: Buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      recv = Buffer.concat([recv, chunk]);
      const parsed = parseRespCommands(recv);
      recv = parsed.remaining;

      for (const args of parsed.commands) {
        state.commands.push(args);
        const cmd = (args[0] ?? "").toUpperCase();
        if (cmd === "PING") {
          socket.write("+PONG\r\n");
        } else if (cmd === "AUTH") {
          socket.write("+OK\r\n");
        } else if (cmd === "GET") {
          const key = args[1] ?? "";
          const entry = state.kv.get(key);
          if (!entry || (entry.expiresAt !== null && entry.expiresAt <= Date.now())) {
            state.kv.delete(key);
            socket.write("$-1\r\n");
          } else {
            const buf = Buffer.from(entry.value, "utf8");
            socket.write(`$${buf.byteLength}\r\n`);
            socket.write(buf);
            socket.write("\r\n");
          }
        } else if (cmd === "SET") {
          const key = args[1] ?? "";
          const value = args[2] ?? "";
          let expiresAt: number | null = null;
          for (let i = 3; i < args.length; i += 1) {
            if (args[i]?.toUpperCase() === "EX" && args[i + 1]) {
              const sec = Number.parseInt(args[i + 1], 10);
              if (Number.isFinite(sec) && sec > 0) {
                expiresAt = Date.now() + sec * 1000;
              }
              i += 1;
            }
          }
          state.kv.set(key, { value, expiresAt });
          socket.write("+OK\r\n");
        } else if (cmd === "DEL") {
          let deleted = 0;
          for (const key of args.slice(1)) {
            if (state.kv.delete(key)) deleted += 1;
          }
          socket.write(`:${deleted}\r\n`);
        } else if (cmd === "INCR") {
          const key = args[1] ?? "";
          const existing = state.kv.get(key);
          let nextVal = 1;
          let expiresAt: number | null = null;
          if (existing && (existing.expiresAt === null || existing.expiresAt > Date.now())) {
            nextVal = (Number.parseInt(existing.value, 10) || 0) + 1;
            expiresAt = existing.expiresAt;
          }
          state.kv.set(key, { value: String(nextVal), expiresAt });
          socket.write(`:${nextVal}\r\n`);
        } else if (cmd === "PTTL") {
          const key = args[1] ?? "";
          const existing = state.kv.get(key);
          if (!existing) {
            socket.write(":-2\r\n");
          } else if (existing.expiresAt === null) {
            socket.write(":-1\r\n");
          } else {
            const rem = existing.expiresAt - Date.now();
            if (rem <= 0) {
              state.kv.delete(key);
              socket.write(":-2\r\n");
            } else {
              socket.write(`:${rem}\r\n`);
            }
          }
        } else if (cmd === "PEXPIRE") {
          const key = args[1] ?? "";
          const ms = Number.parseInt(args[2] ?? "0", 10);
          const existing = state.kv.get(key);
          if (!existing) {
            socket.write(":0\r\n");
          } else {
            existing.expiresAt = Date.now() + Math.max(0, ms);
            socket.write(":1\r\n");
          }
        } else {
          socket.write("-ERR unsupported command\r\n");
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        state,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}

function extractSessionCookie(res: Response): string {
  for (const line of res.headers.getSetCookie()) {
    const match = line.match(/^(momken_session=[^;]+)/);
    if (match) return match[1];
  }
  return "";
}

async function readSseUntil(
  url: string,
  cookie: string,
  predicate: (raw: string) => boolean,
  trigger?: () => void,
): Promise<{ status: number; contentType: string | null; raw: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      headers: cookie ? { cookie } : undefined,
      signal: controller.signal,
    });
    if (res.status !== 200 || !res.body) {
      return { status: res.status, contentType: res.headers.get("content-type"), raw: "" };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let raw = "";
    let triggered = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
      if (!triggered && raw.includes("event:")) {
        triggered = true;
        trigger?.();
      }
      if (predicate(raw)) {
        controller.abort();
        break;
      }
    }
    return { status: res.status, contentType: res.headers.get("content-type"), raw };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw err;
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

let server: http.Server;
let baseUrl = "";
let mockRedis: Awaited<ReturnType<typeof startMockRedisServer>>;

before(async () => {
  mockRedis = await startMockRedisServer();
  process.env.REDIS_URL = `redis://127.0.0.1:${mockRedis.port}/0`;

  // @ts-expect-error Compiled JS output has declarations disabled
  const handlerMod = (await import("../dist/nest-handler.js")) as typeof NestHandlerMod;
  const app = await handlerMod.getNestExpressHandler();
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const setupRes = await fetch(`${baseUrl}/api/v1/auth/setup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@example.com",
      display_name: "System Admin",
      password: "InitialAdminPass#2026!",
    }),
  });
  assert.equal(setupRes.status, 201, "Expected initial admin setup to succeed");
});

after(async () => {
  await closeRedisClient();
  delete process.env.REDIS_URL;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mockRedis.close();
  await closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("wrapSqliteAsAsync serializes concurrent transactions and rolls back nested savepoints cleanly", async () => {
  const localDbPath = path.join(tmpDir, "tx-mutex.sqlite");
  const { sqlite, db: rawDb } = getDatabase(localDbPath);
  try {
    const asyncDb = wrapSqliteAsAsync(sqlite, rawDb);
    sqlite.exec(
      "CREATE TABLE IF NOT EXISTS tx_probe (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL)",
    );

    // Concurrent transactions must run sequentially via the Promise mutex without overlap error
    await Promise.all([
      asyncDb.transaction(async () => {
        await new Promise((r) => setTimeout(r, 15));
        sqlite.prepare("INSERT INTO tx_probe (label) VALUES (?)").run("tx-1");
      }),
      asyncDb.transaction(async () => {
        await new Promise((r) => setTimeout(r, 5));
        sqlite.prepare("INSERT INTO tx_probe (label) VALUES (?)").run("tx-2");
      }),
    ]);

    // Outer commit succeeds while inner nested savepoint throws and rolls back cleanly
    await asyncDb.transaction(async (tx) => {
      sqlite.prepare("INSERT INTO tx_probe (label) VALUES (?)").run("outer-keep");
      await assert.rejects(
        tx.transaction(async () => {
          sqlite.prepare("INSERT INTO tx_probe (label) VALUES (?)").run("inner-rollback");
          throw new Error("boom");
        }),
        /boom/,
      );
    });

    const rows = sqlite
      .prepare("SELECT label FROM tx_probe ORDER BY id ASC")
      .all() as Array<{ label: string }>;
    assert.deepEqual(
      rows.map((r) => r.label),
      ["tx-1", "tx-2", "outer-keep"],
    );
  } finally {
    sqlite.close();
  }
});

test("getAsyncDb routes transparently to PostgreSQL schema and driver when dialect is postgres", async () => {
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const fakePool = {
    query: async (
      config: string | { text: string; values?: unknown[]; rowMode?: string },
      extraValues?: unknown[],
    ) => {
      const text = typeof config === "string" ? config : config.text;
      const values =
        typeof config === "string" ? (extraValues ?? []) : (config.values ?? extraValues ?? []);
      const rowMode = typeof config === "string" ? undefined : config.rowMode;
      queries.push({ text, values });
      // Drizzle pg rowMode === "array" returns rows as ordered column arrays
      if (rowMode === "array") {
        return {
          rows: [
            [
              "plan_pro",
              "pro",
              "Pro",
              "Pro tier",
              2900,
              100,
              10,
              50,
              1000,
              true,
              "2026-01-01T00:00:00.000Z",
              "2026-01-01T00:00:00.000Z",
            ],
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    end: async () => {},
  };

  const g = globalThis as typeof globalThis & {
    __momkenPostgresDb?: { pool: unknown; db: unknown };
    __momkenActiveDialect?: "sqlite" | "postgres";
  };
  const prevDialect = g.__momkenActiveDialect;
  const prevPg = g.__momkenPostgresDb;
  try {
    g.__momkenPostgresDb = {
      pool: fakePool,
      db: drizzlePg(fakePool as never, { schema: pgSchema }),
    };
    g.__momkenActiveDialect = "postgres";

    const ctx = getAsyncDb();
    assert.equal(ctx.dialect, "postgres");
    const row = firstRow(
      await ctx.db
        .select()
        .from(ctx.tables.subscriptionPlans)
        .where(eq(ctx.tables.subscriptionPlans.id, "plan_pro"))
        .limit(1),
    );
    assert.ok(row);
    assert.equal(row.id, "plan_pro");
    assert.equal(row.name, "Pro");
    assert.equal(queries.length, 1);
    assert.match(queries[0].text, /"subscription_plans"/);
    assert.deepEqual(queries[0].values, ["plan_pro", 1]);
  } finally {
    g.__momkenActiveDialect = prevDialect;
    g.__momkenPostgresDb = prevPg;
  }
});

test("isUniqueConstraintError identifies SQLite and PostgreSQL unique violations while ignoring non-constraint errors", () => {
  // SQLite error codes and messages
  assert.equal(isUniqueConstraintError({ code: "SQLITE_CONSTRAINT_UNIQUE" }), true);
  assert.equal(isUniqueConstraintError({ code: "SQLITE_CONSTRAINT_PRIMARYKEY" }), true);
  assert.equal(isUniqueConstraintError(new Error("UNIQUE constraint failed: secrets.name, secrets.scope")), true);
  assert.equal(isUniqueConstraintError(new Error("PRIMARY KEY constraint failed: users.id")), true);

  // PostgreSQL SQLSTATE 23505
  assert.equal(isUniqueConstraintError({ code: "23505" }), true);
  assert.equal(isUniqueConstraintError(new Error("duplicate key value violates unique constraint")), true);

  // Nested in .cause (Drizzle/pg driver wrapping)
  const wrappedPgError = new Error("QueryFailed");
  (wrappedPgError as unknown as { cause: { code: string } }).cause = { code: "23505" };
  assert.equal(isUniqueConstraintError(wrappedPgError), true);

  // Non-constraint errors must return false
  assert.equal(isUniqueConstraintError(new Error("connection terminated unexpectedly")), false);
  assert.equal(isUniqueConstraintError({ code: "ECONNREFUSED" }), false);
  assert.equal(isUniqueConstraintError(null), false);
  assert.equal(isUniqueConstraintError(undefined), false);
});

test("reconcileDatabaseStartupAsync performs dual-dialect startup cleanup and seeding across SQLite and PostgreSQL", async () => {
  const localDbPath = path.join(tmpDir, "reconcile-test.sqlite");
  const { sqlite, db: rawDb } = getDatabase(localDbPath);
  try {
    const asyncDb = wrapSqliteAsAsync(sqlite, rawDb);
    const now = new Date().toISOString();

    // Create a dummy user, host, running remote job, and active terminal session in SQLite
    sqlite.prepare("INSERT INTO users (id, email, name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      "usr_reconcile_test",
      "reconcile@example.com",
      "Reconcile Tester",
      "admin",
      now,
      now,
    );
    sqlite.prepare(
      "INSERT INTO hosts (id, user_id, name, hostname, port, username, auth_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("host_test", "usr_reconcile_test", "Test Host", "127.0.0.1", 22, "root", "password", now, now);
    sqlite.prepare(
      "INSERT INTO remote_jobs (id, user_id, token_id, host_id, command, status, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("job_orphaned_1", "usr_reconcile_test", "tok_1", "host_test", "sleep 100", "running", now);
    sqlite.prepare(
      "INSERT INTO terminal_sessions (id, user_id, host_id, state, cols, rows, transport_type, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("session_orphaned_1", "usr_reconcile_test", "host_test", "active", 80, 24, "ssh", now);

    // Run reconciliation on SQLite
    await reconcileDatabaseStartupAsync({
      db: asyncDb,
      tables: (dbIndexMod as unknown as { schema: never }).schema,
      dialect: "sqlite",
    });

    const jobRow = sqlite.prepare("SELECT status FROM remote_jobs WHERE id = ?").get("job_orphaned_1") as { status: string };
    assert.equal(jobRow.status, "stopped", "Expected orphaned running job to be marked stopped");

    const sessionRow = sqlite.prepare("SELECT state FROM terminal_sessions WHERE id = ?").get("session_orphaned_1") as { state: string };
    assert.equal(sessionRow.state, "closed", "Expected orphaned active terminal session to be marked closed");

    const planCount = sqlite.prepare("SELECT count(*) as count FROM subscription_plans").get() as { count: number };
    assert.ok(planCount.count >= 3, "Expected default subscription plans to be seeded");

    // Also run reconciliation against mock PostgreSQL pool to verify PG query generation
    const pgQueries: Array<{ text: string; values: unknown[] }> = [];
    const fakePgPool = {
      query: async (
        config: string | { text: string; values?: unknown[]; rowMode?: string },
        extraValues?: unknown[],
      ) => {
        const text = typeof config === "string" ? config : config.text;
        const values = typeof config === "string" ? (extraValues ?? []) : (config.values ?? extraValues ?? []);
        pgQueries.push({ text, values });
        return { rows: [], rowCount: 0 };
      },
      end: async () => {},
    };

    const pgDb = drizzlePg(fakePgPool as never, { schema: pgSchema });
    await reconcileDatabaseStartupAsync({
      db: pgDb as never,
      tables: pgSchema as never,
      dialect: "postgres",
    });

    // Verify PostgreSQL queries updated remote_jobs, terminal_sessions, and seeded plans
    assert.ok(
      pgQueries.some((q) => q.text.includes('"remote_jobs"') && q.text.includes('"status"')),
      "Expected PostgreSQL query updating orphaned remote_jobs",
    );
    assert.ok(
      pgQueries.some((q) => q.text.includes('"terminal_sessions"') && q.text.includes('"state"')),
      "Expected PostgreSQL query updating orphaned terminal_sessions",
    );
    assert.ok(
      pgQueries.some((q) => q.text.includes('"subscription_plans"')),
      "Expected PostgreSQL query seeding subscription_plans",
    );
  } finally {
    sqlite.close();
  }
});


test("Redis caches web sessions across requests, invalidates on logout, and enforces distributed MCP rate limits", async () => {
  mockRedis.state.commands.length = 0;
  mockRedis.state.kv.clear();

  // Register a user and verify login cookie + session caching
  const signupRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "redis-user@example.com",
      name: "Redis User",
      password: "StrongPassword#2026!",
    }),
  });
  assert.equal(signupRes.status, 201);
  const cookie = extractSessionCookie(signupRes);
  assert.ok(cookie.startsWith("momken_session="));

  // First /auth/me misses Redis and populates momken:sess:*
  const me1 = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie } });
  assert.equal(me1.status, 200);
  const cachedKeys = Array.from(mockRedis.state.kv.keys()).filter((k) =>
    k.startsWith("momken:sess:"),
  );
  assert.equal(cachedKeys.length, 1);

  // Second /auth/me reads session from Redis cache
  const getCommandsBefore = mockRedis.state.commands.filter((c) => c[0] === "GET").length;
  const me2 = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie } });
  assert.equal(me2.status, 200);
  const getCommandsAfter = mockRedis.state.commands.filter((c) => c[0] === "GET").length;
  assert.ok(getCommandsAfter > getCommandsBefore);

  // Logout invalidates the Redis cache key immediately
  const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
    method: "POST",
    headers: { cookie },
  });
  assert.equal(logoutRes.status, 200);
  assert.equal(mockRedis.state.kv.has(cachedKeys[0]), false);

  // Verify deleted session cannot authenticate
  const meAfterLogout = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie } });
  assert.equal(meAfterLogout.status, 401);

  // Re-login to test Gateway + Redis shared rate limit (free plan default = 20/min)
  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "redis-user@example.com",
      password: "StrongPassword#2026!",
    }),
  });
  assert.equal(loginRes.status, 200);
  const activeCookie = extractSessionCookie(loginRes);

  const overviewRes = await fetch(`${baseUrl}/api/v1/mcp/gateway/overview`, {
    headers: { cookie: activeCookie },
  });
  assert.equal(overviewRes.status, 200);
  const overview = (await overviewRes.json()) as {
    gateways: Array<{ id: string; slug: string }>;
  };
  const gw = overview.gateways[0];
  assert.ok(gw, "Expected default gateway to be provisioned for user");

  const keyCreateRes = await fetch(`${baseUrl}/api/v1/mcp/gateway/gateways/${gw.id}/keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: activeCookie },
    body: JSON.stringify({ name: "rl-key", scopes: ["read"], rate_limit_per_min: 10 }),
  });
  assert.equal(keyCreateRes.status, 201);
  const keyData = (await keyCreateRes.json()) as { id: string; key: string };

  // Pre-seed the fixed window counter at limit (10 rpm), next request hits 11 -> 429
  mockRedis.state.kv.set(`momken:rl:gw:key:${keyData.id}`, {
    value: "10",
    expiresAt: Date.now() + 60_000,
  });

  const rateLimitedRes = await fetch(`${baseUrl}/mcp/gateway/${gw.slug}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${keyData.key}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert.equal(rateLimitedRes.status, 429);
  assert.ok(
    mockRedis.state.commands.some(
      (c) => c[0] === "INCR" && (c[1] ?? "").startsWith(`momken:rl:gw:key:${keyData.id}`),
    ),
  );
});

test("SSE endpoints enforce RBAC and stream real-time user jobs/alerts and admin system status", async () => {
  // Unauthenticated /api/v1/events/stream -> 401
  const unauthEvents = await fetch(`${baseUrl}/api/v1/events/stream`);
  assert.equal(unauthEvents.status, 401);

  // Admin account was seeded first on startup
  const adminLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@example.com",
      password: "InitialAdminPass#2026!",
    }),
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = extractSessionCookie(adminLogin);
  const adminMe = (await (
    await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie: adminCookie } })
  ).json()) as { id: string };

  // Regular user registered earlier must get 403 on admin system-status stream
  const userLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "redis-user@example.com",
      password: "StrongPassword#2026!",
    }),
  });
  const userCookie = extractSessionCookie(userLogin);
  const userMe = (await (
    await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie: userCookie } })
  ).json()) as { id: string };

  const nonAdminStream = await fetch(`${baseUrl}/api/v1/admin/system-status/stream`, {
    headers: { cookie: userCookie },
  });
  assert.equal(nonAdminStream.status, 403);

  // Admin status stream yields initial `event: status` + `event: operational` and pushes fresh `event: operational` on job/alert updates
  let adminRaw = "";
  const adminCtl = new AbortController();
  const adminTimer = setTimeout(() => adminCtl.abort(), 5000);
  try {
    const res = await fetch(`${baseUrl}/api/v1/admin/system-status/stream`, {
      headers: { cookie: adminCookie },
      signal: adminCtl.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let triggeredLivePush = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      adminRaw += decoder.decode(value, { stream: true });
      const opMatches = adminRaw.match(/event: operational\n/g) ?? [];
      if (!triggeredLivePush && adminRaw.includes("event: status") && opMatches.length >= 1) {
        triggeredLivePush = true;
        emitJobUpdatedEvent(userMe.id, {
          source: "remote_job",
          jobId: "admin-op-trigger-1",
          status: "running",
          updatedAt: new Date().toISOString(),
        });
        emitAlertUpdatedEvent(userMe.id, {
          hostId: "host-op-1",
          alertId: 99,
          status: "active",
          severity: "warning",
          metric: "memory_percent",
          updatedAt: new Date().toISOString(),
        });
      }
      if (adminRaw.includes("event: status") && opMatches.length >= 2) {
        adminCtl.abort();
        break;
      }
    }
  } catch (err) {
    if (!(err instanceof Error && err.name === "AbortError")) throw err;
  } finally {
    clearTimeout(adminTimer);
  }
  const sseBlocks = adminRaw.split("\n\n").filter((block) => block.trim().length > 0);
  const statusBlock = sseBlocks.find((block) => block.includes("event: status"));
  assert.ok(statusBlock, `Expected SSE status block, got: ${adminRaw}`);
  const statusDataLine = statusBlock
    .split("\n")
    .find((line) => line.startsWith("data: "));
  assert.ok(statusDataLine, `Expected SSE status data line, got: ${statusBlock}`);
  const parsedStatus = JSON.parse(statusDataLine.slice(6)) as {
    overall_status: string;
    database: { engine: string; status: string };
    redis: { status: string };
  };
  assert.equal(parsedStatus.database.engine, "sqlite");
  assert.equal(parsedStatus.database.status, "connected");
  assert.equal(parsedStatus.redis.status, "connected");
  assert.equal(parsedStatus.overall_status, "healthy");

  const operationalBlocks = sseBlocks.filter((block) => block.includes("event: operational"));
  assert.ok(
    operationalBlocks.length >= 2,
    `Expected initial + triggered event: operational blocks, got ${operationalBlocks.length} in: ${adminRaw}`,
  );
  const opDataLine = operationalBlocks[0]
    .split("\n")
    .find((line) => line.startsWith("data: "));
  assert.ok(opDataLine, `Expected SSE operational data line, got: ${operationalBlocks[0]}`);
  const parsedOperational = JSON.parse(opDataLine.slice(6)) as {
    agents_online: number;
    active_alerts: number;
    running_jobs: number;
    devices_total: number;
    circuits_open: number;
    pending_approvals: number;
    firewall_blocks_24h: number;
    updated_at: string;
  };
  assert.equal(typeof parsedOperational.agents_online, "number");
  assert.equal(typeof parsedOperational.active_alerts, "number");
  assert.equal(typeof parsedOperational.running_jobs, "number");
  assert.equal(typeof parsedOperational.devices_total, "number");
  assert.equal(typeof parsedOperational.circuits_open, "number");
  assert.equal(typeof parsedOperational.pending_approvals, "number");
  assert.equal(typeof parsedOperational.firewall_blocks_24h, "number");
  assert.ok(parsedOperational.updated_at.length > 0);

  // User SSE stream receives connected + user-scoped job.updated + alert.updated, ignoring other user's events
  let eventsRaw = "";
  const eventsCtl = new AbortController();
  const eventsTimer = setTimeout(() => eventsCtl.abort(), 4000);
  try {
    const res = await fetch(`${baseUrl}/api/v1/events/stream`, {
      headers: { cookie: userCookie },
      signal: eventsCtl.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let emitted = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      eventsRaw += decoder.decode(value, { stream: true });
      if (!emitted && eventsRaw.includes("event: connected")) {
        emitted = true;
        // Emit to another user (should NOT leak to userCookie stream)
        emitJobUpdatedEvent(adminMe.id, {
          source: "remote_job",
          jobId: "other-user-secret-job",
          status: "finished",
          updatedAt: new Date().toISOString(),
        });
        // Emit job & alert updates to userMe
        emitJobUpdatedEvent(userMe.id, {
          source: "remote_job",
          jobId: "job-sse-1",
          hostId: "host-1",
          status: "finished",
          updatedAt: new Date().toISOString(),
        });
        emitAlertUpdatedEvent(userMe.id, {
          hostId: "host-1",
          alertId: 42,
          status: "active",
          severity: "critical",
          metric: "cpu_percent",
          updatedAt: new Date().toISOString(),
        });
        // Emit audit events via both recordAuditEvent (DB + SSE) and direct emitter
        emitAuditLoggedEvent(adminMe.id, {
          source: "audit",
          category: "security",
          action: "other-user.secret.rotated",
          status: "ok",
          actor: "user",
          resourceType: "secret",
          resourceId: "sec-other-999",
          createdAt: new Date().toISOString(),
        });
        void recordAuditEvent({
          userId: userMe.id,
          action: "secret.created",
          resourceType: "secret",
          resourceId: "sec-sse-1",
          metadata: { secret_value: "TOP-SECRET-NEVER-LEAK" },
        });
      }
      if (
        eventsRaw.includes("event: job.updated") &&
        eventsRaw.includes("event: alert.updated") &&
        eventsRaw.includes("event: audit.logged")
      ) {
        eventsCtl.abort();
        break;
      }
    }
  } catch (err) {
    if (!(err instanceof Error && err.name === "AbortError")) throw err;
  } finally {
    clearTimeout(eventsTimer);
  }
  assert.match(eventsRaw, /event: connected/);
  assert.match(eventsRaw, /event: job\.updated/);
  assert.match(eventsRaw, /"jobId":"job-sse-1"/);
  assert.match(eventsRaw, /event: alert\.updated/);
  assert.match(eventsRaw, /"alertId":42/);
  assert.match(eventsRaw, /event: audit\.logged/);
  assert.match(eventsRaw, /"action":"secret\.created"/);
  assert.match(eventsRaw, /"category":"security"/);
  assert.ok(!eventsRaw.includes("other-user-secret-job"));
  assert.ok(!eventsRaw.includes("other-user.secret.rotated"));
  assert.ok(!eventsRaw.includes("TOP-SECRET-NEVER-LEAK"));
});
