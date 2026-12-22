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
import { firstRow, getAsyncDb } from "../db";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import {
  argumentsDigestHex,
  getPrivilegedSigner,
  PRIVILEGED_OPERATIONS,
  validatePrivilegedArguments,
} from "../terminal-engine/privileged";

const MUTATING_PRIVILEGED_OPS = new Set(["agent.config.update"]);

@Controller("api/v1/hosts/:id")
@UseGuards(SessionAuthGuard)
export class PrivilegedController {
  private async assertOwnedHost(userId: string, hostId: string) {
    const { db, tables } = getAsyncDb();
    const row = firstRow(
      await db
        .select({ id: tables.hosts.id })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, userId)))
        .limit(1),
    );
    if (!row) throw new NotFoundException("Device not found");
  }

  @Get("privileged-policy")
  async getPolicy(@Param("id") hostId: string, @CurrentUser() user: AuthenticatedUser) {
    await this.assertOwnedHost(user.id, hostId);
    const { db, tables } = getAsyncDb();
    const row = firstRow(
      await db
        .select()
        .from(tables.privilegedDevicePolicies)
        .where(
          and(
            eq(tables.privilegedDevicePolicies.hostId, hostId),
            eq(tables.privilegedDevicePolicies.userId, user.id),
          ),
        )
        .limit(1),
    );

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
  async updatePolicy(
    @Param("id") hostId: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.assertOwnedHost(user.id, hostId);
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

    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    const existing = firstRow(
      await db
        .select()
        .from(tables.privilegedDevicePolicies)
        .where(eq(tables.privilegedDevicePolicies.hostId, hostId))
        .limit(1),
    );

    const nextVersion = existing ? existing.policyVersion + 1 : 2;
    const deviceKeyId = existing?.deviceKeyId || `devkey_${hostId.slice(0, 8)}`;

    if (existing) {
      await db
        .update(tables.privilegedDevicePolicies)
        .set({
          enabled,
          readOnlyEnabled,
          allowedOperations,
          policyVersion: nextVersion,
          updatedAt: now,
        })
        .where(
          and(
            eq(tables.privilegedDevicePolicies.hostId, hostId),
            eq(tables.privilegedDevicePolicies.userId, user.id),
          ),
        );
    } else {
      await db.insert(tables.privilegedDevicePolicies).values({
        hostId,
        userId: user.id,
        enabled,
        readOnlyEnabled,
        allowedOperations,
        policyVersion: nextVersion,
        deviceKeyId,
        updatedAt: now,
      });
    }

    await recordAuditEvent({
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
  async createApproval(
    @Param("id") hostId: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.assertOwnedHost(user.id, hostId);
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

    const { db, tables } = getAsyncDb();
    const policy = firstRow(
      await db
        .select()
        .from(tables.privilegedDevicePolicies)
        .where(
          and(
            eq(tables.privilegedDevicePolicies.hostId, hostId),
            eq(tables.privilegedDevicePolicies.userId, user.id),
          ),
        )
        .limit(1),
    );
    if (!policy || !policy.enabled || !policy.allowedOperations.includes(operation)) {
      throw new ForbiddenException("Operation is not enabled by the device owner policy");
    }

    const token = firstRow(
      await db
        .select()
        .from(tables.mcpTokens)
        .where(
          and(
            eq(tables.mcpTokens.id, actorId),
            eq(tables.mcpTokens.userId, user.id),
            isNull(tables.mcpTokens.revokedAt),
          ),
        )
        .limit(1),
    );
    if (!token || !token.scopes.includes("exec")) {
      throw new BadRequestException("Actor token is not active or lacks exec scope");
    }
    if (token.hostRestrictionsEnabled) {
      const grant = firstRow(
        await db
          .select()
          .from(tables.mcpTokenHosts)
          .where(
            and(
              eq(tables.mcpTokenHosts.tokenId, token.id),
              eq(tables.mcpTokenHosts.hostId, hostId),
            ),
          )
          .limit(1),
      );
      if (!grant) {
        throw new BadRequestException("Actor token is not authorized for this device");
      }
    }

    const id = crypto.randomUUID();
    const now = new Date();
    const expires = new Date(now.getTime() + 2 * 60 * 1000);
    await db.insert(tables.mcpApprovals).values({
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
    });

    await recordAuditEvent({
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
  async issueEnvelope(
    @Param("id") hostId: string,
    @Param("approvalID") approvalId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.assertOwnedHost(user.id, hostId);
    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();

    return db.transaction(async (tx) => {
      const approval = firstRow(
        await tx
          .select()
          .from(tables.mcpApprovals)
          .where(
            and(
              eq(tables.mcpApprovals.id, approvalId),
              eq(tables.mcpApprovals.hostId, hostId),
              eq(tables.mcpApprovals.userId, user.id),
            ),
          )
          .limit(1),
      );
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

      const policy = firstRow(
        await tx
          .select()
          .from(tables.privilegedDevicePolicies)
          .where(
            and(
              eq(tables.privilegedDevicePolicies.hostId, hostId),
              eq(tables.privilegedDevicePolicies.userId, user.id),
            ),
          )
          .limit(1),
      );
      if (
        !policy ||
        !policy.enabled ||
        policy.policyVersion !== approval.privilegedPolicyVersion ||
        !policy.allowedOperations.includes(approval.tool) ||
        !policy.deviceKeyId
      ) {
        throw new ConflictException("Device privileged policy changed or is not enabled");
      }

      const token = firstRow(
        await tx
          .select()
          .from(tables.mcpTokens)
          .where(
            and(
              eq(tables.mcpTokens.id, approval.tokenId),
              eq(tables.mcpTokens.userId, user.id),
              isNull(tables.mcpTokens.revokedAt),
            ),
          )
          .limit(1),
      );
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

      const updatedRows = await tx
        .update(tables.mcpApprovals)
        .set({ status: "consumed", consumedAt: now })
        .where(
          and(
            eq(tables.mcpApprovals.id, approvalId),
            eq(tables.mcpApprovals.status, "approved"),
            gt(tables.mcpApprovals.expiresAt, now),
            isNull(tables.mcpApprovals.consumedAt),
          ),
        )
        .returning({ id: tables.mcpApprovals.id });
      if (updatedRows.length !== 1) {
        throw new ConflictException("Owner approval was already consumed or changed");
      }

      await tx.insert(tables.auditEvents).values({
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
        createdAt: now,
      });

      return {
        approval_id: approvalId,
        ...signed,
      };
    });
  }

  @Get("privileged-audit")
  async listAudit(@Param("id") hostId: string, @CurrentUser() user: AuthenticatedUser) {
    await this.assertOwnedHost(user.id, hostId);
    const { db, tables } = getAsyncDb();
    return db
      .select({
        id: tables.auditEvents.id,
        action: tables.auditEvents.action,
        metadata: tables.auditEvents.metadata,
        created_at: tables.auditEvents.createdAt,
      })
      .from(tables.auditEvents)
      .where(
        and(
          eq(tables.auditEvents.userId, user.id),
          eq(tables.auditEvents.resourceType, "host"),
          eq(tables.auditEvents.resourceId, hostId),
          like(tables.auditEvents.action, "privileged.%"),
        ),
      )
      .orderBy(desc(tables.auditEvents.createdAt))
      .limit(100);
  }
}
