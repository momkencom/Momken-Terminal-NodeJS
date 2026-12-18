import crypto from "node:crypto";
import { Injectable } from "@nestjs/common";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { getDatabase } from "../db";
import { agentCommands, hosts } from "../db/schema";
import { sha256Hex } from "../common/crypto";

export class AgentOfflineError extends Error {
  constructor(message = "Agent is offline or did not respond in time") {
    super(message);
    this.name = "AgentOfflineError";
  }
}

export function shouldFallbackToSSH(err: unknown): boolean {
  return err instanceof AgentOfflineError;
}

@Injectable()
export class AgentsService {
  authenticateAgent(authHeader: string | undefined): typeof hosts.$inferSelect | null {
    if (!authHeader) return null;
    const parts = authHeader.trim().split(/\s+/);
    if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer") return null;
    const token = parts[1];
    if (!token.startsWith("mtagent_") || token.length > 160) return null;
    const hash = sha256Hex(token);
    const { db } = getDatabase();
    return db.select().from(hosts).where(eq(hosts.agentTokenHash, hash)).get() ?? null;
  }

  touchAgentHeartbeat(hostId: string, version?: string): void {
    const { db } = getDatabase();
    const now = new Date().toISOString();
    db.update(hosts)
      .set({
        agentLastSeenAt: now,
        agentVersion: version ? version.slice(0, 64) : undefined,
        updatedAt: now,
      })
      .where(eq(hosts.id, hostId))
      .run();
  }

  async runAgentTask(
    hostId: string,
    userId: string,
    type: string,
    payload: unknown,
    timeoutMs = 55_000,
  ): Promise<{ output: string; exitCode: number }> {
    const { db } = getDatabase();
    const host = db
      .select({
        id: hosts.id,
        agentLastSeenAt: hosts.agentLastSeenAt,
        connectionType: hosts.connectionType,
      })
      .from(hosts)
      .where(and(eq(hosts.id, hostId), eq(hosts.userId, userId)))
      .get();

    if (!host) throw new Error("device not found");
    if (host.connectionType !== "agent" && host.connectionType !== "hybrid") {
      throw new AgentOfflineError("device does not have an enrolled Agent");
    }
    const lastSeen = host.agentLastSeenAt ? Date.parse(host.agentLastSeenAt) : 0;
    if (!lastSeen || Date.now() - lastSeen > 90_000) {
      throw new AgentOfflineError("device Agent is offline");
    }

    const commandId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.insert(agentCommands)
      .values({
        id: commandId,
        userId,
        hostId,
        type,
        payload,
        status: "queued",
        createdAt: now,
      })
      .run();

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const row = db
        .select()
        .from(agentCommands)
        .where(eq(agentCommands.id, commandId))
        .get();
      if (!row) throw new Error("agent task disappeared");
      if (row.status === "completed") {
        return { output: row.output, exitCode: row.exitCode };
      }
      if (row.status === "failed") {
        throw new Error(row.error || "agent task failed");
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    db.update(agentCommands)
      .set({
        status: "failed",
        error: "agent task timed out",
        finishedAt: new Date().toISOString(),
      })
      .where(eq(agentCommands.id, commandId))
      .run();
    throw new AgentOfflineError("agent task timed out");
  }

  async runAgentCommand(
    hostId: string,
    userId: string,
    command: string,
    timeoutMs = 15_000,
  ): Promise<{ output: string; exitCode: number }> {
    return this.runAgentTask(
      hostId,
      userId,
      "exec",
      { command, timeout_seconds: Math.max(1, Math.round(timeoutMs / 1000)) },
      timeoutMs + 5000,
    );
  }

  claimNextCommand(hostId: string) {
    const { db, sqlite } = getDatabase();
    const now = new Date().toISOString();
    const tx = sqlite.transaction(() => {
      const next = db
        .select()
        .from(agentCommands)
        .where(and(eq(agentCommands.hostId, hostId), eq(agentCommands.status, "queued")))
        .orderBy(asc(agentCommands.createdAt))
        .get();
      if (!next) return null;
      db.update(agentCommands)
        .set({ status: "running", claimedAt: now })
        .where(and(eq(agentCommands.id, next.id), eq(agentCommands.status, "queued")))
        .run();
      return {
        id: next.id,
        type: next.type,
        payload: next.payload,
      };
    });
    return tx();
  }
}

export function cleanExpiredEnrollments(): void {
  const { db } = getDatabase();
  const now = new Date().toISOString();
  db.delete(agentCommands)
    .where(and(eq(agentCommands.status, "completed"), gt(agentCommands.finishedAt, now)))
    .run();
  void isNull;
}
