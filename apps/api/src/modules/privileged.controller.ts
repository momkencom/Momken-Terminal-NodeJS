import crypto from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  UseGuards,
} from "@nestjs/common";
import { and, desc, eq, gt, isNull, like } from "drizzle-orm";
import { getDatabase } from "../db";
import {
  auditEvents,
  hosts,
  mcpApprovals,
  mcpTokenHosts,
  mcpTokens,
  privilegedDevicePolicies,
} from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import {
  argumentsDigestHex,
  getPrivilegedSigner,
  PRIVILEGED_OPERATIONS,
  validatePrivilegedArguments,
} from "../terminal-engine/privileged";

const MUTATING_PRIVILEGED_OPS = new Set(["systemd.unit.restart", "agent.config.update"]);

@Controller("api/v1/hosts/:id")
@UseGuards(SessionAuthGuard)
export class PrivilegedController {
  private assertOwnedHost(userId: string, hostId: string) {
    const { db } = getDatabase();
    const row = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(and(eq(hosts.id, hostId), eq(hosts.userId, userId)))
      .get();
    if (!row) throw new NotFoundException("Device not found");
  }

  @Get("privileged-policy")
  getPolicy(@Param("id") hostId: string, @CurrentUser() user: AuthenticatedUser) {
    this.assertOwnedHost(user.id, hostId);
    const { db } = getDatabase();
    const row = db
      .select()
      .from(privilegedDevicePolicies)
      .where(and(eq(privilegedDevicePolicies.hostId, hostId), eq(privilegedDevicePolicies.userId, user.id)))
      .get();

    const signer = getPrivilegedSigner();
    return {
      enabled: row?.enabled ?? false,
      read_only_enabled: row?.readOnlyEnabled ?? false,
      allowed_operations: (row?.allowedOperations ?? []).slice().sort(),
      policy_version: row?.policyVersion ?? 1,
      approval_required: true,
      device_key_id: row?.deviceKeyId || undefined,
      signing_key_id: signer.keyId,
      signing_public_key_base64: signer.publicKeyRaw.toString("base64"),
    };
  }

  @Put("privileged-policy")
  updatePolicy(
    @Param("id") hostId: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    this.assertOwnedHost(user.id, hostId);
    const enabled = Boolean(body?.enabled);
    const readOnlyEnabled = Boolean(body?.read_only_enabled);
    const allowedOperations = Array.isArray(body?.allowed_operations)
      ? body.allowed_operations.map(String)
      : [];

    if (!enabled && (readOnlyEnabled || allowedOperations.length > 0)) {
      throw new BadRequestException("Disabled channel cannot enable capabilities");
    }
    const seen = new Set<string>();
    for (const op of allowedOperations) {
      if (op !== op.trim() || !MUTATING_PRIVILEGED_OPS.has(op) || seen.has(op)) {
        throw new BadRequestException(`Invalid or duplicate privileged operation "${op}"`);
      }
      seen.add(op);
    }

    const { db } = getDatabase();
    const now = new Date().toISOString();
    const existing = db
      .select()
      .from(privilegedDevicePolicies)
      .where(eq(privilegedDevicePolicies.hostId, hostId))
      .get();

    const nextVersion = existing ? existing.policyVersion + 1 : 2;
    const deviceKeyId = existing?.deviceKeyId || `devkey_${hostId.slice(0, 8)}`;

    if (existing) {
      db.update(privilegedDevicePolicies)
        .set({
          enabled,
          readOnlyEnabled,
          allowedOperations,
          policyVersion: nextVersion,
          updatedAt: now,
        })
        .where(and(eq(privilegedDevicePolicies.hostId, hostId), eq(privilegedDevicePolicies.userId, user.id)))
        .run();
    } else {
      db.insert(privilegedDevicePolicies)
        .values({
          hostId,
          userId: user.id,
          enabled,
          readOnlyEnabled,
          allowedOperations,
          policyVersion: nextVersion,
          deviceKeyId,
          updatedAt: now,
        })
        .run();
    }

    recordAuditEvent({
      userId: user.id,
      action: "privileged.policy.updated",
      resourceType: "host",
      resourceId: hostId,
      metadata: {
        enabled,
        read_only_enabled: readOnlyEnabled,
        allowed_operations: allowedOperations,
        policy_version: nextVersion,
        approval_required: true,
      },
    });

    const signer = getPrivilegedSigner();
    return {
      enabled,
      read_only_enabled: readOnlyEnabled,
      allowed_operations: allowedOperations.slice().sort(),
      policy_version: nextVersion,
      approval_required: true,
      device_key_id: deviceKeyId,
      signing_key_id: signer.keyId,
      signing_public_key_base64: signer.publicKeyRaw.toString("base64"),
    };
  }

  @Post("privileged-approvals")
  createApproval(
    @Param("id") hostId: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    this.assertOwnedHost(user.id, hostId);
    const actorId = String(body?.actor_id ?? "").trim();
    const operation = String(body?.operation ?? "").trim();
    if (!actorId || actorId.length > 128) {
      throw new BadRequestException("actor_id must identify an MCP token");
    }
    if (!MUTATING_PRIVILEGED_OPS.has(operation) || !PRIVILEGED_OPERATIONS[operation]) {
      throw new BadRequestException("operation is not an approval-required privileged operation");
    }
    let validatedArgs: Record<string, unknown>;
    try {
      validatedArgs = validatePrivilegedArguments(operation, body?.arguments);
    } catch {
      throw new BadRequestException("invalid operation arguments");
    }
    const digestHex = argumentsDigestHex(validatedArgs);

    const { db } = getDatabase();
    const policy = db
      .select()
      .from(privilegedDevicePolicies)
      .where(and(eq(privilegedDevicePolicies.hostId, hostId), eq(privilegedDevicePolicies.userId, user.id)))
      .get();
    if (!policy || !policy.enabled || !policy.allowedOperations.includes(operation)) {
      throw new ForbiddenException("Operation is not enabled by the device owner policy");
    }

    const token = db
      .select()
      .from(mcpTokens)
      .where(and(eq(mcpTokens.id, actorId), eq(mcpTokens.userId, user.id), isNull(mcpTokens.revokedAt)))
      .get();
    if (!token || !token.scopes.includes("exec")) {
      throw new BadRequestException("Actor token is not active or lacks exec scope");
    }
    if (token.hostRestrictionsEnabled) {
      const grant = db
        .select()
        .from(mcpTokenHosts)
        .where(and(eq(mcpTokenHosts.tokenId, token.id), eq(mcpTokenHosts.hostId, hostId)))
        .get();
      if (!grant) {
        throw new BadRequestException("Actor token is not authorized for this device");
      }
    }

    const id = crypto.randomUUID();
    const now = new Date();
    const expires = new Date(now.getTime() + 2 * 60 * 1000);
    db.insert(mcpApprovals)
      .values({
        id,
        userId: user.id,
        tokenId: actorId,
        hostId,
        tool: operation,
        payloadSha256: digestHex,
        payloadSummary: validatedArgs,
        status: "pending",
        requestedAt: now.toISOString(),
        expiresAt: expires.toISOString(),
        privilegedOperation: operation,
        privilegedArgumentsSha256: digestHex,
        privilegedPolicyVersion: policy.policyVersion,
      })
      .run();

    recordAuditEvent({
      userId: user.id,
      action: "privileged.approval.requested",
      resourceType: "host",
      resourceId: hostId,
      metadata: {
        approval_id: id,
        actor_id: actorId,
        operation,
        arguments_sha256: digestHex,
        policy_version: policy.policyVersion,
        status: "pending",
      },
    });

    return {
      id,
      device_id: hostId,
      actor_id: actorId,
      operation,
      arguments_sha256: digestHex,
      policy_version: policy.policyVersion,
      status: "pending",
      expires_at: expires.toISOString(),
    };
  }

  @Post("privileged-approvals/:approvalID/envelope")
  issueEnvelope(
    @Param("id") hostId: string,
    @Param("approvalID") approvalId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    this.assertOwnedHost(user.id, hostId);
    const { db, sqlite } = getDatabase();
    const now = new Date().toISOString();

    const issued = sqlite.transaction(() => {
      const approval = db
        .select()
        .from(mcpApprovals)
        .where(
          and(
            eq(mcpApprovals.id, approvalId),
            eq(mcpApprovals.hostId, hostId),
            eq(mcpApprovals.userId, user.id),
          ),
        )
        .get();
      if (!approval || approval.privilegedOperation !== approval.tool) {
        throw new NotFoundException("Privileged approval not found");
      }
      if (
        approval.status !== "approved" ||
        approval.consumedAt ||
        approval.expiresAt <= now
      ) {
        throw new ConflictException(
          "Privileged approval is not approved, is expired, or was already consumed",
        );
      }

      const policy = db
        .select()
        .from(privilegedDevicePolicies)
        .where(
          and(
            eq(privilegedDevicePolicies.hostId, hostId),
            eq(privilegedDevicePolicies.userId, user.id),
          ),
        )
        .get();
      if (
        !policy ||
        !policy.enabled ||
        policy.policyVersion !== approval.privilegedPolicyVersion ||
        !policy.allowedOperations.includes(approval.tool) ||
        !policy.deviceKeyId
      ) {
        throw new ConflictException("Device privileged policy changed or is not enabled");
      }

      const token = db
        .select()
        .from(mcpTokens)
        .where(
          and(
            eq(mcpTokens.id, approval.tokenId),
            eq(mcpTokens.userId, user.id),
            isNull(mcpTokens.revokedAt),
          ),
        )
        .get();
      if (!token || !token.scopes.includes("exec")) {
        throw new ForbiddenException("Approval actor is no longer authorized for this device");
      }

      const digest = argumentsDigestHex(approval.payloadSummary);
      if (digest !== approval.privilegedArgumentsSha256) {
        throw new ConflictException("Approved arguments digest mismatch");
      }

      const signer = getPrivilegedSigner();
      const signed = signer.signRequest({
        userId: user.id,
        deviceId: hostId,
        deviceKeyId: policy.deviceKeyId,
        actorId: approval.tokenId,
        operation: approval.tool,
        argumentsObj: approval.payloadSummary,
        approvalId,
        policyVersion: policy.policyVersion,
      });

      const res = db
        .update(mcpApprovals)
        .set({ status: "consumed", consumedAt: now })
        .where(
          and(
            eq(mcpApprovals.id, approvalId),
            eq(mcpApprovals.status, "approved"),
            gt(mcpApprovals.expiresAt, now),
            isNull(mcpApprovals.consumedAt),
          ),
        )
        .run();
      if (res.changes !== 1) {
        throw new ConflictException("Owner approval was already consumed or changed");
      }

      recordAuditEvent({
        userId: user.id,
        actorType: "system",
        action: "privileged.envelope.issued",
        resourceType: "host",
        resourceId: hostId,
        metadata: {
          approval_id: approvalId,
          request_id: signed.request_id,
          key_id: signed.key_id,
          actor_id: approval.tokenId,
          operation: approval.tool,
          policy_version: policy.policyVersion,
          arguments_sha256: digest,
        },
      });

      return {
        approval_id: approvalId,
        ...signed,
      };
    })();

    return issued;
  }

  @Get("privileged-audit")
  listAudit(@Param("id") hostId: string, @CurrentUser() user: AuthenticatedUser) {
    this.assertOwnedHost(user.id, hostId);
    const { db } = getDatabase();
    return db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        metadata: auditEvents.metadata,
        created_at: auditEvents.createdAt,
      })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.userId, user.id),
          eq(auditEvents.resourceType, "host"),
          eq(auditEvents.resourceId, hostId),
          like(auditEvents.action, "privileged.%"),
        ),
      )
      .orderBy(desc(auditEvents.createdAt))
      .limit(100)
      .all();
  }
}
