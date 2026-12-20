import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

type RegistryModule = typeof import("../src/terminal-engine/terminal-session-registry");
const require = createRequire(`${process.cwd()}/test/terminal-session-registry.test.ts`);
const {
  getTerminalSessionRegistry,
  readOutputSince,
  registerAgentSession,
} = require("../dist/terminal-engine/terminal-session-registry.js") as RegistryModule;

test("agent terminal registry retains bounded text output and exposes no local PTY handle", () => {
  const sessionId = `registry-test-${randomUUID()}`;
  registerAgentSession(sessionId);
  const registry = getTerminalSessionRegistry();

  registry.push(sessionId, "first");
  registry.push(sessionId, "second");

  assert.deepEqual(readOutputSince(sessionId, 0), ["first", "second"]);
  assert.equal(registry.getSession(sessionId), undefined);
});
