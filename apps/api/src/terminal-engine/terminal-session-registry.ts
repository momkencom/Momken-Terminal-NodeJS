const sessions = new Map<string, Array<{ epoch: number; text: string }>>();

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
  return buf.filter((b) => b.epoch > sinceEpoch).map((b) => b.text);
}

export function getTerminalSessionRegistry() {
  return {
    register: registerAgentSession,
    push: pushAgentOutput,
    read: readOutputSince,
  };
}
