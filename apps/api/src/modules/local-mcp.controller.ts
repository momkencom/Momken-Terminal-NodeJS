import crypto from "node:crypto";
import { spawn } from "node:child_process";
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
import { and, asc, eq } from "drizzle-orm";
import { getDatabase } from "../db";
import {
  hosts,
  localMcpServerRuntime,
  localMcpServers,
  localMcpServerTools,
} from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { decryptSecret, encryptSecret, getEncryptionKey } from "../common/secretbox";
import { isAgentOnline, recordAuditEvent } from "../terminal-engine/host-loader";
import { AgentsService } from "./agents.service";

export async function runLocalStdioMcpRpc(
  command: string,
  args: string[],
  workingDirectory: string,
  envVars: Record<string, string>,
  method: "tools/list" | "tools/call",
  toolName?: string,
  toolArgs?: Record<string, unknown>,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: workingDirectory || undefined,
      env: { ...process.env, ...envVars },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Local MCP server timed out"));
    }, 20_000);

    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
      const lines = stdout.split("\n");
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as { id?: number; result?: unknown; error?: { message?: string } };
          if (msg.id === 2) {
            clearTimeout(timer);
            child.kill("SIGTERM");
            if (msg.error) reject(new Error(msg.error.message || "Local MCP tool error"));
            else resolve(msg.result);
          }
        } catch {
          // incomplete line
        }
      }
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0 && code !== null) {
        reject(new Error(stderr.trim() || `Local MCP process exited with code ${code}`));
      }
    });

    const initReq = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "momken-terminal", version: "0.3.0" } },
    });
    const callReq = JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method,
      params: method === "tools/call" ? { name: toolName, arguments: toolArgs ?? {} } : {},
    });
    child.stdin.write(`${initReq}\n${callReq}\n`);
  });
}

@Controller("api/v1/mcp/local-servers")
@UseGuards(SessionAuthGuard)
export class LocalMcpController {
  private agents = new AgentsService();

  @Get()
  listServers(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const rows = db
      .select({
        id: localMcpServers.id,
        name: localMcpServers.name,
        description: localMcpServers.description,
        target: localMcpServers.target,
        host_id: localMcpServers.hostId,
        command: localMcpServers.command,
        working_directory: localMcpServers.workingDirectory,
        enabled: localMcpServers.enabled,
        approval_required: localMcpServers.approvalRequired,
        created_at: localMcpServers.createdAt,
        updated_at: localMcpServers.updatedAt,
        state: localMcpServerRuntime.state,
        last_seen_at: localMcpServerRuntime.lastSeenAt,
        last_error: localMcpServerRuntime.lastError,
      })
      .from(localMcpServers)
      .leftJoin(localMcpServerRuntime, eq(localMcpServerRuntime.serverId, localMcpServers.id))
      .where(eq(localMcpServers.ownerUserId, user.id))
      .orderBy(asc(localMcpServers.name))
      .all();

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      target: r.target,
      host_id: r.host_id ?? undefined,
      command: r.command,
      working_directory: r.working_directory || undefined,
      enabled: r.enabled,
      approval_required: r.approval_required,
      state: r.state || "stopped",
      last_seen_at: r.last_seen_at ?? undefined,
      last_error: r.last_error || undefined,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
  }

  @Post()
  createServer(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const name = String(body?.name ?? "").trim();
    const description = String(body?.description ?? "").trim();
    const target = body?.target === "terminal_host" ? "terminal_host" : "device";
    const hostId = body?.host_id ? String(body.host_id).trim() : null;
    const command = String(body?.command ?? "").trim();
    const workingDirectory = String(body?.working_directory ?? "").trim();
    const approvalRequired = body?.approval_required !== false;
    const args = Array.isArray(body?.args) ? body.args.map(String) : [];
    const envVars =
      body?.environment && typeof body.environment === "object" && !Array.isArray(body.environment)
        ? (body.environment as Record<string, string>)
        : {};

    if (!name || name.length > 80) throw new BadRequestException("Server name must be 1-80 characters");
    if (!command || command.length > 256) throw new BadRequestException("Command executable is required");

    const { db } = getDatabase();
    if (target === "device") {
      if (!hostId) throw new BadRequestException("host_id is required for device-target local MCP server");
      const host = db
        .select({ id: hosts.id })
        .from(hosts)
        .where(and(eq(hosts.id, hostId), eq(hosts.userId, user.id)))
        .get();
      if (!host) throw new BadRequestException("Selected device not found");
    }

    const encKey = getEncryptionKey();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.insert(localMcpServers)
      .values({
        id,
        ownerUserId: user.id,
        name,
        description,
        target,
        hostId: target === "device" ? hostId : null,
        command,
        argsCiphertext: encryptSecret(encKey, JSON.stringify(args)),
        workingDirectory,
        environmentCiphertext: encryptSecret(encKey, JSON.stringify(envVars)),
        enabled: false,
        approvalRequired,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(localMcpServerRuntime)
      .values({
        serverId: id,
        ownerUserId: user.id,
        state: "stopped",
        updatedAt: now,
      })
      .run();

    recordAuditEvent({
      userId: user.id,
      action: "local_mcp.server.created",
      resourceType: "local_mcp_server",
      resourceId: id,
      metadata: { name, target, host_id: hostId },
    });

    return {
      id,
      name,
      description,
      target,
      host_id: target === "device" ? hostId : undefined,
      command,
      working_directory: workingDirectory || undefined,
      enabled: false,
      approval_required: approvalRequired,
      state: "stopped",
      created_at: now,
      updated_at: now,
    };
  }

  @Delete(":id")
  @HttpCode(200)
  deleteServer(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const res = db
      .delete(localMcpServers)
      .where(and(eq(localMcpServers.id, id), eq(localMcpServers.ownerUserId, user.id)))
      .run();
    if (res.changes === 0) throw new NotFoundException("Local MCP server not found");
    return { status: "deleted" };
  }

  @Post(":id/enable")
  @HttpCode(200)
  enableServer(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const now = new Date().toISOString();
    const res = db
      .update(localMcpServers)
      .set({ enabled: true, updatedAt: now })
      .where(and(eq(localMcpServers.id, id), eq(localMcpServers.ownerUserId, user.id)))
      .run();
    if (res.changes === 0) throw new NotFoundException("Local MCP server not found");
    return { id, enabled: true };
  }

  @Post(":id/disable")
  @HttpCode(200)
  disableServer(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const now = new Date().toISOString();
    const res = db
      .update(localMcpServers)
      .set({ enabled: false, updatedAt: now })
      .where(and(eq(localMcpServers.id, id), eq(localMcpServers.ownerUserId, user.id)))
      .run();
    if (res.changes === 0) throw new NotFoundException("Local MCP server not found");
    db.update(localMcpServerRuntime)
      .set({ state: "stopped", updatedAt: now })
      .where(eq(localMcpServerRuntime.serverId, id))
      .run();
    return { id, enabled: false };
  }

  @Get(":id/tools")
  listTools(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const server = db
      .select({ id: localMcpServers.id })
      .from(localMcpServers)
      .where(and(eq(localMcpServers.id, id), eq(localMcpServers.ownerUserId, user.id)))
      .get();
    if (!server) throw new NotFoundException("Local MCP server not found");

    return db
      .select({
        name: localMcpServerTools.toolName,
        description: localMcpServerTools.toolDescription,
        input_schema: localMcpServerTools.inputSchema,
        enabled: localMcpServerTools.enabled,
        discovered_at: localMcpServerTools.discoveredAt,
      })
      .from(localMcpServerTools)
      .where(eq(localMcpServerTools.serverId, id))
      .orderBy(asc(localMcpServerTools.toolName))
      .all();
  }

  @Post(":id/refresh")
  @HttpCode(200)
  async refreshTools(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, sqlite } = getDatabase();
    const srv = db
      .select()
      .from(localMcpServers)
      .where(and(eq(localMcpServers.id, id), eq(localMcpServers.ownerUserId, user.id)))
      .get();
    if (!srv) throw new NotFoundException("Local MCP server not found");
    if (!srv.enabled) throw new BadRequestException("Local MCP server is disabled");

    let tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> = [];
    const now = new Date().toISOString();

    if (srv.target === "device") {
      if (!srv.hostId) throw new BadRequestException("Device host_id missing");
      const host = db.select().from(hosts).where(eq(hosts.id, srv.hostId)).get();
      if (!host || !isAgentOnline(host.agentLastSeenAt)) {
        throw new BadRequestException("Local MCP device Agent is offline or not enrolled");
      }
      const { output } = await this.agents.runAgentTask(srv.hostId, user.id, "local_mcp_discover", {
        command: srv.command,
        args_ciphertext: srv.argsCiphertext,
        working_directory: srv.workingDirectory,
        environment_ciphertext: srv.environmentCiphertext,
      });
      const parsed = JSON.parse(output) as { tools?: typeof tools };
      tools = parsed.tools ?? [];
    } else {
      const encKey = getEncryptionKey();
      const args = JSON.parse(decryptSecret(encKey, srv.argsCiphertext)) as string[];
      const envVars = JSON.parse(decryptSecret(encKey, srv.environmentCiphertext)) as Record<string, string>;
      const result = (await runLocalStdioMcpRpc(
        srv.command,
        args,
        srv.workingDirectory,
        envVars,
        "tools/list",
      ).catch((err) => {
        db.update(localMcpServerRuntime)
          .set({ state: "error", lastError: String(err?.message ?? err), updatedAt: now })
          .where(eq(localMcpServerRuntime.serverId, id))
          .run();
        throw new BadRequestException(err instanceof Error ? err.message : "Could not discover local MCP tools");
      })) as { tools?: typeof tools };
      tools = result?.tools ?? [];
    }

    if (tools.length > 100) {
      throw new BadRequestException("Local MCP server exposed more than 100 tools");
    }

    sqlite.transaction(() => {
      const existingRows = db
        .select()
        .from(localMcpServerTools)
        .where(eq(localMcpServerTools.serverId, id))
        .all();
      const enabledByName = new Map(existingRows.map((r) => [r.toolName, r.enabled]));
      db.delete(localMcpServerTools).where(eq(localMcpServerTools.serverId, id)).run();
      for (const tool of tools) {
        db.insert(localMcpServerTools)
          .values({
            id: crypto.randomUUID(),
            serverId: id,
            toolName: tool.name,
            toolDescription: tool.description ?? "",
            inputSchema: tool.inputSchema ?? {},
            enabled: enabledByName.get(tool.name) ?? false,
            discoveredAt: now,
          })
          .run();
      }
      db.update(localMcpServerRuntime)
        .set({ state: "online", lastSeenAt: now, lastError: "", updatedAt: now })
        .where(eq(localMcpServerRuntime.serverId, id))
        .run();
    })();

    return { server_id: id, discovered_count: tools.length, tools_require_owner_allowlist: true };
  }

  @Put(":id/tools/:toolName")
  setToolEnabled(
    @Param("id") id: string,
    @Param("toolName") toolName: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const srv = db
      .select({ id: localMcpServers.id })
      .from(localMcpServers)
      .where(and(eq(localMcpServers.id, id), eq(localMcpServers.ownerUserId, user.id)))
      .get();
    if (!srv) throw new NotFoundException("Local MCP server not found");

    const enabled = Boolean(body?.enabled);
    const res = db
      .update(localMcpServerTools)
      .set({ enabled })
      .where(and(eq(localMcpServerTools.serverId, id), eq(localMcpServerTools.toolName, toolName)))
      .run();
    if (res.changes === 0) throw new NotFoundException("Local MCP tool not found");
    return { ok: true, tool_name: toolName, enabled };
  }
}
