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
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";
import type { hosts as hostsTable } from "../db/schema";
import { readAppConfig, resolveAgentServerUrl } from "../common/app-config";
import {
  CurrentUser,
  SessionAuthGuard,
  type AuthenticatedUser,
} from "../common/auth.guard";
import { randomToken, sha256Hex } from "../common/crypto";
import { normalizeTags } from "../common/validation";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import { getTerminalSessionRegistry } from "../terminal-engine/terminal-session-registry";
import { AgentsService } from "./agents.service";
import { emitJobUpdatedEvent } from "./live-events.service";
import { QuotaService } from "./quota.service";

@Controller()
export class AgentsController {
  private agents = new AgentsService();
  private quota = new QuotaService();

  @Get("api/v1/agents/enrollments")
  @UseGuards(SessionAuthGuard)
  async listPendingEnrollments(@CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    const rows = await db
      .select({
        id: tables.agentEnrollments.id,
        name: tables.agentEnrollments.name,
        host_id: tables.agentEnrollments.hostId,
        folder_id: tables.agentEnrollments.folderId,
        tags: tables.agentEnrollments.tags,
        created_at: tables.agentEnrollments.createdAt,
        expires_at: tables.agentEnrollments.expiresAt,
      })
      .from(tables.agentEnrollments)
      .where(
        and(
          eq(tables.agentEnrollments.userId, user.id),
          isNull(tables.agentEnrollments.usedAt),
          gt(tables.agentEnrollments.expiresAt, now),
        ),
      )
      .orderBy(desc(tables.agentEnrollments.createdAt));

    return rows.map((row) => ({
      ...row,
      folder_id: row.folder_id ?? null,
      tags: Array.isArray(row.tags) ? row.tags : [],
    }));
  }

  @Post("api/v1/agents/enrollments")
  @UseGuards(SessionAuthGuard)
  async createEnrollment(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const hostId = String(body?.host_id ?? "").trim();
    const requestedName = String(body?.name ?? "")
      .trim()
      .replace(/[\r\n\t\0]+/g, " ");
    const { db, tables } = getAsyncDb();

    let deviceName = requestedName;
    let targetHostId: string | null = null;
    let folderId: string | null = null;
    const tags = normalizeTags(body?.tags);

    if (
      body?.folder_id !== undefined &&
      body?.folder_id !== null &&
      String(body.folder_id).trim() !== ""
    ) {
      const candidateFolderId = String(body.folder_id).trim();
      const foundFolder = firstRow(
        await db
          .select({ id: tables.hostFolders.id })
          .from(tables.hostFolders)
          .where(
            and(
              eq(tables.hostFolders.id, candidateFolderId),
              eq(tables.hostFolders.userId, user.id),
            ),
          )
          .limit(1),
      );
      if (!foundFolder) {
        throw new BadRequestException("Selected folder not found");
      }
      folderId = foundFolder.id;
    }

    if (hostId) {
      const host = firstRow(
        await db
          .select()
          .from(tables.hosts)
          .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, user.id)))
          .limit(1),
      );
      if (!host) throw new NotFoundException("Device not found");
      deviceName = requestedName || host.name;
      targetHostId = host.id;
      if (folderId === null && host.folderId) {
        folderId = host.folderId;
      }
    } else {
      if (deviceName.length < 1 || deviceName.length > 80) {
        throw new BadRequestException("Device name must be between 1 and 80 characters");
      }
      await this.quota.assertCanAddDevice(user.id);
    }

    const code = randomToken("mtenroll_", 24);
    const id = crypto.randomUUID();
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 60 * 1000);
    await db.insert(tables.agentEnrollments).values({
      id,
      userId: user.id,
      name: deviceName,
      hostId: targetHostId,
      folderId,
      tags,
      codeHash: sha256Hex(code),
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
    });

    const origin = resolveAgentServerUrl(req);
    const appCfg = readAppConfig();
    await recordAuditEvent({
      userId: user.id,
      action: "agent.enrollment.created",
      resourceType: targetHostId ? "host" : "agent_enrollment",
      resourceId: targetHostId ?? id,
      metadata: {
        device_name: deviceName,
        standalone: !targetHostId,
        folder_id: folderId,
        tags,
        expires_in: 600,
      },
    });

    return {
      id,
      code,
      name: deviceName,
      folder_id: folderId,
      tags,
      ...(targetHostId ? { host_id: targetHostId } : {}),
      expires_in: 600,
      expires_at: expires.toISOString(),
      server_url: origin,
      install_command: `${appCfg.agentBinaryName} enroll --server ${origin} --code ${code}`,
    };
  }

  @Delete("api/v1/agents/enrollments/:id")
  @UseGuards(SessionAuthGuard)
  @HttpCode(200)
  async revokePendingEnrollment(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select({ id: tables.agentEnrollments.id, name: tables.agentEnrollments.name })
        .from(tables.agentEnrollments)
        .where(
          and(
            eq(tables.agentEnrollments.id, id),
            eq(tables.agentEnrollments.userId, user.id),
            isNull(tables.agentEnrollments.usedAt),
          ),
        )
        .limit(1),
    );
    if (!existing) {
      throw new NotFoundException("Pending enrollment code not found");
    }

    await db
      .delete(tables.agentEnrollments)
      .where(and(eq(tables.agentEnrollments.id, id), eq(tables.agentEnrollments.userId, user.id)));

    await recordAuditEvent({
      userId: user.id,
      action: "agent.enrollment.revoked",
      resourceType: "agent_enrollment",
      resourceId: id,
      metadata: { device_name: existing.name },
    });
    return { status: "revoked", id };
  }

  @Post("api/v1/agents/:id/rotate-token")
  @UseGuards(SessionAuthGuard)
  @HttpCode(200)
  async rotateAgentToken(
    @Param("id") id: string,
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const host = firstRow(
      await db
        .select()
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!host || host.connectionType !== "agent") {
      throw new NotFoundException("Enrolled Agent device not found");
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const expires = new Date(now.getTime() + 10 * 60 * 1000);

    await db
      .update(tables.hosts)
      .set({
        agentTokenHash: null,
        agentLastSeenAt: null,
        updatedAt: nowIso,
      })
      .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)));

    await db
      .delete(tables.agentEnrollments)
      .where(
        and(
          eq(tables.agentEnrollments.userId, user.id),
          eq(tables.agentEnrollments.hostId, host.id),
          isNull(tables.agentEnrollments.usedAt),
        ),
      );

    const code = randomToken("mtenroll_", 24);
    const enrollmentId = crypto.randomUUID();
    await db.insert(tables.agentEnrollments).values({
      id: enrollmentId,
      userId: user.id,
      name: host.name,
      hostId: host.id,
      folderId: host.folderId ?? null,
      tags: Array.isArray(host.tags) ? host.tags : [],
      codeHash: sha256Hex(code),
      createdAt: nowIso,
      expiresAt: expires.toISOString(),
    });

    const origin = resolveAgentServerUrl(req);
    const appCfg = readAppConfig();
    await recordAuditEvent({
      userId: user.id,
      action: "agent.token_rotation_requested",
      resourceType: "host",
      resourceId: host.id,
      metadata: { device_name: host.name, enrollment_id: enrollmentId, expires_in: 600 },
    });

    return {
      id: enrollmentId,
      code,
      name: host.name,
      host_id: host.id,
      expires_in: 600,
      expires_at: expires.toISOString(),
      server_url: origin,
      install_command: `${appCfg.agentBinaryName} enroll --server ${origin} --code ${code}`,
    };
  }

  @Delete("api/v1/agents/:id")
  @UseGuards(SessionAuthGuard)
  @HttpCode(200)
  async revokeAgent(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const host = firstRow(
      await db
        .select()
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!host || host.connectionType !== "agent") {
      throw new NotFoundException("Enrolled Agent device not found");
    }

    await db
      .delete(tables.hosts)
      .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)));

    await recordAuditEvent({
      userId: user.id,
      action: "agent.revoked",
      resourceType: "host",
      resourceId: id,
      metadata: {},
    });
    return { status: "revoked" };
  }

  @Post("agent/v1/enroll")
  @HttpCode(200)
  async enrollAgent(@Body() body: Record<string, unknown>) {
    const code = String(body?.code ?? "").trim();
    const version = String(body?.version ?? "0.3.0").trim().slice(0, 64);
    const hostname = String(body?.hostname ?? "").trim();
    if (!code) throw new BadRequestException("Enrollment code is required");

    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    // Claim the enrollment in one conditional write. A separate SELECT followed by
    // UPDATE lets concurrent requests both observe an unused code and enroll twice.
    const enrollment = firstRow(
      await db
        .update(tables.agentEnrollments)
        .set({ usedAt: now })
        .where(
          and(
            eq(tables.agentEnrollments.codeHash, sha256Hex(code)),
            isNull(tables.agentEnrollments.usedAt),
            gt(tables.agentEnrollments.expiresAt, now),
          ),
        )
        .returning(),
    );
    if (!enrollment) {
      throw new UnauthorizedException("Invalid or expired enrollment code");
    }

    const agentToken = randomToken("mtagent_", 32);
    const agentTokenHash = sha256Hex(agentToken);

    const enrollmentTags = Array.isArray(enrollment.tags) ? enrollment.tags : [];
    let hostId = enrollment.hostId;
    if (hostId) {
      const existingHost = firstRow(
        await db.select().from(tables.hosts).where(eq(tables.hosts.id, hostId)).limit(1),
      );
      if (!existingHost) throw new NotFoundException("Linked device not found");
      await db
        .update(tables.hosts)
        .set({
          connectionType: "agent",
          folderId: enrollment.folderId ?? existingHost.folderId ?? null,
          tags:
            enrollmentTags.length > 0
              ? enrollmentTags
              : Array.isArray(existingHost.tags)
                ? existingHost.tags
                : [],
          agentTokenHash,
          agentLastSeenAt: now,
          agentVersion: version,
          updatedAt: now,
        })
        .where(eq(tables.hosts.id, hostId));
    } else {
      hostId = crypto.randomUUID();
      await db.insert(tables.hosts).values({
        id: hostId,
        userId: enrollment.userId,
        name: enrollment.name,
        hostname: hostname || enrollment.name,
        port: 22,
        username: "agent",
        authType: "agent",
        folderId: enrollment.folderId ?? null,
        tags: enrollmentTags,
        connectionType: "agent",
        agentTokenHash,
        agentLastSeenAt: now,
        agentVersion: version,
        createdAt: now,
        updatedAt: now,
      });
    }

    await recordAuditEvent({
      userId: enrollment.userId,
      actorType: "agent",
      action: "agent.enrolled",
      resourceType: "host",
      resourceId: hostId,
      metadata: { version },
    });

    return {
      host_id: hostId,
      token: agentToken,
    };
  }

  private async requireAgent(req: Request): Promise<typeof hostsTable.$inferSelect> {
    const host = await this.agents.authenticateAgent(req.headers.authorization);
    if (!host) {
      throw new UnauthorizedException("Valid agent bearer token required");
    }
    const version = String(req.headers["x-agent-version"] ?? "").trim() || undefined;
    await this.agents.touchAgentHeartbeat(host.id, version);
    return host;
  }

  @Get("agent/v1/next")
  async nextTask(@Req() req: Request) {
    const host = await this.requireAgent(req);
    const cmd = await this.agents.claimNextCommand(host.id);
    if (!cmd) return { task: null };
    return { task: cmd };
  }

  @Get("agent/v1/tasks/:id")
  async getTask(@Param("id") id: string, @Req() req: Request) {
    const host = await this.requireAgent(req);
    const { db, tables } = getAsyncDb();
    const cmd = firstRow(
      await db
        .select()
        .from(tables.agentCommands)
        .where(and(eq(tables.agentCommands.id, id), eq(tables.agentCommands.hostId, host.id)))
        .limit(1),
    );
    if (!cmd) throw new NotFoundException("Task not found");
    return cmd;
  }

  @Post("agent/v1/result")
  @HttpCode(200)
  async submitResult(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const host = await this.requireAgent(req);
    const taskId = String(body?.task_id ?? body?.id ?? "").trim();
    if (!taskId) throw new BadRequestException("task_id is required");

    const { db, tables } = getAsyncDb();
    const cmd = firstRow(
      await db
        .select()
        .from(tables.agentCommands)
        .where(and(eq(tables.agentCommands.id, taskId), eq(tables.agentCommands.hostId, host.id)))
        .limit(1),
    );
    if (!cmd) throw new NotFoundException("Task not found");

    const errorMsg = body?.error ? String(body.error) : "";
    const status = errorMsg ? "failed" : "completed";
    const finishedAt = new Date().toISOString();
    await db
      .update(tables.agentCommands)
      .set({
        status,
        output: body?.output ? String(body.output) : "",
        exitCode: Number.isFinite(Number(body?.exit_code)) ? Number(body.exit_code) : 0,
        error: errorMsg,
        finishedAt,
      })
      .where(eq(tables.agentCommands.id, taskId));

    emitJobUpdatedEvent(host.userId, {
      source: "agent_command",
      hostId: host.id,
      jobId: taskId,
      status,
      updatedAt: finishedAt,
    });

    return { ok: true };
  }

  @Post("agent/v1/terminal/:id/opened")
  @HttpCode(200)
  async terminalOpened(@Param("id") sessionId: string, @Req() req: Request) {
    const host = await this.requireAgent(req);
    const { db, tables } = getAsyncDb();
    await db
      .update(tables.terminalSessions)
      .set({ state: "active" })
      .where(
        and(
          eq(tables.terminalSessions.id, sessionId),
          eq(tables.terminalSessions.hostId, host.id),
        ),
      );
    return { ok: true };
  }

  @Post("agent/v1/terminal/:id/output")
  @HttpCode(200)
  async terminalOutput(
    @Param("id") sessionId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    const host = await this.requireAgent(req);
    const { db, tables } = getAsyncDb();
    const session = firstRow(
      await db
        .select()
        .from(tables.terminalSessions)
        .where(
          and(
            eq(tables.terminalSessions.id, sessionId),
            eq(tables.terminalSessions.hostId, host.id),
          ),
        )
        .limit(1),
    );
    if (!session) throw new NotFoundException("Session not found");

    const dataB64 = String(body?.data ?? "");
    if (dataB64) {
      await db.insert(tables.agentTerminalIo).values({
        sessionId,
        direction: "output",
        data: dataB64,
        createdAt: new Date().toISOString(),
      });
      getTerminalSessionRegistry().pushAgentOutput(
        sessionId,
        Buffer.from(dataB64, "base64").toString("utf8"),
      );
    }
    return { ok: true };
  }

  @Post("agent/v1/terminal/:id/closed")
  @HttpCode(200)
  async terminalClosed(@Param("id") sessionId: string, @Req() req: Request) {
    const host = await this.requireAgent(req);
    const { db, tables } = getAsyncDb();
    await db
      .update(tables.terminalSessions)
      .set({ state: "closed", endedAt: new Date().toISOString() })
      .where(
        and(
          eq(tables.terminalSessions.id, sessionId),
          eq(tables.terminalSessions.hostId, host.id),
        ),
      );
    return { ok: true };
  }

  @Get("agent/v1/terminal/:id/next")
  async terminalNextInput(@Param("id") sessionId: string, @Req() req: Request) {
    const host = await this.requireAgent(req);
    const { db, tables } = getAsyncDb();
    const session = firstRow(
      await db
        .select()
        .from(tables.terminalSessions)
        .where(
          and(
            eq(tables.terminalSessions.id, sessionId),
            eq(tables.terminalSessions.hostId, host.id),
          ),
        )
        .limit(1),
    );
    if (!session) throw new NotFoundException("Session not found");

    const rows = await db
      .select()
      .from(tables.agentTerminalIo)
      .where(
        and(
          eq(tables.agentTerminalIo.sessionId, sessionId),
          eq(tables.agentTerminalIo.direction, "input"),
        ),
      )
      .orderBy(asc(tables.agentTerminalIo.id))
      .limit(32);

    if (rows.length > 0) {
      for (const r of rows) {
        await db.delete(tables.agentTerminalIo).where(eq(tables.agentTerminalIo.id, r.id));
      }
    }
    return {
      state: session.state,
      cols: session.cols,
      rows: session.rows,
      inputs: rows.map((r) => r.data),
    };
  }
}
