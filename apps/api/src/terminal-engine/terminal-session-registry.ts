type AgentOutputChunk = { epoch: number; text: string };

const sessions = new Map<string, AgentOutputChunk[]>();

export function registerAgentSession(sessionId: string): void {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, []);
  }
}

export function pushAgentOutput(sessionId: string, text: string): void {
  const buf = sessions.get(sessionId) ?? [];
  buf.push({ epoch: Date.now(), text });
  if (buf.length > 500) buf.shift();
  sessions.set(sessionId, buf);
}

export function readOutputSince(sessionId: string, sinceEpoch = 0): string[] {
  const buf = sessions.get(sessionId) ?? [];
  return buf.filter((chunk) => chunk.epoch > sinceEpoch).map((chunk) => chunk.text);
}

/**
 * Agent-backed terminal sessions are remote processes. Their input is queued in
 * agentTerminalIo and their output is persisted there; this process does not own
 * a local PTY handle to write to or close. Keep the optional lookup explicit so
 * callers can use a local handle if a future transport registers one.
 */
export function getTerminalSessionRegistry() {
  return {
    register: registerAgentSession,
    push: pushAgentOutput,
    pushAgentOutput,
    read: readOutputSince,
    getSession: (_sessionId: string): undefined => undefined,
  };
}
