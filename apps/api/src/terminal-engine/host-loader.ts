import { eq } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";
import { classifyAuditAction, classifyAuditStatus } from "../modules/audit-classifier";
import { emitAuditLoggedEvent } from "../modules/live-events.service";

export type RuntimeHostConfig = {
  id: string;
  userId: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  authType: string;
  connectionType: string;
  agentTokenHash?: string | null;
  agentLastSeenAt?: string | null;
  agentVersion?: string | null;
  folderId?: string | null;
  tags?: string[];
};

export async function recordAuditEvent(
  inputOrUserId:
    | string
    | {
        userId: string;
        action: string;
        resourceType: string;
        resourceId?: string | null;
        metadata?: Record<string, unknown> | null;
        actorType?: string;
      },
  actionArg?: string,
  resourceTypeArg?: string,
  resourceIdArg?: string | null,
  metadataArg?: Record<string, unknown> | null,
  actorTypeArg = "user",
): Promise<void> {
  try {
    const { db, tables } = getAsyncDb();
    let userId: string;
    let action: string;
    let resourceType: string;
    let resourceId: string | null = null;
    let metadata: Record<string, unknown> | null = null;
    let actorType = "user";

    if (typeof inputOrUserId === "object" && inputOrUserId !== null) {
      userId = inputOrUserId.userId;
      action = inputOrUserId.action;
      resourceType = inputOrUserId.resourceType;
      resourceId = inputOrUserId.resourceId ?? null;
      metadata = inputOrUserId.metadata ?? null;
      actorType = inputOrUserId.actorType ?? "user";
    } else {
      userId = inputOrUserId;
      action = actionArg ?? "unknown";
      resourceType = resourceTypeArg ?? "system";
      resourceId = resourceIdArg ?? null;
      metadata = metadataArg ?? null;
      actorType = actorTypeArg;
    }

    const createdAt = new Date().toISOString();
    await db.insert(tables.auditEvents).values({
      userId,
      actorType,
      action,
      resourceType,
      resourceId,
      metadata: metadata ? (metadata as Record<string, unknown>) : undefined,
      createdAt,
    });

    emitAuditLoggedEvent(userId, {
      source: "audit",
      category: classifyAuditAction(action, resourceType),
      action: action.slice(0, 120),
      status: classifyAuditStatus(action, metadata ?? {}),
      actor: actorType || "user",
      resourceType,
      resourceId,
      createdAt,
    });
  } catch (err) {
    console.error("Failed to record audit event:", err);
  }
}

export const AGENT_ONLINE_WINDOW_MS = 120_000;

export function isAgentOnline(
  host:
    | {
        agentOnline?: boolean;
        agentLastSeenAt?: string | null;
        agent_online?: boolean;
        agent_last_seen_at?: string | null;
      }
    | string
    | null
    | undefined,
  nowMs = Date.now(),
): boolean {
  if (!host) return false;
  if (typeof host === "string") {
    const lastSeen = Date.parse(host);
    return (
      Number.isFinite(lastSeen) &&
      nowMs - lastSeen >= -30_000 &&
      nowMs - lastSeen < AGENT_ONLINE_WINDOW_MS
    );
  }
  const online = host.agentOnline ?? host.agent_online;
  if (online === true) return true;
  const lastSeenAt = host.agentLastSeenAt ?? host.agent_last_seen_at;
  if (!lastSeenAt) return false;
  const lastSeen = Date.parse(lastSeenAt);
  return (
    Number.isFinite(lastSeen) &&
    nowMs - lastSeen >= -30_000 &&
    nowMs - lastSeen < AGENT_ONLINE_WINDOW_MS
  );
}

export async function loadOwnedHostConfig(
  userId: string,
  hostId: string,
): Promise<RuntimeHostConfig> {
  const { db, tables } = getAsyncDb();
  const host = firstRow(
    await db.select().from(tables.hosts).where(eq(tables.hosts.id, hostId)).limit(1),
  );
  if (!host || host.userId !== userId) {
    throw new Error("Host not found or access denied");
  }
  return {
    id: host.id,
    userId: host.userId,
    name: host.name,
    hostname: host.hostname,
    port: host.port,
    username: host.username,
    authType: host.authType,
    connectionType: host.connectionType,
    agentTokenHash: host.agentTokenHash,
    agentLastSeenAt: host.agentLastSeenAt,
    agentVersion: host.agentVersion,
    folderId: host.folderId,
    tags: host.tags,
  };
}

export function serializeHostSummary(h: any) {
  return {
    id: h.id,
    name: h.name,
    hostname: h.hostname,
    port: h.port,
    username: h.username,
    auth_type: h.authType ?? h.auth_type,
    created_at: h.createdAt ?? h.created_at,
    connection_type: h.connectionType ?? h.connection_type ?? "agent",
    agent_online: isAgentOnline(h),
    agent_last_seen_at: h.agentLastSeenAt ?? h.agent_last_seen_at ?? null,
    agent_version: h.agentVersion ?? h.agent_version ?? null,
    folder_id: h.folderId !== undefined ? h.folderId : (h.folder_id ?? null),
    tags: h.tags ?? [],
  };
}
