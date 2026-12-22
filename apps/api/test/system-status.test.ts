import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";

async function loadSystemStatus() {
  // @ts-expect-error Compiled JS output has declarations disabled
  return (await import("../dist/modules/system-status.js")) as typeof import("../src/modules/system-status");
}

test("parseRedisUrl validates redis and rediss URLs safely", async () => {
  const { parseRedisUrl } = await loadSystemStatus();
  assert.equal(parseRedisUrl(""), null);
  assert.equal(parseRedisUrl("http://localhost:6379"), null);
  assert.equal(parseRedisUrl("redis://:pw@bad-port:99999"), null);

  assert.deepEqual(parseRedisUrl("redis://127.0.0.1:6379"), {
    host: "127.0.0.1",
    port: 6379,
    tls: false,
    username: null,
    password: null,
  });

  assert.deepEqual(parseRedisUrl("rediss://default:s3cr%40t@cache.internal:6380"), {
    host: "cache.internal",
    port: 6380,
    tls: true,
    username: "default",
    password: "s3cr@t",
  });
});

test("encodeRespCommand formats RESP2 arrays accurately", async () => {
  const { encodeRespCommand } = await loadSystemStatus();
  assert.equal(encodeRespCommand(["PING"]), "*1\r\n$4\r\nPING\r\n");
  assert.equal(
    encodeRespCommand(["AUTH", "user", "p@ss"]),
    "*3\r\n$4\r\nAUTH\r\n$4\r\nuser\r\n$4\r\np@ss\r\n",
  );
});

test("probeRedis reports not_configured when URL is blank and invalid_url when malformed", async () => {
  const { probeRedis } = await loadSystemStatus();
  const unconfigured = await probeRedis(undefined);
  assert.deepEqual(unconfigured, {
    configured: false,
    status: "not_configured",
    latency_ms: null,
    error_code: null,
  });

  const invalid = await probeRedis("ftp://localhost:6379");
  assert.deepEqual(invalid, {
    configured: true,
    status: "error",
    latency_ms: null,
    error_code: "invalid_url",
  });
});

test("probeRedis connects to mock TCP server with PING and AUTH+PING without leaking secrets", async () => {
  const { probeRedis } = await loadSystemStatus();
  const server = net.createServer((socket) => {
    const state = { authed: false, buf: "" };
    socket.on("data", (chunk) => {
      state.buf += chunk.toString("utf8");
      while (state.buf.includes("\r\n")) {
        if (state.buf.startsWith("*3\r\n") && state.buf.includes("AUTH")) {
          if (state.buf.includes("secret-pass")) {
            state.authed = true;
            socket.write("+OK\r\n");
          } else {
            socket.write("-WRONGPASS invalid username-password pair\r\n");
          }
          state.buf = "";
          continue;
        }
        if (state.buf.includes("PING")) {
          socket.write("+PONG\r\n");
          state.buf = "";
          continue;
        }
        break;
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as net.AddressInfo;

  try {
    const pingRes = await probeRedis(`redis://127.0.0.1:${address.port}`);
    assert.equal(pingRes.configured, true);
    assert.equal(pingRes.status, "connected");
    assert.equal(pingRes.error_code, null);
    assert.equal(typeof pingRes.latency_ms, "number");

    const authOk = await probeRedis(`redis://default:secret-pass@127.0.0.1:${address.port}`);
    assert.equal(authOk.status, "connected");
    assert.equal(authOk.error_code, null);

    const authBad = await probeRedis(`redis://default:wrong-pass@127.0.0.1:${address.port}`);
    assert.equal(authBad.status, "error");
    assert.equal(authBad.error_code, "auth_failed");
    assert.equal(JSON.stringify(authBad).includes("wrong-pass"), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("probeRedis reports connection_refused on closed port", async () => {
  const { probeRedis } = await loadSystemStatus();
  const res = await probeRedis("redis://127.0.0.1:1", { timeoutMs: 400 });
  assert.equal(res.configured, true);
  assert.equal(res.status, "error");
  assert.ok(res.error_code === "connection_refused" || res.error_code === "timeout" || res.error_code === "connection_error");
});

test("measureSqliteHealth, resolveOverallSystemStatus, and collectSystemStatus", async () => {
  const { measureSqliteHealth, resolveOverallSystemStatus, collectSystemStatus } = await loadSystemStatus();
  const okDb = {
    prepare: () => ({ get: () => ({ ok: 1 }) }),
  };
  const failDb = {
    prepare: () => {
      throw new Error("disk io error");
    },
  };

  const healthy = measureSqliteHealth(okDb);
  assert.equal(healthy.engine, "sqlite");
  assert.equal(healthy.status, "connected");
  assert.equal(typeof healthy.latency_ms, "number");

  const broken = measureSqliteHealth(failDb);
  assert.equal(broken.status, "error");
  assert.equal(broken.latency_ms, null);

  assert.equal(
    resolveOverallSystemStatus(healthy, { configured: false, status: "not_configured", latency_ms: null, error_code: null }),
    "healthy",
  );
  assert.equal(
    resolveOverallSystemStatus(healthy, { configured: true, status: "error", latency_ms: null, error_code: "timeout" }),
    "degraded",
  );
  assert.equal(
    resolveOverallSystemStatus(broken, { configured: false, status: "not_configured", latency_ms: null, error_code: null }),
    "error",
  );

  const report = await collectSystemStatus({
    sqlite: okDb,
    redisUrl: "",
    uptimeSeconds: 125,
    now: new Date("2026-12-21T12:05:00.000Z"),
  });
  assert.equal(report.overall_status, "healthy");
  assert.equal(report.uptime_seconds, 125);
  assert.equal(report.started_at, "2026-12-21T12:02:55.000Z");
  assert.equal(report.database.status, "connected");
  assert.equal(report.redis.status, "not_configured");
});
