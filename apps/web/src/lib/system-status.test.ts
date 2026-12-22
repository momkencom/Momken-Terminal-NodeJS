import assert from "node:assert/strict";
import test from "node:test";
import {
  formatDatabaseEngineLabel,
  formatLatencyMs,
  formatUptime,
  getRedisErrorDescription,
  getRedisStatusLabel,
} from "./system-status.ts";

test("formatUptime formats seconds, minutes, hours, and days cleanly in EN and AR", () => {
  assert.equal(formatUptime(null, "en"), "—");
  assert.equal(formatUptime(42, "en"), "42s");
  assert.equal(formatUptime(131, "en"), "2m 11s");
  assert.equal(formatUptime(3665, "en"), "1h 1m");
  assert.equal(formatUptime(90061, "en"), "1d 1h");

  assert.equal(formatUptime(34, "ar"), "34ث");
  assert.equal(formatUptime(125, "ar"), "2د 5ث");
  assert.equal(formatUptime(7320, "ar"), "2س 2د");
  assert.equal(formatUptime(176400, "ar"), "2ي 1س");
});

test("formatLatencyMs rounds sub-millisecond, small, and larger values cleanly", () => {
  assert.equal(formatLatencyMs(null), "—");
  assert.equal(formatLatencyMs(0.142), "0.14 ms");
  assert.equal(formatLatencyMs(4.26), "4.3 ms");
  assert.equal(formatLatencyMs(42.7), "43 ms");
});

test("getRedisStatusLabel and getRedisErrorDescription map real Redis states accurately", () => {
  assert.equal(
    getRedisStatusLabel({ configured: false, status: "not_configured", latency_ms: null, error_code: null }, "en"),
    "Not configured",
  );
  assert.equal(
    getRedisStatusLabel({ configured: false, status: "not_configured", latency_ms: null, error_code: null }, "ar"),
    "غير مهيأ",
  );
  assert.equal(
    getRedisStatusLabel({ configured: true, status: "connected", latency_ms: 1.84, error_code: null }, "en"),
    "1.8 ms",
  );
  assert.equal(
    getRedisStatusLabel({ configured: true, status: "error", latency_ms: null, error_code: "timeout" }, "en"),
    "Disconnected",
  );
  assert.equal(getRedisErrorDescription("auth_failed", "en"), "Redis authentication failed.");
  assert.equal(getRedisErrorDescription("invalid_url", "ar"), "صيغة REDIS_URL غير صالحة. استخدم redis:// أو rediss://.");
  assert.equal(formatDatabaseEngineLabel("sqlite"), "SQLite");
  assert.equal(formatDatabaseEngineLabel("postgres"), "PostgreSQL");
});
