import crypto from "node:crypto";
import type { Response } from "express";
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
  Res,
  UseGuards,
} from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { getDatabase } from "../db";
import { agentTerminalIo, hosts, terminalSessions } from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import {
  loadOwnedHostConfig,
  recordAuditEvent,
  selectDeviceChannel,
} from "../terminal-engine/host-loader";
import { getSshManager, type TunnelConfigInput } from "../terminal-engine/ssh-manager";
import { AgentsService, shouldFallbackToSSH } from "./agents.service";

@Controller("api/v1/terminal/sessions")
@UseGuards(SessionAuthGuard)
export class TerminalController {
  private agents = new AgentsService();

  @Get()
  listSessions(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    return db
      .select({
        id: terminalSessions.id,
        host_id: terminalSessions.hostId,
        host_name: hosts.name,
        state: terminalSessions.state,
        cols: terminalSessions.cols,
        rows: terminalSessions.rows,
        transport_type: terminalSessions.transportType,
        started_at: terminalSessions.startedAt,
        ended_at: terminalSessions.endedAt,
      })
      .from(terminalSessions)
      .innerJoin(hosts, eq(hosts.id, terminalSessions.hostId))
      .where(eq(terminalSessions.userId, user.id))
      .orderBy(desc(terminalSessions.startedAt))
      .limit(50)
      .all();
  }

  @Post()
  async createSession(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const hostId = String(body?.host_id ?? "").trim();
    const cols = body?.cols ? Number(body.cols) : 120;
    const rows = body?.rows ? Number(body.rows) : 36;
    if (!hostId) throw new BadRequestException("host_id is required");
    if (!Number.isInteger(cols) || cols < 10 || cols > 500 || !Number.isInteger(rows) || rows < 4 || rows > 200) {
      throw new BadRequestException("cols must be 10-500 and rows must be 4-200");
    }

    let host;
    try {
      host = loadOwnedHostConfig(user.id, hostId);
    } catch {
      throw new NotFoundException("Device not found");
    }

    const sessionId = crypto.randomUUID();
    const now = new Date().toISOString();
    const { db } = getDatabase();
    let transportType = selectDeviceChannel(host);

    db.insert(terminalSessions)
      .values({
        id: sessionId,
        userId: user.id,
        hostId,
        state: "connecting",
        cols,
        rows,
        transportType,
        startedAt: now,
      })
      .run();

    const sshManager = getSshManager();
    try {
      if (transportType === "agent") {
        try {
          await this.agents.runAgentTask(
            hostId,
            user.id,
            "terminal_open",
            { session_id: sessionId, cols, rows },
            15_000,
          );
          sshManager.registerAgentSession(
            sessionId,
            hostId,
            user.id,
            cols,
            rows,
            (data) => {
              db.insert(agentTerminalIo)
                .values({
                  sessionId,
                  direction: "input",
                  data: data.toString("base64"),
                  createdAt: new Date().toISOString(),
                })
                .run();
            },
            (c, r) => {
              db.update(terminalSessions)
                .set({ cols: c, rows: r })
                .where(eq(terminalSessions.id, sessionId))
                .run();
            },
            () => {
              db.update(terminalSessions)
                .set({ state: "closed", endedAt: new Date().toISOString() })
                .where(eq(terminalSessions.id, sessionId))
                .run();
            },
          );
        } catch (err) {
          if (shouldFallbackToSSH(err) && host.connectionType === "hybrid") {
            transportType = "ssh";
            await sshManager.startTerminalSession(sessionId, host, cols, rows, () => {
              db.update(terminalSessions)
                .set({ state: "closed", endedAt: new Date().toISOString() })
                .where(eq(terminalSessions.id, sessionId))
                .run();
            });
          } else {
            throw err;
          }
        }
      } else {
        await sshManager.startTerminalSession(sessionId, host, cols, rows, () => {
          db.update(terminalSessions)
            .set({ state: "closed", endedAt: new Date().toISOString() })
            .where(eq(terminalSessions.id, sessionId))
            .run();
        });
      }
    } catch (err) {
      db.update(terminalSessions)
        .set({ state: "failed", endedAt: new Date().toISOString() })
        .where(eq(terminalSessions.id, sessionId))
        .run();
      throw new BadRequestException(
        err instanceof Error ? err.message : "Could not open terminal session",
      );
    }

    db.update(terminalSessions)
      .set({ state: "active", transportType })
      .where(eq(terminalSessions.id, sessionId))
      .run();

    recordAuditEvent({
      userId: user.id,
      action: "terminal.session.opened",
      resourceType: "host",
      resourceId: hostId,
      metadata: { session_id: sessionId, cols, rows, transport_type: transportType },
    });

    return {
      id: sessionId,
      host_id: hostId,
      state: "active",
      cols,
      rows,
      transport_type: transportType,
      started_at: now,
    };
  }

  @Get(":id/stream")
  streamSession(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const { db } = getDatabase();
    const row = db
      .select()
      .from(terminalSessions)
      .where(and(eq(terminalSessions.id, id), eq(terminalSessions.userId, user.id)))
      .get();
    if (!row) throw new NotFoundException("Terminal session not found");

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    res.write(": connected\n\n");

    const session = getSshManager().getSession(id);
    if (!session) {
      res.write(`event: closed\ndata: ${JSON.stringify({ status: row.state })}\n\n`);
      res.end();
      return;
    }

    for (const chunk of session.chunks) {
      res.write(`event: output\ndata: ${JSON.stringify({ data: chunk.data.toString("base64") })}\n\n`);
    }

    const onData = (entry: { data: Buffer }) => {
      res.write(`event: output\ndata: ${JSON.stringify({ data: entry.data.toString("base64") })}\n\n`);
    };
    const onClosed = () => {
      res.write(`event: closed\ndata: ${JSON.stringify({ status: "closed" })}\n\n`);
      cleanup();
      res.end();
    };
    const keepalive = setInterval(() => {
      res.write(": ping\n\n");
    }, 20_000);

    const cleanup = () => {
      clearInterval(keepalive);
      session.emitter.off("data", onData);
      session.emitter.off("closed", onClosed);
    };

    session.emitter.on("data", onData);
    session.emitter.once("closed", onClosed);
    res.on("close", cleanup);
  }

  @Post(":id/input")
  @HttpCode(200)
  writeInput(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const data = String(body?.data ?? "");
    if (Buffer.byteLength(data, "utf8") > 16384) {
      throw new BadRequestException("Terminal input exceeds 16 KiB");
    }
    const { db } = getDatabase();
    const row = db
      .select()
      .from(terminalSessions)
      .where(and(eq(terminalSessions.id, id), eq(terminalSessions.userId, user.id)))
      .get();
    if (!row) throw new NotFoundException("Terminal session not found");

    const active = getSshManager().getSession(id);
    if (!active || active.state !== "active") {
      throw new BadRequestException("Terminal session is not active");
    }
    active.writeInput(Buffer.from(data, "utf8"));
    return { status: "sent" };
  }

  @Post(":id/resize")
  @HttpCode(200)
  resizeSession(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const cols = Number(body?.cols ?? 0);
    const rows = Number(body?.rows ?? 0);
    if (!Number.isInteger(cols) || cols < 10 || cols > 500 || !Number.isInteger(rows) || rows < 4 || rows > 200) {
      throw new BadRequestException("Invalid terminal dimensions");
    }
    const { db } = getDatabase();
    const row = db
      .select()
      .from(terminalSessions)
      .where(and(eq(terminalSessions.id, id), eq(terminalSessions.userId, user.id)))
      .get();
    if (!row) throw new NotFoundException("Terminal session not found");

    const active = getSshManager().getSession(id);
    if (active && active.state === "active") {
      active.resize(cols, rows);
    }
    db.update(terminalSessions)
      .set({ cols, rows })
      .where(and(eq(terminalSessions.id, id), eq(terminalSessions.userId, user.id)))
      .run();
    return { status: "resized", cols, rows };
  }

  @Delete(":id")
  @HttpCode(200)
  closeSession(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const row = db
      .select()
      .from(terminalSessions)
      .where(and(eq(terminalSessions.id, id), eq(terminalSessions.userId, user.id)))
      .get();
    if (!row) throw new NotFoundException("Terminal session not found");

    getSshManager().getSession(id)?.close();
    db.update(terminalSessions)
      .set({ state: "closed", endedAt: row.endedAt ?? new Date().toISOString() })
      .where(and(eq(terminalSessions.id, id), eq(terminalSessions.userId, user.id)))
      .run();
    recordAuditEvent({
      userId: user.id,
      action: "terminal.session.closed",
      resourceType: "host",
      resourceId: row.hostId,
      metadata: { session_id: id },
    });
    return { status: "closed" };
  }

  @Get(":id/tunnels")
  listTunnels(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const row = db
      .select({ id: terminalSessions.id })
      .from(terminalSessions)
      .where(and(eq(terminalSessions.id, id), eq(terminalSessions.userId, user.id)))
      .get();
    if (!row) throw new NotFoundException("Terminal session not found");
    return getSshManager().listTunnels(id);
  }

  @Post(":id/tunnels")
  async createTunnel(
    @Param("id") id: string,
    @Body() body: TunnelConfigInput,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const row = db
      .select()
      .from(terminalSessions)
      .where(and(eq(terminalSessions.id, id), eq(terminalSessions.userId, user.id)))
      .get();
    if (!row) throw new NotFoundException("Terminal session not found");

    try {
      const info = await getSshManager().addTunnel(id, body);
      recordAuditEvent({
        userId: user.id,
        action: "terminal.tunnel.created",
        resourceType: "host",
        resourceId: row.hostId,
        metadata: { session_id: id, tunnel_id: info.id, type: info.type, address: info.address },
      });
      return info;
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Could not create tunnel");
    }
  }

  @Delete(":id/tunnels/:tunnelID")
  @HttpCode(200)
  closeTunnel(
    @Param("id") id: string,
    @Param("tunnelID") tunnelId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const row = db
      .select()
      .from(terminalSessions)
      .where(and(eq(terminalSessions.id, id), eq(terminalSessions.userId, user.id)))
      .get();
    if (!row) throw new NotFoundException("Terminal session not found");
    if (!getSshManager().closeTunnel(id, tunnelId)) {
      throw new NotFoundException("Tunnel not found");
    }
    recordAuditEvent({
      userId: user.id,
      action: "terminal.tunnel.closed",
      resourceType: "host",
      resourceId: row.hostId,
      metadata: { session_id: id, tunnel_id: tunnelId },
    });
    return { status: "closed" };
  }
}
