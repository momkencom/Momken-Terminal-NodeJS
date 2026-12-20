import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getTerminalSessionRegistry,
  readOutputSince,
  registerAgentSession,
} from "../src/terminal-engine/terminal-session-registry";

test("agent terminal registry retains bounded text output and exposes no local PTY handle", () => {
  const sessionId = `registry-test-${crypto.randomUUID()}`;
  registerAgentSession(sessionId);
  const registry = getTerminalSessionRegistry();

  registry.push(sessionId, "first");
  registry.push(sessionId, "second");

  assert.deepEqual(readOutputSince(sessionId, 0), ["first", "second"]);
  assert.equal(registry.getSession(sessionId), undefined);
});
