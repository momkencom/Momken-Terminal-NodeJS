import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
// @ts-expect-error Compiled JS output has declarations disabled.
import {
  getTerminalSessionRegistry,
  readOutputSince,
  registerAgentSession,
} from "../dist/terminal-engine/terminal-session-registry.js";

test("agent terminal registry retains bounded text output and exposes no local PTY handle", () => {
  const sessionId = `registry-test-${randomUUID()}`;
  registerAgentSession(sessionId);
  const registry = getTerminalSessionRegistry();

  registry.push(sessionId, "first");
  registry.push(sessionId, "second");

  assert.deepEqual(readOutputSince(sessionId, 0), ["first", "second"]);
  assert.equal(registry.getSession(sessionId), undefined);
});
