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
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { getDatabase } from "../db";
import {
  agentCommands,
  agentEnrollments,
  agentTerminalIo,
  hosts,
  terminalSessions,
} from "../db/schema";
import {
  CurrentUser,
  requestOrigin,
  SessionAuthGuard,
  type AuthenticatedUser,
} from "../common/auth.guard";
import { randomToken, sha256Hex } from "../common/crypto";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import { getSshManager } from "../terminal-engine/ssh-manager";
import { AgentsService } from "./agents.service";

@Controller()
export class AgentsController {
  private agents = new AgentsService();

  @Post("api/v1/agents/enrollments")
  @UseGuards(SessionAuthGuard)
  createEnrollment(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const hostId = String(body?.host_id ?? "").trim();
    if (!hostId) {
      throw new BadRequestException("Select an existing SSH device before enrolling an Agent");
    }
    const { db } = getDatabase();
    const host = db
      .select()
      .from(hosts)
      .where(and(eq(hosts.id, hostId), eq(hosts.userId, user.id)))
      .get();
    if (!host) throw new NotFoundException("Device not found");

    const code = randomToken("mtenroll_", 24);
    const id = crypto.randomUUID();
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 60 * 1000);
    db.insert(agentEnrollments)
      .values({
        id,
        userId: user.id,
        name: host.name,
        hostId: host.id,
        codeHash: sha256Hex(code),
        createdAt: now.toISOString(),
        expiresAt: expires.toISOString(),
      })
      .run();

    const origin = process.env.MCP_PUBLIC_ORIGIN?.trim() || requestOrigin(req);
    recordAuditEvent({
      userId: user.id,
      action: "agent.enrollment.created",
      resourceType: "host",
      resourceId: host.id,
      metadata: { device_name: host.name, expires_in: 600 },
    });

    return {
      code,
      host_id: host.id,
      expires_in: 600,
      server_url: origin,
      install_command: `momken-terminal-agent enroll --server ${origin} --code ${code}`,
    };
  }

  @Delete("api/v1/agents/:id")
  @UseGuards(SessionAuthGuard)
  @HttpCode(200)
  revokeAgent(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const host = db
      .select()
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!host || (host.connectionType !== "agent" && host.connectionType !== "hybrid")) {
      throw new NotFoundException("Enrolled Agent device not found");
    }

    if (host.connectionType === "hybrid") {
      db.update(hosts)
        .set({
          connectionType: "ssh",
          agentTokenHash: null,
          agentLastSeenAt: null,
          agentVersion: null,
          updatedAt: new Date().toISOString(),
        })
        .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
        .run();
    } else {
      db.delete(hosts).where(and(eq(hosts.id, id), eq(hosts.userId, user.id))).run();
    }

    recordAuditEvent({
      userId: user.id,
      action: "agent.revoked",
      resourceType: "host",
      resourceId: id,
      metadata: { ssh_preserved: host.connectionType === "hybrid" },
    });
    return { status: "revoked" };
  }

  @Post("agent/v1/enroll")
  @HttpCode(200)
  enrollAgent(@Body() body: Record<string, unknown>) {
    const code = String(body?.code ?? "").trim();
    const version = String(body?.version ?? "0.3.0").trim().slice(0, 64);
    const hostname = String(body?.hostname ?? "").trim();
    if (!code) throw new BadRequestException("Enrollment code is required");

    const { db } = getDatabase();
    const now = new Date().toISOString();
    const enrollment = db
      .select()
      .from(agentEnrollments)
      .where(
        and(
          eq(agentEnrollments.codeHash, sha256Hex(code)),
          isNull(agentEnrollments.usedAt),
          gt(agentEnrollments.expiresAt, now),
        ),
      )
      .get();
    if (!enrollment) {
      throw new UnauthorizedException("Invalid or expired enrollment code");
    }

    const agentToken = randomToken("mtagent_", 32);
    const agentTokenHash = sha256Hex(agentToken);
    db.update(agentEnrollments)
      .set({ usedAt: now })
      .where(eq(agentEnrollments.id, enrollment.id))
      .run();

    let hostId = enrollment.hostId;
    if (hostId) {
      const existingHost = db.select().from(hosts).where(eq(hosts.id, hostId)).get();
      if (!existingHost) throw new NotFoundException("Linked device not found");
      db.update(hosts)
        .set({
          connectionType: existingHost.authType === "agent" ? "agent" : "hybrid",
          agentTokenHash,
          agentLastSeenAt: now,
          agentVersion: version,
          updatedAt: now,
        })
        .where(eq(hosts.id, hostId))
        .run();
    } else {
      hostId = crypto.randomUUID();
      db.insert(hosts)
        .values({
          id: hostId,
          userId: enrollment.userId,
          name: enrollment.name,
          hostname: hostname || enrollment.name,
          port: 22,
          username: "agent",
          authType: "agent",
          connectionType: "agent",
          agentTokenHash,
          agentLastSeenAt: now,
          agentVersion: version,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    recordAuditEvent({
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

  private requireAgent(req: Request): typeof hosts.$inferSelect {
    const host = this.agents.authenticateAgent(req.headers.authorization);
    if (!host) {
      throw new UnauthorizedException("Valid agent bearer token required");
    }
    const version = String(req.headers["x-agent-version"] ?? "").trim() || undefined;
    this.agents.touchAgentHeartbeat(host.id, version);
    return host;
  }

  @Get("agent/v1/next")
  nextTask(@Req() req: Request) {
    const host = this.requireAgent(req);
    const cmd = this.agents.claimNextCommand(host.id);
    if (!cmd) return { task: null };
    return { task: cmd };
  }

  @Get("agent/v1/tasks/:id")
  getTask(@Param("id") id: string, @Req() req: Request) {
    const host = this.requireAgent(req);
    const { db } = getDatabase();
    const cmd = db
      .select()
      .from(agentCommands)
      .where(and(eq(agentCommands.id, id), eq(agentCommands.hostId, host.id)))
      .get();
    if (!cmd) throw new NotFoundException("Task not found");
    return cmd;
  }

  @Post("agent/v1/result")
  @HttpCode(200)
  submitResult(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const host = this.requireAgent(req);
    const taskId = String(body?.task_id ?? body?.id ?? "").trim();
    if (!taskId) throw new BadRequestException("task_id is required");

    const { db } = getDatabase();
    const cmd = db
      .select()
      .from(agentCommands)
      .where(and(eq(agentCommands.id, taskId), eq(agentCommands.hostId, host.id)))
      .get();
    if (!cmd) throw new NotFoundException("Task not found");

    const errorMsg = body?.error ? String(body.error) : "";
    const status = errorMsg ? "failed" : "completed";
    db.update(agentCommands)
      .set({
        status,
        output: body?.output ? String(body.output) : "",
        exitCode: Number.isFinite(Number(body?.exit_code)) ? Number(body.exit_code) : 0,
        error: errorMsg,
        finishedAt: new Date().toISOString(),
      })
      .where(eq(agentCommands.id, taskId))
      .run();

    return { ok: true };
  }

  @Post("agent/v1/terminal/:id/opened")
  @HttpCode(200)
  terminalOpened(@Param("id") sessionId: string, @Req() req: Request) {
    const host = this.requireAgent(req);
    const { db } = getDatabase();
    db.update(terminalSessions)
      .set({ state: "active" })
      .where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.hostId, host.id)))
      .run();
    return { ok: true };
  }

  @Post("agent/v1/terminal/:id/output")
  @HttpCode(200)
  terminalOutput(
    @Param("id") sessionId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    const host = this.requireAgent(req);
    const { db } = getDatabase();
    const session = db
      .select()
      .from(terminalSessions)
      .where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.hostId, host.id)))
      .get();
    if (!session) throw new NotFoundException("Session not found");

    const dataB64 = String(body?.data ?? "");
    if (dataB64) {
      db.insert(agentTerminalIo)
        .values({
          sessionId,
          direction: "output",
          data: dataB64,
          createdAt: new Date().toISOString(),
        })
        .run();
      getSshManager().pushAgentOutput(sessionId, Buffer.from(dataB64, "base64"));
    }
    return { ok: true };
  }

  @Post("agent/v1/terminal/:id/closed")
  @HttpCode(200)
  terminalClosed(@Param("id") sessionId: string, @Req() req: Request) {
    const host = this.requireAgent(req);
    const { db } = getDatabase();
    db.update(terminalSessions)
      .set({ state: "closed", endedAt: new Date().toISOString() })
      .where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.hostId, host.id)))
      .run();
    getSshManager().getSession(sessionId)?.close();
    return { ok: true };
  }

  @Get("agent/v1/terminal/:id/next")
  terminalNextInput(@Param("id") sessionId: string, @Req() req: Request) {
    const host = this.requireAgent(req);
    const { db } = getDatabase();
    const session = db
      .select()
      .from(terminalSessions)
      .where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.hostId, host.id)))
      .get();
    if (!session) throw new NotFoundException("Session not found");

    const rows = db
      .select()
      .from(agentTerminalIo)
      .where(and(eq(agentTerminalIo.sessionId, sessionId), eq(agentTerminalIo.direction, "input")))
      .orderBy(asc(agentTerminalIo.id))
      .limit(32)
      .all();

    if (rows.length > 0) {
      for (const r of rows) {
        db.delete(agentTerminalIo).where(eq(agentTerminalIo.id, r.id)).run();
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
