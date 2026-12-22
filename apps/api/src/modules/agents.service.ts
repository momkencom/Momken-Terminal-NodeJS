import crypto from "node:crypto";
import { Injectable } from "@nestjs/common";
import { and, asc, eq, gt } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";
import type { hosts as hostsTable } from "../db/schema";
import { sha256Hex } from "../common/crypto";
import { emitJobUpdatedEvent } from "./live-events.service";

export class AgentOfflineError extends Error {
  constructor(message = "Agent is offline or did not respond in time") {
    super(message);
    this.name = "AgentOfflineError";
  }
}

@Injectable()
export class AgentsService {
  async authenticateAgent(
    authHeader: string | undefined,
  ): Promise<typeof hostsTable.$inferSelect | null> {
    if (!authHeader) return null;
    const parts = authHeader.trim().split(/\s+/);
    if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer") return null;
    const token = parts[1];
    if (!token.startsWith("mtagent_") || token.length > 160) return null;
    const hash = sha256Hex(token);
    const { db, tables } = getAsyncDb();
    return (
      firstRow(
        await db
          .select()
          .from(tables.hosts)
          .where(eq(tables.hosts.agentTokenHash, hash))
          .limit(1),
      ) ?? null
    );
  }

  async touchAgentHeartbeat(hostId: string, version?: string): Promise<void> {
    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    await db
      .update(tables.hosts)
      .set({
        agentLastSeenAt: now,
        agentVersion: version ? version.slice(0, 64) : undefined,
        updatedAt: now,
      })
      .where(eq(tables.hosts.id, hostId));
  }

  async runAgentTask(
    hostId: string,
    userId: string,
    type: string,
    payload: unknown,
    timeoutMs = 55_000,
  ): Promise<{ output: string; exitCode: number }> {
    const { db, tables } = getAsyncDb();
    const host = firstRow(
      await db
        .select({
          id: tables.hosts.id,
          agentLastSeenAt: tables.hosts.agentLastSeenAt,
          connectionType: tables.hosts.connectionType,
        })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, userId)))
        .limit(1),
    );

    if (!host) throw new Error("device not found");
    if (host.connectionType !== "agent") {
      throw new AgentOfflineError("device does not have an enrolled Agent");
    }
    const lastSeen = host.agentLastSeenAt ? Date.parse(host.agentLastSeenAt) : 0;
    if (!lastSeen || Date.now() - lastSeen > 90_000) {
      throw new AgentOfflineError("device Agent is offline");
    }

    const commandId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.insert(tables.agentCommands).values({
      id: commandId,
      userId,
      hostId,
      type,
      payload,
      status: "queued",
      createdAt: now,
    });

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const row = firstRow(
        await db
          .select()
          .from(tables.agentCommands)
          .where(eq(tables.agentCommands.id, commandId))
          .limit(1),
      );
      if (!row) throw new Error("agent task disappeared");
      if (row.status === "completed") {
        return { output: row.output, exitCode: row.exitCode };
      }
      if (row.status === "failed") {
        throw new Error(row.error || "agent task failed");
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    const finishedAt = new Date().toISOString();
    await db
      .update(tables.agentCommands)
      .set({
        status: "failed",
        error: "agent task timed out",
        finishedAt,
      })
      .where(eq(tables.agentCommands.id, commandId));
    emitJobUpdatedEvent(userId, {
      source: "agent_command",
      hostId,
      jobId: commandId,
      status: "failed",
      updatedAt: finishedAt,
    });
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

  async claimNextCommand(hostId: string) {
    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    return db.transaction(async (tx) => {
      const next = firstRow(
        await tx
          .select()
          .from(tables.agentCommands)
          .where(
            and(
              eq(tables.agentCommands.hostId, hostId),
              eq(tables.agentCommands.status, "queued"),
            ),
          )
          .orderBy(asc(tables.agentCommands.createdAt))
          .limit(1),
      );
      if (!next) return null;
      const claimed = await tx
        .update(tables.agentCommands)
        .set({ status: "running", claimedAt: now })
        .where(
          and(
            eq(tables.agentCommands.id, next.id),
            eq(tables.agentCommands.status, "queued"),
          ),
        )
        .returning({ id: tables.agentCommands.id });
      if (claimed.length !== 1) return null;
      emitJobUpdatedEvent(next.userId, {
        source: "agent_command",
        hostId,
        jobId: next.id,
        status: "running",
        updatedAt: now,
      });
      return {
        id: next.id,
        type: next.type,
        payload: next.payload,
      };
    });
  }
}

export async function cleanExpiredEnrollments(): Promise<void> {
  const { db, tables } = getAsyncDb();
  const now = new Date().toISOString();
  await db
    .delete(tables.agentCommands)
    .where(
      and(eq(tables.agentCommands.status, "completed"), gt(tables.agentCommands.finishedAt, now)),
    );
}
