import { and, eq } from "drizzle-orm";
import { getDatabase } from "../db";
import { auditEvents, hosts, sshKeys } from "../db/schema";
import { decryptSecret, getEncryptionKey } from "../common/secretbox";

export interface RuntimeHostConfig {
  id: string;
  userId: string;
  name: string;
  hostname: string;
  port: number;
  username: string;
  authType: "password" | "private_key" | "agent" | "vault_key";
  credential: string;
  keyId: string | null;
  jumpHostId: string | null;
  notes: string;
  tags: string[];
  trustedHostKeyBase64: string | null;
  trustedHostKeyFingerprint: string | null;
  connectionType: "ssh" | "agent" | "hybrid";
  agentOnline: boolean;
  agentLastSeenAt: string | null;
  agentVersion: string | null;
  createdAt: string;
  jumpChain?: RuntimeHostConfig[];
}

export function isAgentOnline(lastSeenAt: string | null | undefined): boolean {
  if (!lastSeenAt) return false;
  const ts = Date.parse(lastSeenAt);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts <= 90_000;
}

export function serializeHostSummary(row: typeof hosts.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    hostname: row.hostname,
    port: row.port,
    username: row.username,
    auth_type: row.authType as "password" | "private_key" | "agent" | "vault_key",
    key_id: row.sshKeyId ?? undefined,
    jump_host_id: row.jumpHostId ?? undefined,
    folder_id: row.folderId ?? null,
    tags: Array.isArray(row.tags) ? row.tags : [],
    notes: row.notes,
    trusted_host_key_fingerprint: row.trustedHostKeyFingerprint ?? undefined,
    connection_type: row.connectionType as "ssh" | "agent" | "hybrid",
    agent_online: isAgentOnline(row.agentLastSeenAt),
    agent_last_seen_at: row.agentLastSeenAt ?? undefined,
    agent_version: row.agentVersion ?? undefined,
    created_at: row.createdAt,
  };
}

export function recordAuditEvent(input: {
  userId: string;
  actorType?: "user" | "mcp" | "agent" | "system";
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
}): void {
  const { db } = getDatabase();
  db.insert(auditEvents)
    .values({
      userId: input.userId,
      actorType: input.actorType ?? "user",
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      metadata: input.metadata ?? {},
      createdAt: new Date().toISOString(),
    })
    .run();
}

export function validateOwnedJumpChain(
  userId: string,
  jumpHostId: string,
  selfHostId?: string,
): void {
  if (!jumpHostId) return;
  if (selfHostId && jumpHostId === selfHostId) {
    throw new Error("a host cannot jump through itself");
  }
  const { db } = getDatabase();
  const seen = new Set<string>(selfHostId ? [selfHostId] : []);
  let current: string | null = jumpHostId;
  for (let hop = 0; hop < 3 && current; hop++) {
    if (seen.has(current)) {
      throw new Error("jump host chain cannot contain a cycle");
    }
    seen.add(current);
    const row = db
      .select({
        id: hosts.id,
        jumpHostId: hosts.jumpHostId,
        authType: hosts.authType,
        connectionType: hosts.connectionType,
      })
      .from(hosts)
      .where(and(eq(hosts.id, current), eq(hosts.userId, userId)))
      .get();
    if (!row) {
      throw new Error("selected jump host not found");
    }
    if (row.connectionType === "agent" || row.authType === "agent") {
      throw new Error("agent-only hosts cannot be used as SSH jump hosts");
    }
    current = row.jumpHostId;
    if (hop === 2 && current) {
      throw new Error("SSH jump chain cannot exceed three hops");
    }
  }
}

export function loadOwnedHostConfig(
  userId: string,
  hostId: string,
  depth = 0,
  visited = new Set<string>(),
): RuntimeHostConfig {
  if (depth > 3) {
    throw new Error("SSH jump chain exceeds maximum depth of 3");
  }
  if (visited.has(hostId)) {
    throw new Error("SSH jump chain contains a cycle");
  }
  visited.add(hostId);

  const { db } = getDatabase();
  const row = db
    .select()
    .from(hosts)
    .where(and(eq(hosts.id, hostId), eq(hosts.userId, userId)))
    .get();
  if (!row) {
    throw new Error("device not found");
  }

  let credential = "";
  const encKey = getEncryptionKey();
  if (row.authType === "vault_key" && row.sshKeyId) {
    const keyRow = db
      .select()
      .from(sshKeys)
      .where(and(eq(sshKeys.id, row.sshKeyId), eq(sshKeys.userId, userId)))
      .get();
    if (!keyRow) {
      throw new Error("linked SSH key not found in vault");
    }
    credential = decryptSecret(encKey, keyRow.privateKeyCiphertext);
  } else if (row.credentialCiphertext) {
    credential = decryptSecret(encKey, row.credentialCiphertext);
  }

  const config: RuntimeHostConfig = {
    id: row.id,
    userId: row.userId,
    name: row.name,
    hostname: row.hostname,
    port: row.port,
    username: row.username,
    authType: row.authType as RuntimeHostConfig["authType"],
    credential,
    keyId: row.sshKeyId,
    jumpHostId: row.jumpHostId,
    notes: row.notes,
    tags: Array.isArray(row.tags) ? row.tags : [],
    trustedHostKeyBase64: row.trustedHostKeyBase64,
    trustedHostKeyFingerprint: row.trustedHostKeyFingerprint,
    connectionType: row.connectionType as RuntimeHostConfig["connectionType"],
    agentOnline: isAgentOnline(row.agentLastSeenAt),
    agentLastSeenAt: row.agentLastSeenAt,
    agentVersion: row.agentVersion,
    createdAt: row.createdAt,
  };

  if (row.jumpHostId) {
    const parent = loadOwnedHostConfig(userId, row.jumpHostId, depth + 1, visited);
    const parentChain = parent.jumpChain ?? [];
    const { jumpChain: _omit, ...parentWithoutChain } = parent;
    config.jumpChain = [...parentChain, parentWithoutChain];
  }

  return config;
}

export function selectDeviceChannel(host: Pick<RuntimeHostConfig, "connectionType" | "agentOnline">): "agent" | "ssh" {
  if (host.connectionType === "agent") return "agent";
  if (host.connectionType === "hybrid" && host.agentOnline) return "agent";
  return "ssh";
}
