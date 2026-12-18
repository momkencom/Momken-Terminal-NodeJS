import crypto from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDatabase } from "../db";
import { auditEvents, hostKeyHistory, hosts, sshKeys } from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { encryptSecret, getEncryptionKey } from "../common/secretbox";
import { validateHostInput } from "../common/validation";
import {
  loadOwnedHostConfig,
  recordAuditEvent,
  serializeHostSummary,
  validateOwnedJumpChain,
} from "../terminal-engine/host-loader";
import { sshPublicKeyFingerprint } from "../terminal-engine/keyvault";
import { parseSSHConfig, renderSSHConfig, type SSHConfigEntry } from "../terminal-engine/ssh-config";
import { getSshManager } from "../terminal-engine/ssh-manager";

@Controller("api/v1")
@UseGuards(SessionAuthGuard)
export class HostsController {
  @Get("hosts")
  listHosts(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const rows = db
      .select()
      .from(hosts)
      .where(eq(hosts.userId, user.id))
      .all();
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows.map(serializeHostSummary);
  }

  @Post("hosts")
  createHost(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let validated;
    try {
      validated = validateHostInput({
        name: String(body?.name ?? ""),
        hostname: String(body?.hostname ?? ""),
        port: body?.port !== undefined ? Number(body.port) : 22,
        username: String(body?.username ?? ""),
        auth_type: String(body?.auth_type ?? ""),
        key_id: body?.key_id ? String(body.key_id) : "",
        jump_host_id: body?.jump_host_id ? String(body.jump_host_id) : "",
        credential: body?.credential ? String(body.credential) : "",
        notes: body?.notes ? String(body.notes) : "",
      });
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid host input");
    }

    if (validated.auth_type === "agent") {
      throw new BadRequestException("Use agent enrollment to add an outbound Agent device");
    }

    const { db } = getDatabase();
    if (validated.jump_host_id) {
      try {
        validateOwnedJumpChain(user.id, validated.jump_host_id);
      } catch (err) {
        throw new BadRequestException(err instanceof Error ? err.message : "Invalid jump host");
      }
    }

    let sshKeyId: string | null = null;
    if (validated.auth_type === "vault_key") {
      const foundKey = db
        .select({ id: sshKeys.id })
        .from(sshKeys)
        .where(and(eq(sshKeys.id, validated.key_id), eq(sshKeys.userId, user.id)))
        .get();
      if (!foundKey) {
        throw new BadRequestException("SSH key not found");
      }
      sshKeyId = foundKey.id;
    }

    const encKey = getEncryptionKey();
    const credentialCiphertext = validated.credential
      ? encryptSecret(encKey, validated.credential)
      : null;

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    db.insert(hosts)
      .values({
        id,
        userId: user.id,
        name: validated.name,
        hostname: validated.hostname,
        port: validated.port,
        username: validated.username,
        authType: validated.auth_type,
        credentialCiphertext,
        sshKeyId,
        jumpHostId: validated.jump_host_id || null,
        tags: Array.isArray(body?.tags) ? body.tags.map(String) : [],
        notes: validated.notes,
        connectionType: "ssh",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const created = db.select().from(hosts).where(eq(hosts.id, id)).get()!;
    recordAuditEvent({
      userId: user.id,
      action: "host.created",
      resourceType: "host",
      resourceId: id,
      metadata: {
        name: created.name,
        hostname: created.hostname,
        port: created.port,
        auth_type: created.authType,
      },
    });
    return serializeHostSummary(created);
  }

  @Put("hosts/:id/name")
  renameHost(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const nextName = String(body?.name ?? "").trim();
    if (nextName.length < 1 || nextName.length > 80) {
      throw new BadRequestException("Device name must be between 1 and 80 characters");
    }
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Device not found");

    db.update(hosts)
      .set({ name: nextName, updatedAt: new Date().toISOString() })
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .run();
    const updated = db.select().from(hosts).where(eq(hosts.id, id)).get()!;
    recordAuditEvent({
      userId: user.id,
      action: "host.renamed",
      resourceType: "host",
      resourceId: id,
      metadata: { previous_name: existing.name, name: nextName },
    });
    return serializeHostSummary(updated);
  }

  @Delete("hosts/:id")
  @HttpCode(200)
  deleteHost(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const existing = db
      .select({ id: hosts.id, name: hosts.name })
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Device not found");

    db.delete(hosts).where(and(eq(hosts.id, id), eq(hosts.userId, user.id))).run();
    recordAuditEvent({
      userId: user.id,
      action: "host.deleted",
      resourceType: "host",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted" };
  }

  @Get("hosts/:id/host-key")
  getHostKeyStatus(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Device not found");
    return {
      trusted: Boolean(existing.trustedHostKeyFingerprint),
      fingerprint: existing.trustedHostKeyFingerprint ?? null,
      trusted_at: existing.hostKeyTrustedAt ?? null,
    };
  }

  @Post("hosts/:id/host-key/probe")
  @HttpCode(200)
  async probeHostKey(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    if (host.connectionType === "agent") {
      throw new BadRequestException("Agent-only devices do not use SSH host keys");
    }
    const probe = await getSshManager().probeHostKey(host).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "Could not probe SSH host key");
    });
    recordAuditEvent({
      userId: user.id,
      action: "ssh.host_key.probed",
      resourceType: "host",
      resourceId: id,
      metadata: {
        fingerprint: probe.fingerprint,
        algorithm: probe.algorithm,
        status: probe.status,
      },
    });
    return probe;
  }

  private handleTrustHostKey(
    id: string,
    body: Record<string, unknown>,
    user: AuthenticatedUser,
  ) {
    const pubB64 = String(body?.public_key ?? "").trim();
    const fingerprint = String(body?.fingerprint ?? "").trim();
    if (!pubB64 || !fingerprint) {
      throw new BadRequestException("public_key and fingerprint are required");
    }
    const wire = Buffer.from(pubB64, "base64");
    if (wire.length < 16 || sshPublicKeyFingerprint(wire) !== fingerprint) {
      throw new BadRequestException("public_key and fingerprint do not match");
    }
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Device not found");

    const now = new Date().toISOString();
    const action =
      existing.trustedHostKeyFingerprint &&
      existing.trustedHostKeyFingerprint !== fingerprint
        ? "rotated"
        : "trusted";

    db.update(hosts)
      .set({
        trustedHostKeyBase64: pubB64,
        trustedHostKeyFingerprint: fingerprint,
        hostKeyTrustedAt: now,
        updatedAt: now,
      })
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .run();

    db.insert(hostKeyHistory)
      .values({
        userId: user.id,
        hostId: id,
        action,
        previousFingerprint: existing.trustedHostKeyFingerprint ?? null,
        currentFingerprint: fingerprint,
        createdAt: now,
      })
      .run();

    recordAuditEvent({
      userId: user.id,
      action: `ssh.host_key.${action}`,
      resourceType: "host",
      resourceId: id,
      metadata: {
        previous_fingerprint: existing.trustedHostKeyFingerprint,
        fingerprint,
      },
    });

    return {
      status: "trusted",
      action,
      fingerprint,
      trusted_at: now,
    };
  }

  @Put("hosts/:id/host-key/trust")
  trustHostKeyPut(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.handleTrustHostKey(id, body, user);
  }

  @Post("hosts/:id/host-key/trust")
  @HttpCode(200)
  trustHostKeyPost(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.handleTrustHostKey(id, body, user);
  }

  @Delete("hosts/:id/host-key")
  @HttpCode(200)
  untrustHostKey(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Device not found");

    const now = new Date().toISOString();
    db.update(hosts)
      .set({
        trustedHostKeyBase64: null,
        trustedHostKeyFingerprint: null,
        hostKeyTrustedAt: null,
        updatedAt: now,
      })
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .run();

    db.insert(hostKeyHistory)
      .values({
        userId: user.id,
        hostId: id,
        action: "untrusted",
        previousFingerprint: existing.trustedHostKeyFingerprint ?? null,
        currentFingerprint: null,
        createdAt: now,
      })
      .run();

    recordAuditEvent({
      userId: user.id,
      action: "ssh.host_key.untrusted",
      resourceType: "host",
      resourceId: id,
      metadata: { previous_fingerprint: existing.trustedHostKeyFingerprint },
    });

    return { status: "untrusted" };
  }

  @Get("hosts/:id/diagnostics")
  async diagnoseHost(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const result = await getSshManager().diagnose(host);
    recordAuditEvent({
      userId: user.id,
      action: "ssh.connection.diagnosed",
      resourceType: "host",
      resourceId: id,
      metadata: { host_key: result.host_key, auth: result.auth, tcp: result.tcp },
    });
    return result;
  }

  @Get("hosts/:id/security-events")
  getSecurityEvents(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const exists = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!exists) throw new NotFoundException("Device not found");

    const keyEvents = db
      .select()
      .from(hostKeyHistory)
      .where(and(eq(hostKeyHistory.userId, user.id), eq(hostKeyHistory.hostId, id)))
      .orderBy(desc(hostKeyHistory.createdAt))
      .limit(50)
      .all()
      .map((ev) => ({
        id: ev.id,
        action: ev.action,
        previous_fingerprint: ev.previousFingerprint,
        current_fingerprint: ev.currentFingerprint,
        created_at: ev.createdAt,
      }));

    const auditRows = db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.userId, user.id),
          eq(auditEvents.resourceType, "host"),
          eq(auditEvents.resourceId, id),
          inArray(auditEvents.action, [
            "ssh.host_key.probed",
            "ssh.connection.diagnosed",
          ]),
        ),
      )
      .orderBy(desc(auditEvents.createdAt))
      .limit(50)
      .all()
      .map((ev) => ({
        id: ev.id,
        action: ev.action,
        previous_fingerprint:
          (ev.metadata?.previous_fingerprint as string | undefined) ?? null,
        current_fingerprint:
          (ev.metadata?.current_fingerprint as string | undefined) ??
          (ev.metadata?.fingerprint as string | undefined) ??
          null,
        created_at: ev.createdAt,
      }));

    return [...keyEvents, ...auditRows]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 50);
  }

  @Post("ssh-config/parse")
  @HttpCode(200)
  parseSshConfigEndpoint(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    try {
      const entries = parseSSHConfig(String(body?.config ?? ""));
      recordAuditEvent({
        userId: user.id,
        action: "ssh_config.parsed",
        resourceType: "ssh_config",
        metadata: { host_count: entries.length },
      });
      return entries;
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Invalid OpenSSH config",
      );
    }
  }

  @Get("ssh-config/export")
  exportSshConfig(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const rows = db
      .select()
      .from(hosts)
      .where(eq(hosts.userId, user.id))
      .all()
      .sort((a, b) => a.name.localeCompare(b.name));

    const byId = new Map(rows.map((r) => [r.id, r]));
    const usedAliases = new Set<string>();
    const aliasById = new Map<string, string>();
    for (const r of rows) {
      let base = r.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "host";
      let alias = base;
      if (usedAliases.has(alias)) {
        alias = `${base}-${r.id.slice(0, 6)}`;
      }
      usedAliases.add(alias);
      aliasById.set(r.id, alias);
    }

    const entries: SSHConfigEntry[] = rows.map((r) => {
      const chain: string[] = [];
      let parentId = r.jumpHostId;
      let depth = 0;
      while (parentId && depth < 3) {
        const alias = aliasById.get(parentId);
        if (alias) chain.unshift(alias);
        parentId = byId.get(parentId)?.jumpHostId ?? null;
        depth++;
      }
      const prefix = "Imported IdentityFile reference: ";
      const identityFile = r.notes.startsWith(prefix)
        ? r.notes.slice(prefix.length).trim()
        : undefined;
      return {
        alias: aliasById.get(r.id)!,
        hostname: r.hostname,
        port: r.port,
        username: r.username,
        identity_file: identityFile,
        proxy_jump: chain.length > 0 ? chain : undefined,
      };
    });

    const content = renderSSHConfig(entries);
    return { content, host_count: entries.length };
  }
}
