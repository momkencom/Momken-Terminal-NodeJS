import assert from "node:assert/strict";
import test from "node:test";
import {
  csvCell,
  formatCurrencyCents,
  formatLatencyMs,
  formatUptime,
  isAdminRole,
  parseUserAgentShort,
} from "./format.ts";
import { computeBackoffDelayMs } from "./sse-reconnect.ts";

test("isAdminRole allows only admin and super_admin", () => {
  assert.equal(isAdminRole("admin"), true);
  assert.equal(isAdminRole("super_admin"), true);
  assert.equal(isAdminRole("ADMIN"), true);
  assert.equal(isAdminRole("user"), false);
  assert.equal(isAdminRole("auditor"), false);
  assert.equal(isAdminRole(""), false);
  assert.equal(isAdminRole(null), false);
});

test("formatUptime formats Arabic and English durations cleanly", () => {
  assert.equal(formatUptime(45, "en"), "45s");
  assert.equal(formatUptime(45, "ar"), "45ث");
  assert.equal(formatUptime(125, "en"), "2m 5s");
  assert.equal(formatUptime(3660, "ar"), "1س 1د");
  assert.equal(formatUptime(90000, "en"), "1d 1h");
  assert.equal(formatUptime(-1, "en"), "—");
});

test("formatLatencyMs and formatCurrencyCents produce expected output", () => {
  assert.equal(formatLatencyMs(0.42), "0.42 ms");
  assert.equal(formatLatencyMs(4.26), "4.3 ms");
  assert.equal(formatLatencyMs(18.4), "18 ms");
  assert.equal(formatLatencyMs(null), "—");
  assert.equal(formatCurrencyCents(4900), "$49");
  assert.equal(formatCurrencyCents(4950), "$49.50");
});

test("csvCell escapes embedded double quotes", () => {
  assert.equal(csvCell('hello "world"'), '"hello ""world"""');
});

test("parseUserAgentShort detects browser and OS concisely", () => {
  assert.equal(
    parseUserAgentShort("Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit Chrome/120"),
    "Chrome · macOS",
  );
  assert.equal(parseUserAgentShort(""), "Unknown client");
});

test("computeBackoffDelayMs grows exponentially and caps at maxDelayMs", () => {
  assert.equal(computeBackoffDelayMs(0, { baseDelayMs: 1000, maxDelayMs: 10000, jitterRatio: 0 }), 1000);
  assert.equal(computeBackoffDelayMs(1, { baseDelayMs: 1000, maxDelayMs: 10000, jitterRatio: 0 }), 2000);
  assert.equal(computeBackoffDelayMs(4, { baseDelayMs: 1000, maxDelayMs: 10000, jitterRatio: 0 }), 10000);
});
