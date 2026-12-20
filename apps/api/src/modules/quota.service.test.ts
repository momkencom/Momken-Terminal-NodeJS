import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDailyUsageSeries,
  buildQuotaErrorPayload,
  evaluateQuotaLimit,
} from "./quota.service";

test("evaluateQuotaLimit accurately enforces strict upper bounds and percentage clamping", () => {
  const below = evaluateQuotaLimit("devices", 1, 3);
  assert.equal(below.allowed, true);
  assert.equal(below.remaining, 2);
  assert.equal(below.percent, 33);

  const atLimit = evaluateQuotaLimit("gateways", 2, 2);
  assert.equal(atLimit.allowed, false);
  assert.equal(atLimit.remaining, 0);
  assert.equal(atLimit.percent, 100);

  const overLimit = evaluateQuotaLimit("upstreams", 9, 5);
  assert.equal(overLimit.allowed, false);
  assert.equal(overLimit.remaining, 0);
  assert.equal(overLimit.percent, 100);
});

test("buildQuotaErrorPayload returns structured upgrade URL and distinct rate-limit code", () => {
  const devQuota = evaluateQuotaLimit("devices", 3, 3);
  const devErr = buildQuotaErrorPayload(devQuota, "Free");
  assert.equal(devErr.code, "PLAN_QUOTA_EXCEEDED");
  assert.equal(devErr.upgrade_url, "/settings/billing");
  assert.match(devErr.message, /Free/);
  assert.match(devErr.message, /3\/3/);

  const rateQuota = evaluateQuotaLimit("calls_per_min", 30, 30);
  const rateErr = buildQuotaErrorPayload(rateQuota, "Starter");
  assert.equal(rateErr.code, "PLAN_RATE_LIMIT_EXCEEDED");
  assert.equal(rateErr.resource, "calls_per_min");
});

test("buildDailyUsageSeries groups calls and blocked verdicts across 7-day window", () => {
  const now = Date.parse("2026-12-19T12:00:00.000Z");
  const series = buildDailyUsageSeries(
    [
      "2026-12-19T08:00:00.000Z",
      "2026-12-19T09:00:00.000Z",
      "2026-12-17T10:00:00.000Z",
      "2026-11-01T10:00:00.000Z", // outside window
    ],
    ["allowed", "blocked_firewall", "rate_limited", "allowed"],
    7,
    now,
  );
  assert.equal(series.length, 7);
  const today = series[series.length - 1];
  assert.equal(today.date, "2026-12-19");
  assert.equal(today.calls, 2);
  assert.equal(today.blocked, 1);

  const twoDaysAgo = series[series.length - 3];
  assert.equal(twoDaysAgo.date, "2026-12-17");
  assert.equal(twoDaysAgo.calls, 1);
  assert.equal(twoDaysAgo.blocked, 1);
});
