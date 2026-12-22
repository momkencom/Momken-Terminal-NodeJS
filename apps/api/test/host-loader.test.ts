import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

type HostLoaderModule = typeof import("../src/terminal-engine/host-loader");
const require = createRequire(`${process.cwd()}/test/host-loader.test.ts`);
const { AGENT_ONLINE_WINDOW_MS, isAgentOnline } = require("../dist/terminal-engine/host-loader.js") as HostLoaderModule;

test("isAgentOnline evaluates timestamp strings against the online window", () => {
  const now = Date.parse("2026-12-21T00:00:00.000Z");
  const recent = new Date(now - 30_000).toISOString();
  const boundary = new Date(now - AGENT_ONLINE_WINDOW_MS).toISOString();
  const stale = new Date(now - 5 * 60_000).toISOString();
  const futureFar = new Date(now + 5 * 60_000).toISOString();

  assert.equal(isAgentOnline(recent, now), true);
  assert.equal(isAgentOnline(boundary, now), false);
  assert.equal(isAgentOnline(stale, now), false);
  assert.equal(isAgentOnline(futureFar, now), false);
  assert.equal(isAgentOnline("not-a-timestamp", now), false);
  assert.equal(isAgentOnline("", now), false);
  assert.equal(isAgentOnline(null, now), false);
  assert.equal(isAgentOnline(undefined, now), false);
});

test("isAgentOnline evaluates host summary objects consistently", () => {
  const now = Date.parse("2026-12-21T00:00:00.000Z");
  const recent = new Date(now - 10_000).toISOString();
  const stale = new Date(now - 10 * 60_000).toISOString();

  assert.equal(isAgentOnline({ agentOnline: true }, now), true);
  assert.equal(isAgentOnline({ agent_online: true }, now), true);
  assert.equal(isAgentOnline({ agentLastSeenAt: recent }, now), true);
  assert.equal(isAgentOnline({ agent_last_seen_at: stale }, now), false);
  assert.equal(isAgentOnline({ agentOnline: false, agentLastSeenAt: stale }, now), false);
  assert.equal(isAgentOnline({ agentLastSeenAt: "invalid" }, now), false);
});
