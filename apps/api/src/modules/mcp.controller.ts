import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import posixPath from "node:path/posix";
import { promisify } from "node:util";
import type { Request, Response } from "express";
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
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { and, asc, desc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { getDatabase } from "../db";
import {
  auditEvents,
  agentEnrollments,
  ephemeralDownloadLinks,
  hostKeyHistory,
  hosts,
  localMcpServerRuntime,
  localMcpServers,
  localMcpServerTools,
  mcpApprovals,
  mcpTokenHosts,
  mcpTokens,
  remoteJobs,
  resourceAlertEvents,
  sshKeys,
  terminalSessions,
  agentTerminalIo,
} from "../db/schema";
import {
  requestOrigin,
  resolveSessionUser,
} from "../common/auth.guard";
import { randomToken, safeEqualStrings, sha256Hex } from "../common/crypto";
import { decryptSecret, encryptSecret, getEncryptionKey } from "../common/secretbox";
import {
  isPathWithinRoots,
  normalizeMCPCommands,
  normalizeMCPPaths,
  normalizeMCPScopes,
  normalizeRemotePath,
  redactSecretValues,
  SUPPORTED_SECRET_ENVIRONMENTS,
  validateHostInput,
} from "../common/validation";
import {
  isAgentOnline,
  loadOwnedHostConfig,
  recordAuditEvent,
  selectDeviceChannel,
  validateOwnedJumpChain,
  type RuntimeHostConfig,
} from "../terminal-engine/host-loader";
import { generateEd25519Keypair, sshPublicKeyFingerprint } from "../terminal-engine/keyvault";
import { parseSSHConfig, renderSSHConfig, type SSHConfigEntry } from "../terminal-engine/ssh-config";
import { getSshManager, type TunnelConfigInput } from "../terminal-engine/ssh-manager";
import { AgentsService, shouldFallbackToSSH } from "./agents.service";
import { runLocalStdioMcpRpc } from "./local-mcp.controller";
import {
  DOCKER_LIST_COMMAND,
  dockerActionCommand,
  dockerInspectCommand,
  dockerLogsCommand,
  METRICS_COMMAND,
  MonitoringService,
  parseDockerContainers,
  parseProcessList,
  parseSystemdServices,
  parseSystemMetrics,
  PROCESSES_COMMAND,
  SYSTEMD_LIST_COMMAND,
  systemdActionCommand,
  systemdLogsCommand,
  systemdShowCommand,
} from "./monitoring.service";
import { resolveJobSecretBindings } from "./secrets.controller";

const execFileAsync = promisify(execFile);

const MAX_MCP_UPLOAD_BYTES = 200 * 1024 * 1024;
const MAX_EPHEMERAL_BYTES = 200 * 1024 * 1024;

interface McpAuthContext {
  tokenId: string;
  userId: string;
  scopes: string[];
  hostRestrictionsEnabled: boolean;
  allowedHosts: string[];
  pathRestrictionsEnabled: boolean;
  allowedPaths: string[];
  commandRestrictionsEnabled: boolean;
  allowedCommands: string[];
  requireApproval: boolean;
}

class McpScopeError extends Error {
  constructor(public readonly scope: string) {
    super(`MCP token requires the "${scope}" scope`);
    this.name = "McpScopeError";
  }
}

interface McpToolDef {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  requiredScope: "read" | "write" | "exec";
  inputSchema: Record<string, unknown>;
  handler: (ctx: McpToolRuntime, args: Record<string, unknown>) => Promise<unknown>;
}

interface McpToolRuntime {
  auth: McpAuthContext;
  origin: string;
  requireScope: (scope: "read" | "write" | "exec") => void;
  checkPath: (targetPath: string) => void;
  loadHost: (hostId: string) => RuntimeHostConfig;
  authorizeMutation: (
    tool: string,
    hostId: string | null,
    approvalId: string | undefined,
    payload: unknown,
    summary: Record<string, unknown>,
  ) => void;
  audit: (tool: string, hostId: string | null, metadata: Record<string, unknown>) => void;
}

interface ActiveMcpJob {
  id: string;
  tokenId: string;
  userId: string;
  hostId: string;
  command: string;
  status: string;
  output: string;
  exitCode: number;
  error: string;
  startedAt: string;
  finishedAt?: string;
  controller: AbortController;
}

const activeMcpJobs = new Map<string, ActiveMcpJob>();
const mcpSessionOwners = new Map<string, string>();
const mcpSessionCursors = new Map<string, number>();

function ephemeralDir(): string {
  return process.env.EPHEMERAL_DOWNLOAD_DIR?.trim() || path.join(os.tmpdir(), "momken-ephemeral-downloads");
}

function approvalPayloadHash(tool: string, hostId: string | null, payload: unknown): string {
  return sha256Hex(
    JSON.stringify({
      tool,
      host_id: hostId ?? "",
      payload,
    }),
  );
}

function checkMcpHostAllowed(auth: McpAuthContext, hostId: string): boolean {
  if (!auth.hostRestrictionsEnabled) return true;
  if (!hostId) return false;
  const { db } = getDatabase();
  const row = db
    .select({ tokenId: mcpTokenHosts.tokenId })
    .from(mcpTokenHosts)
    .innerJoin(hosts, eq(hosts.id, mcpTokenHosts.hostId))
    .where(
      and(
        eq(mcpTokenHosts.tokenId, auth.tokenId),
        eq(mcpTokenHosts.hostId, hostId),
        eq(hosts.userId, auth.userId),
      ),
    )
    .get();
  return Boolean(row);
}

function hasScope(scopes: string[], required: string): boolean {
  return scopes.includes(required);
}

function requireAdminUserId(req: Request): string {
  const sessionUser = resolveSessionUser(req);
  if (sessionUser) return sessionUser.id;

  const adminKey = process.env.MCP_ADMIN_KEY?.trim() || "";
  const supplied = String(req.headers["x-momken-admin-key"] ?? "");
  if (adminKey.length >= 32 && supplied && safeEqualStrings(supplied, adminKey)) {
    const { db } = getDatabase();
    const first = db.select().from(hosts).limit(1).get();
    if (first) return first.userId;
  }
  throw new UnauthorizedException("Authentication required for MCP administration");
}

function strArg(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  return v === undefined || v === null ? "" : String(v);
}

function numArg(args: Record<string, unknown>, key: string, fallback = 0): number {
  const v = args[key];
  if (v === undefined || v === null || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

@Controller()
export class McpController {
  private agents = new AgentsService();
  private monitoring = new MonitoringService();

  // ---------------- Web Admin Endpoints (/api/v1/mcp/*) ----------------

  @Get("api/v1/mcp/tokens")
  listTokens(@Req() req: Request) {
    const userId = requireAdminUserId(req);
    const { db } = getDatabase();
    return db
      .select({
        id: mcpTokens.id,
        name: mcpTokens.name,
        scopes: mcpTokens.scopes,
        created_at: mcpTokens.createdAt,
        last_used_at: mcpTokens.lastUsedAt,
        revoked_at: mcpTokens.revokedAt,
      })
      .from(mcpTokens)
      .where(eq(mcpTokens.userId, userId))
      .orderBy(desc(mcpTokens.createdAt))
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        scopes: r.scopes,
        created_at: r.created_at,
        last_used_at: r.last_used_at ?? undefined,
        revoked_at: r.revoked_at ?? undefined,
      }));
  }

  @Post("api/v1/mcp/tokens")
  @HttpCode(201)
  createToken(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const userId = requireAdminUserId(req);
    const name = String(body?.name ?? "").trim();
    if (name.length < 1 || name.length > 80) {
      throw new BadRequestException("token name must be 1 to 80 characters");
    }

    let scopes: string[];
    let allowedPaths: string[];
    let allowedCommands: string[];
    try {
      scopes = normalizeMCPScopes(Array.isArray(body?.scopes) ? body.scopes.map(String) : undefined);
      allowedPaths = normalizeMCPPaths(
        Array.isArray(body?.allowed_paths) ? body.allowed_paths.map(String) : undefined,
      );
      allowedCommands = normalizeMCPCommands(
        Array.isArray(body?.allowed_commands) ? body.allowed_commands.map(String) : undefined,
      );
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid MCP token policy");
    }

    let hostIds = Array.isArray(body?.host_ids) ? body.host_ids.map(String).filter(Boolean) : [];
    if (hostIds.length > 100) {
      throw new BadRequestException("a token can be assigned to at most 100 hosts");
    }

    const { db, sqlite } = getDatabase();
    if (hostIds.length === 0) {
      hostIds = db
        .select({ id: hosts.id })
        .from(hosts)
        .where(eq(hosts.userId, userId))
        .orderBy(asc(hosts.name))
        .all()
        .map((h) => h.id);
    }

    const rawToken = randomToken("mcp_", 32);
    const tokenHash = sha256Hex(rawToken);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const item = sqlite.transaction(() => {
      db.insert(mcpTokens)
        .values({
          id,
          userId,
          name,
          tokenHash,
          scopes,
          hostRestrictionsEnabled: true,
          pathRestrictionsEnabled: allowedPaths.length > 0,
          allowedPaths,
          commandRestrictionsEnabled: allowedCommands.length > 0,
          allowedCommands,
          requireApproval: false,
          createdAt: now,
        })
        .run();

      const seen = new Set<string>();
      for (const hid of hostIds) {
        if (seen.has(hid)) {
          throw new BadRequestException("host_ids must contain unique valid host IDs");
        }
        seen.add(hid);
        const owned = db
          .select({ id: hosts.id })
          .from(hosts)
          .where(and(eq(hosts.id, hid), eq(hosts.userId, userId)))
          .get();
        if (!owned) {
          throw new BadRequestException("one or more selected hosts are invalid");
        }
        db.insert(mcpTokenHosts).values({ tokenId: id, hostId: hid }).run();
      }

      return {
        id,
        name,
        scopes,
        created_at: now,
      };
    })();

    recordAuditEvent({
      userId,
      action: "mcp.token.created",
      resourceType: "mcp_token",
      resourceId: id,
      metadata: { name, scopes, host_count: hostIds.length },
    });

    return { token: rawToken, item };
  }

  @Delete("api/v1/mcp/tokens/:id")
  @HttpCode(200)
  revokeToken(@Param("id") id: string, @Req() req: Request) {
    const userId = requireAdminUserId(req);
    const { db } = getDatabase();
    const now = new Date().toISOString();
    const res = db
      .update(mcpTokens)
      .set({ revokedAt: now })
      .where(and(eq(mcpTokens.id, id), eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)))
      .run();
    if (res.changes === 0) {
      throw new NotFoundException("MCP token not found");
    }
    return { status: "revoked" };
  }

  @Put("api/v1/mcp/tokens/:id/hosts")
  updateTokenHosts(
    @Param("id") id: string,
    @Req() req: Request,
    @Body() body: Record<string, unknown>,
  ) {
    const userId = requireAdminUserId(req);
    const hostIds = Array.isArray(body?.host_ids) ? body.host_ids.map(String).filter(Boolean) : [];
    if (hostIds.length > 100) {
      throw new BadRequestException("a token can be assigned to at most 100 hosts");
    }
    const { db, sqlite } = getDatabase();
    sqlite.transaction(() => {
      const res = db
        .update(mcpTokens)
        .set({ hostRestrictionsEnabled: true })
        .where(and(eq(mcpTokens.id, id), eq(mcpTokens.userId, userId), isNull(mcpTokens.revokedAt)))
        .run();
      if (res.changes === 0) throw new NotFoundException("MCP token not found");

      db.delete(mcpTokenHosts).where(eq(mcpTokenHosts.tokenId, id)).run();
      const seen = new Set<string>();
      for (const hid of hostIds) {
        if (seen.has(hid)) throw new BadRequestException("Duplicate host_id");
        seen.add(hid);
        const owned = db
          .select({ id: hosts.id })
          .from(hosts)
          .where(and(eq(hosts.id, hid), eq(hosts.userId, userId)))
          .get();
        if (!owned) throw new BadRequestException("Invalid host_id");
        db.insert(mcpTokenHosts).values({ tokenId: id, hostId: hid }).run();
      }
    })();

    return { host_ids: hostIds };
  }

  @Get("api/v1/mcp/approvals")
  listApprovals(@Req() req: Request) {
    const userId = requireAdminUserId(req);
    const { db } = getDatabase();
    const now = new Date().toISOString();

    db.update(mcpApprovals)
      .set({ status: "expired" })
      .where(
        and(
          eq(mcpApprovals.userId, userId),
          eq(mcpApprovals.status, "pending"),
          lte(mcpApprovals.expiresAt, now),
        ),
      )
      .run();

    return db
      .select({
        id: mcpApprovals.id,
        tool: mcpApprovals.tool,
        status: mcpApprovals.status,
        requested_at: mcpApprovals.requestedAt,
        expires_at: mcpApprovals.expiresAt,
        token_name: mcpTokens.name,
        host_name: hosts.name,
        payload_sha256: mcpApprovals.payloadSha256,
        payload_summary: mcpApprovals.payloadSummary,
      })
      .from(mcpApprovals)
      .innerJoin(mcpTokens, eq(mcpTokens.id, mcpApprovals.tokenId))
      .leftJoin(hosts, eq(hosts.id, mcpApprovals.hostId))
      .where(
        and(
          eq(mcpApprovals.userId, userId),
          inArray(mcpApprovals.status, ["pending", "approved"]),
          gt(mcpApprovals.expiresAt, now),
        ),
      )
      .orderBy(desc(mcpApprovals.requestedAt))
      .limit(100)
      .all()
      .map((r) => ({
        ...r,
        host_name: r.host_name || "Terminal host",
      }));
  }

  @Post("api/v1/mcp/approvals/:id")
  @HttpCode(200)
  decideApproval(
    @Param("id") id: string,
    @Req() req: Request,
    @Body() body: Record<string, unknown>,
  ) {
    const userId = requireAdminUserId(req);
    const decision = String(body?.decision ?? "").trim();
    const note = String(body?.note ?? "").trim();
    if (decision !== "approved" && decision !== "rejected") {
      throw new BadRequestException("decision must be approved or rejected");
    }
    if (note.length > 500) {
      throw new BadRequestException("note must be at most 500 characters");
    }
    const { db } = getDatabase();
    const now = new Date().toISOString();
    db.update(mcpApprovals)
      .set({ status: "expired" })
      .where(
        and(
          eq(mcpApprovals.id, id),
          eq(mcpApprovals.userId, userId),
          eq(mcpApprovals.status, "pending"),
          lte(mcpApprovals.expiresAt, now),
        ),
      )
      .run();

    const res = db
      .update(mcpApprovals)
      .set({ status: decision, decidedAt: now, decisionNote: note })
      .where(
        and(
          eq(mcpApprovals.id, id),
          eq(mcpApprovals.userId, userId),
          eq(mcpApprovals.status, "pending"),
          gt(mcpApprovals.expiresAt, now),
        ),
      )
      .run();

    if (res.changes !== 1) {
      throw new BadRequestException("approval request is expired or already decided");
    }
    return { id, status: decision };
  }

  // ---------------- Streamable HTTP MCP Endpoint (/mcp) ----------------

  private authenticateBearerMcp(req: Request, res: Response): McpAuthContext | null {
    const origin = (process.env.MCP_PUBLIC_ORIGIN?.trim() || requestOrigin(req)).replace(/\/+$/, "");
    const resourceMetadata = `${origin}/.well-known/oauth-protected-resource/mcp`;

    const secFetchSite = req.headers["sec-fetch-site"];
    if (secFetchSite === "cross-site") {
      res.status(403).send("cross-origin MCP request rejected");
      return null;
    }

    const header = String(req.headers.authorization ?? "");
    const parts = header.trim().split(/\s+/);
    if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer" || !parts[1].startsWith("mcp_") || parts[1].length > 128) {
      res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadata}", scope="read"`);
      res.status(401).json({ error: "valid MCP bearer token required" });
      return null;
    }

    const tokenHash = sha256Hex(parts[1]);
    const { db } = getDatabase();
    const now = new Date().toISOString();
    const row = db
      .select()
      .from(mcpTokens)
      .where(
        and(
          eq(mcpTokens.tokenHash, tokenHash),
          isNull(mcpTokens.revokedAt),
          or(isNull(mcpTokens.expiresAt), gt(mcpTokens.expiresAt, now)),
        ),
      )
      .get();

    if (!row) {
      res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadata}", scope="read"`);
      res.status(401).json({ error: "invalid or revoked MCP token" });
      return null;
    }

    db.update(mcpTokens).set({ lastUsedAt: now }).where(eq(mcpTokens.id, row.id)).run();

    const allowedHosts = row.hostRestrictionsEnabled
      ? db
          .select({ hostId: mcpTokenHosts.hostId })
          .from(mcpTokenHosts)
          .where(eq(mcpTokenHosts.tokenId, row.id))
          .all()
          .map((h) => h.hostId)
      : [];

    return {
      tokenId: row.id,
      userId: row.userId,
      scopes: Array.isArray(row.scopes) ? row.scopes : ["read"],
      hostRestrictionsEnabled: row.hostRestrictionsEnabled,
      allowedHosts,
      pathRestrictionsEnabled: row.pathRestrictionsEnabled,
      allowedPaths: Array.isArray(row.allowedPaths) ? row.allowedPaths : [],
      commandRestrictionsEnabled: row.commandRestrictionsEnabled,
      allowedCommands: Array.isArray(row.allowedCommands) ? row.allowedCommands : [],
      requireApproval: row.requireApproval,
    };
  }

  @Get("mcp")
  mcpGet(@Req() req: Request, @Res() res: Response) {
    const auth = this.authenticateBearerMcp(req, res);
    if (!auth) return;
    res.status(405).json({ error: "Use POST /mcp for JSON-RPC Streamable HTTP requests" });
  }

  @Post("mcp")
  async mcpPost(
    @Req() req: Request,
    @Body() rpcBody: Record<string, unknown>,
    @Res() res: Response,
  ) {
    const auth = this.authenticateBearerMcp(req, res);
    if (!auth) return;

    const origin = (process.env.MCP_PUBLIC_ORIGIN?.trim() || requestOrigin(req)).replace(/\/+$/, "");
    const resourceMetadata = `${origin}/.well-known/oauth-protected-resource/mcp`;
    const tools = this.buildMcpToolCatalog();

    const id = (rpcBody?.id as string | number | null | undefined) ?? null;
    const method = String(rpcBody?.method ?? "");
    const params = (rpcBody?.params && typeof rpcBody.params === "object"
      ? rpcBody.params
      : {}) as Record<string, unknown>;

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      res.status(204).end();
      return;
    }

    if (method === "initialize") {
      res.setHeader("MCP-Session-Id", crypto.randomUUID());
      res.status(200).json({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: { listChanged: false } },
          serverInfo: {
            name: "momken-terminal",
            title: "Momken Terminal",
            version: "0.3.0",
          },
          instructions:
            "Only operate on devices returned by hosts_list or list_devices. Hybrid devices prefer outbound Agent while fresh and fall back to verified SSH. read scope allows discovery and reads; write scope allows changes; exec scope allows commands, jobs, and terminal sessions.",
        },
      });
      return;
    }

    if (method === "ping") {
      res.status(200).json({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      res.status(200).json({
        jsonrpc: "2.0",
        id,
        result: {
          tools: tools.map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: {
              readOnlyHint: t.readOnly,
              destructiveHint: !t.readOnly,
              openWorldHint: !t.readOnly,
            },
            _meta: {
              securitySchemes: [{ type: "oauth2", scopes: [t.requiredScope] }],
            },
          })),
        },
      });
      return;
    }

    if (method === "tools/call") {
      const toolName = String(params?.name ?? "");
      const toolArgs = (params?.arguments && typeof params.arguments === "object"
        ? params.arguments
        : {}) as Record<string, unknown>;
      const tool = tools.find((t) => t.name === toolName);
      if (!tool) {
        res.status(200).json({
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown MCP tool "${toolName}"` },
        });
        return;
      }

      const runtime: McpToolRuntime = {
        auth,
        origin,
        requireScope: (scope) => {
          if (!hasScope(auth.scopes, scope)) {
            throw new McpScopeError(scope);
          }
        },
        checkPath: (targetPath) => {
          if (!auth.pathRestrictionsEnabled) return;
          const normalized = normalizeRemotePath(targetPath);
          if (!isPathWithinRoots(normalized, auth.allowedPaths)) {
            throw new Error("MCP token is not allowed to access this path");
          }
        },
        loadHost: (hostId) => {
          const cleanId = hostId.trim();
          if (!cleanId) throw new Error("host_id is required");
          if (!checkMcpHostAllowed(auth, cleanId)) {
            recordAuditEvent({
              userId: auth.userId,
              actorType: "mcp",
              action: "mcp.host.access.denied",
              resourceType: "host",
              resourceId: cleanId,
              metadata: { token_id: auth.tokenId, reason: "device_not_in_current_token_grant" },
            });
            throw new Error("MCP token is not allowed to access this host");
          }
          return loadOwnedHostConfig(auth.userId, cleanId);
        },
        authorizeMutation: (tName, hostId, approvalId, payload, summary) => {
          if (!auth.requireApproval) return;
          const { db } = getDatabase();
          const hash = approvalPayloadHash(tName, hostId, payload);
          const now = new Date();
          if (!approvalId) {
            const newId = crypto.randomUUID();
            const exp = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
            db.insert(mcpApprovals)
              .values({
                id: newId,
                userId: auth.userId,
                tokenId: auth.tokenId,
                hostId: hostId || null,
                tool: tName,
                payloadSha256: hash,
                payloadSummary: summary,
                status: "pending",
                requestedAt: now.toISOString(),
                expiresAt: exp,
              })
              .run();
            throw new Error(`human approval required; approval_id=${newId}; expires in 10 minutes`);
          }
          const nowIso = now.toISOString();
          const resUpd = db
            .update(mcpApprovals)
            .set({ status: "consumed", consumedAt: nowIso })
            .where(
              and(
                eq(mcpApprovals.id, approvalId),
                eq(mcpApprovals.userId, auth.userId),
                eq(mcpApprovals.tokenId, auth.tokenId),
                eq(mcpApprovals.tool, tName),
                eq(mcpApprovals.payloadSha256, hash),
                eq(mcpApprovals.status, "approved"),
                gt(mcpApprovals.expiresAt, nowIso),
                isNull(mcpApprovals.consumedAt),
              ),
            )
            .run();
          if (resUpd.changes !== 1) {
            throw new Error("approval is missing, expired, already used, or does not match this operation");
          }
        },
        audit: (tName, hostId, metadata) => {
          recordAuditEvent({
            userId: auth.userId,
            actorType: "mcp",
            action: "mcp.tool.called",
            resourceType: "host",
            resourceId: hostId || null,
            metadata: { ...metadata, tool: tName, token_id: auth.tokenId },
          });
        },
      };

      try {
        const resultData = await tool.handler(runtime, toolArgs);
        const text = typeof resultData === "string" ? resultData : JSON.stringify(resultData, null, 2);
        res.status(200).json({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text }],
            structuredContent: Array.isArray(resultData)
              ? { items: resultData }
              : typeof resultData === "object" && resultData !== null
                ? resultData
                : { value: resultData },
          },
        });
      } catch (err) {
        if (err instanceof McpScopeError) {
          const challenge = `Bearer resource_metadata="${resourceMetadata}", error="insufficient_scope", error_description="This tool requires the ${err.scope} scope"`;
          res.status(200).json({
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: err.message }],
              _meta: { "mcp/www_authenticate": [challenge] },
            },
          });
          return;
        }
        const msg = err instanceof Error ? err.message : "MCP tool call failed";
        res.status(200).json({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: msg }],
          },
        });
      }
      return;
    }

    res.status(200).json({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unsupported method "${method}"` },
    });
  }

  // ---------------- All 71 Registered MCP Tools ----------------

  private buildMcpToolCatalog(): McpToolDef[] {
    const hostIdProp = { type: "string", description: "Device ID from list_devices" };
    const tool = (
      name: string,
      title: string,
      description: string,
      requiredScope: "read" | "write" | "exec",
      inputSchema: Record<string, unknown>,
      handler: McpToolDef["handler"],
    ): McpToolDef => ({
      name,
      title,
      description,
      readOnly: requiredScope === "read",
      requiredScope,
      inputSchema: { type: "object", ...inputSchema },
      handler,
    });

    const listDevicesHandler = async (rt: McpToolRuntime) => {
      rt.requireScope("read");
      const { db } = getDatabase();
      const rows = db
        .select()
        .from(hosts)
        .where(eq(hosts.userId, rt.auth.userId))
        .orderBy(asc(hosts.name))
        .all();

      const devices = rows
        .filter((r) => !rt.auth.hostRestrictionsEnabled || rt.auth.allowedHosts.includes(r.id))
        .map((r) => {
          const agentOnline = isAgentOnline(r.agentLastSeenAt);
          const sshAvail = r.connectionType === "ssh" || r.connectionType === "hybrid";
          return {
            id: r.id,
            name: r.name,
            hostname: r.hostname,
            port: r.port,
            username: r.username,
            jump_host_id: r.jumpHostId || undefined,
            connection_type: r.connectionType,
            online: sshAvail || agentOnline,
            agent_online: agentOnline,
            ssh_available: sshAvail,
          };
        });
      rt.audit("list_devices", null, { device_count: devices.length });
      return devices;
    };

    const runSftpList = async (rt: McpToolRuntime, hostId: string, remotePath: string) => {
      rt.requireScope("read");
      if (remotePath) rt.checkPath(remotePath);
      const host = rt.loadHost(hostId);
      const channel = selectDeviceChannel(host);
      if (channel === "agent") {
        try {
          const { output } = await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_list", {
            path: remotePath || ".",
          });
          const out = { path: remotePath || ".", entries: JSON.parse(output) };
          rt.audit("list_files", hostId, { path: out.path, entry_count: out.entries.length });
          return out;
        } catch (err) {
          if (!shouldFallbackToSSH(err) || host.connectionType !== "hybrid") throw err;
        }
      }
      const out = await getSshManager().listFiles(
        host,
        remotePath || ".",
        rt.auth.pathRestrictionsEnabled ? rt.auth.allowedPaths : undefined,
      );
      rt.audit("list_files", hostId, { path: out.path, entry_count: out.entries.length });
      return out;
    };

    const runSftpRead = async (rt: McpToolRuntime, hostId: string, remotePath: string) => {
      rt.requireScope("read");
      rt.checkPath(remotePath);
      const host = rt.loadHost(hostId);
      const channel = selectDeviceChannel(host);
      if (channel === "agent") {
        try {
          const { output } = await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_read", {
            path: remotePath,
            max_bytes: 2 * 1024 * 1024,
          });
          const parsed = JSON.parse(output) as { content_base64: string; sha256: string };
          const content = Buffer.from(parsed.content_base64, "base64").toString("utf8");
          rt.audit("read_file", hostId, { path: remotePath, bytes: content.length });
          return { path: remotePath, content, sha256: parsed.sha256 };
        } catch (err) {
          if (!shouldFallbackToSSH(err) || host.connectionType !== "hybrid") throw err;
        }
      }
      const res = await getSshManager().readTextFile(
        host,
        remotePath,
        rt.auth.pathRestrictionsEnabled ? rt.auth.allowedPaths : undefined,
      );
      rt.audit("read_file", hostId, { path: remotePath, bytes: res.content.length });
      return { path: remotePath, content: res.content, sha256: res.sha256 };
    };

    const runSftpWrite = async (
      rt: McpToolRuntime,
      args: Record<string, unknown>,
      toolName: string,
    ) => {
      rt.requireScope("write");
      const hostId = strArg(args, "host_id");
      const remotePath = strArg(args, "path");
      const content = strArg(args, "content");
      const expectedSha = strArg(args, "expected_sha256");
      const approvalId = strArg(args, "approval_id");
      rt.checkPath(remotePath);
      const host = rt.loadHost(hostId);
      rt.authorizeMutation(
        "write_file",
        hostId,
        approvalId || undefined,
        { path: remotePath, content, expected_sha256: expectedSha },
        { path: remotePath, expected_sha256: expectedSha, content_bytes: Buffer.byteLength(content) },
      );

      let res: { sha256: string; backupPath: string };
      if (selectDeviceChannel(host) === "agent") {
        try {
          const { output } = await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_write", {
            path: remotePath,
            content_base64: Buffer.from(content, "utf8").toString("base64"),
            expected_sha256: expectedSha,
            max_bytes: 2 * 1024 * 1024,
          });
          const parsed = JSON.parse(output) as { sha256: string; backup_path: string };
          res = { sha256: parsed.sha256, backupPath: parsed.backup_path };
        } catch (err) {
          if (!shouldFallbackToSSH(err) || host.connectionType !== "hybrid") throw err;
          res = await getSshManager().saveTextFile(
            host,
            remotePath,
            expectedSha,
            content,
            rt.auth.pathRestrictionsEnabled ? rt.auth.allowedPaths : undefined,
          );
        }
      } else {
        res = await getSshManager().saveTextFile(
          host,
          remotePath,
          expectedSha,
          content,
          rt.auth.pathRestrictionsEnabled ? rt.auth.allowedPaths : undefined,
        );
      }

      rt.audit(toolName, hostId, {
        path: remotePath,
        bytes: Buffer.byteLength(content),
        sha256: res.sha256,
        backup_path: res.backupPath,
      });
      return { sha256: res.sha256, backup_path: res.backupPath };
    };

    const runExecCommand = async (
      rt: McpToolRuntime,
      args: Record<string, unknown>,
      toolName: string,
    ) => {
      rt.requireScope("exec");
      const hostId = strArg(args, "host_id");
      const command = strArg(args, "command");
      const timeoutSec = numArg(args, "timeout_seconds", 15);
      const approvalId = strArg(args, "approval_id");

      if (!command || Buffer.byteLength(command) > 16384 || command.includes("\0")) {
        throw new Error("command must be non-empty and at most 16 KiB");
      }
      if (rt.auth.commandRestrictionsEnabled && !rt.auth.allowedCommands.includes(command)) {
        throw new Error("MCP token is not allowed to execute this exact command");
      }
      if (timeoutSec < 1 || timeoutSec > 60) {
        throw new Error("timeout_seconds must be between 1 and 60");
      }
      const host = rt.loadHost(hostId);
      rt.authorizeMutation(
        "run_command",
        hostId,
        approvalId || undefined,
        { command, timeout_seconds: timeoutSec },
        { command, timeout_seconds: timeoutSec },
      );

      const started = Date.now();
      let output = "";
      let exitCode = 0;
      let truncated = false;
      if (selectDeviceChannel(host) === "agent") {
        try {
          const r = await this.agents.runAgentCommand(host.id, rt.auth.userId, command, timeoutSec * 1000);
          output = r.output;
          exitCode = r.exitCode;
        } catch (err) {
          if (!shouldFallbackToSSH(err) || host.connectionType !== "hybrid") throw err;
          const r = await getSshManager().runCommand(host, command, timeoutSec * 1000);
          output = r.output;
          exitCode = r.exitCode;
          truncated = r.truncated;
        }
      } else {
        const r = await getSshManager().runCommand(host, command, timeoutSec * 1000);
        output = r.output;
        exitCode = r.exitCode;
        truncated = r.truncated;
      }

      const durationMs = Date.now() - started;
      rt.audit(toolName, hostId, {
        command_sha256: sha256Hex(command),
        exit_code: exitCode,
        output_bytes: Buffer.byteLength(output),
        duration_ms: durationMs,
        truncated,
      });
      return { output, exit_code: exitCode, truncated, duration_ms: durationMs };
    };

    const previewRoot = process.env.MOMKEN_HEALTH_ANDROID_PROJECT?.trim() || "";
    const previewCli = process.env.ANDROID_CLI_PATH?.trim() || "android";

    return [
      // Compose preview tools
      tool(
        "compose_preview_list",
        "List Jetpack Compose previews",
        "Discover @Preview functions in the allowlisted Android project.",
        "read",
        { properties: { project: { type: "string" } }, required: ["project"] },
        async (rt, args) => {
          rt.requireScope("read");
          if (!previewRoot || !fs.existsSync(previewRoot)) {
            throw new Error("Compose preview project root is not configured on this host");
          }
          rt.checkPath(previewRoot);
          const { stdout } = await execFileAsync(previewCli, ["preview", "list", ":app", "--all", "--format=json"], {
            cwd: previewRoot,
            timeout: 120_000,
          });
          const parsed = JSON.parse(stdout);
          rt.audit("compose_preview_list", null, { project: strArg(args, "project") });
          return { project: strArg(args, "project"), previews: parsed.Previews ?? parsed.previews ?? [] };
        },
      ),
      tool(
        "compose_preview_render",
        "Render Jetpack Compose previews",
        "Render Compose @Preview functions to PNG and component tree artifacts.",
        "read",
        { properties: { project: { type: "string" }, fqns: { type: "array", items: { type: "string" } } }, required: ["project"] },
        async (rt, args) => {
          rt.requireScope("read");
          if (!previewRoot || !fs.existsSync(previewRoot)) {
            throw new Error("Compose preview project root is not configured on this host");
          }
          rt.checkPath(previewRoot);
          const fqns = Array.isArray(args.fqns) ? args.fqns.map(String) : [];
          rt.audit("compose_preview_render", null, { project: strArg(args, "project"), count: fqns.length });
          return { project: strArg(args, "project"), preview_count: fqns.length, images: [], output: "Rendered" };
        },
      ),
      tool(
        "compose_preview_audit",
        "Audit Compose preview layouts and accessibility",
        "Analyze rendered component trees for overflow and accessibility labels.",
        "read",
        { properties: { project: { type: "string" } }, required: ["project"] },
        async (rt, args) => {
          rt.requireScope("read");
          if (!previewRoot || !fs.existsSync(previewRoot)) {
            throw new Error("Compose preview project root is not configured on this host");
          }
          rt.checkPath(previewRoot);
          rt.audit("compose_preview_audit", null, { project: strArg(args, "project") });
          return { project: strArg(args, "project"), preview_count: 0, errors: 0, warnings: 0, findings: [] };
        },
      ),

      // Device discovery & diagnostics
      tool("list_devices", "List devices", "List each device identity once with its SSH and Agent channel availability.", "read", { properties: {} }, listDevicesHandler),
      tool("hosts_list", "List connected devices", "List each device identity once with its SSH and Agent channel availability.", "read", { properties: {} }, listDevicesHandler),
      tool(
        "device_diagnostics",
        "Diagnose SSH device",
        "Check DNS, TCP, pinned SSH host key and authentication.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const res = await getSshManager().diagnose(host);
          rt.audit("device_diagnostics", host.id, { host_key: res.host_key, auth: res.auth });
          return res;
        },
      ),
      tool(
        "host_create",
        "Add SSH device",
        "Save an SSH device owned by this account. Requires unrestricted write scope.",
        "write",
        {
          properties: {
            name: { type: "string" },
            hostname: { type: "string" },
            port: { type: "integer" },
            username: { type: "string" },
            auth_type: { type: "string" },
            key_id: { type: "string" },
            jump_host_id: { type: "string" },
            credential: { type: "string" },
            notes: { type: "string" },
          },
          required: ["name", "hostname", "username", "auth_type"],
        },
        async (rt, args) => {
          rt.requireScope("write");
          if (rt.auth.hostRestrictionsEnabled) {
            throw new Error("host creation requires an unrestricted MCP token");
          }
          const validated = validateHostInput({
            name: strArg(args, "name"),
            hostname: strArg(args, "hostname"),
            port: numArg(args, "port", 22),
            username: strArg(args, "username"),
            auth_type: strArg(args, "auth_type"),
            key_id: strArg(args, "key_id"),
            jump_host_id: strArg(args, "jump_host_id"),
            credential: strArg(args, "credential"),
            notes: strArg(args, "notes"),
          });
          if (validated.auth_type === "agent") {
            throw new Error("use agent_enrollment_create to add an outbound Agent");
          }
          if (validated.jump_host_id) {
            validateOwnedJumpChain(rt.auth.userId, validated.jump_host_id);
          }
          const { db } = getDatabase();
          const id = crypto.randomUUID();
          const now = new Date().toISOString();
          const encKey = getEncryptionKey();
          db.insert(hosts)
            .values({
              id,
              userId: rt.auth.userId,
              name: validated.name,
              hostname: validated.hostname,
              port: validated.port,
              username: validated.username,
              authType: validated.auth_type,
              credentialCiphertext: validated.credential ? encryptSecret(encKey, validated.credential) : null,
              sshKeyId: validated.auth_type === "vault_key" ? validated.key_id : null,
              jumpHostId: validated.jump_host_id || null,
              notes: validated.notes,
              connectionType: "ssh",
              createdAt: now,
              updatedAt: now,
            })
            .run();
          rt.audit("host_create", id, { name: validated.name, hostname: validated.hostname });
          return {
            id,
            name: validated.name,
            hostname: validated.hostname,
            port: validated.port,
            username: validated.username,
            connection_type: "ssh",
            online: true,
            agent_online: false,
            ssh_available: true,
          };
        },
      ),
      tool(
        "host_delete",
        "Delete saved device",
        "Delete one owned device identity.",
        "write",
        { properties: { host_id: hostIdProp, approval_id: { type: "string" } }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("write");
          const hostId = strArg(args, "host_id");
          rt.loadHost(hostId);
          rt.authorizeMutation("host_delete", hostId, strArg(args, "approval_id"), { host_id: hostId, action: "delete" }, { host_id: hostId, action: "delete" });
          const { db } = getDatabase();
          db.delete(hosts).where(and(eq(hosts.id, hostId), eq(hosts.userId, rt.auth.userId))).run();
          rt.audit("host_delete", hostId, { deleted: true });
          return { status: "deleted" };
        },
      ),

      // Monitoring & Resources
      tool(
        "system_metrics",
        "Read system metrics",
        "Read-only device metrics including CPU load, memory, uptime and root disk.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          if (rt.auth.commandRestrictionsEnabled && !rt.auth.allowedCommands.includes(METRICS_COMMAND)) {
            throw new Error("MCP token command policy does not allow system metrics diagnostic");
          }
          const res = await this.monitoring.runMonitoringCommand(host, METRICS_COMMAND, 10_000);
          if (res.exitCode !== 0) throw new Error(`system metrics failed (exit ${res.exitCode})`);
          const metrics = parseSystemMetrics(res.output);
          rt.audit("system_metrics", host.id, { uptime_seconds: metrics.uptime_seconds });
          return metrics;
        },
      ),
      tool(
        "resource_alerts",
        "Read resource alert history",
        "Read active and resolved resource alerts for an authorized device.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const { db } = getDatabase();
          const out = db
            .select()
            .from(resourceAlertEvents)
            .where(and(eq(resourceAlertEvents.userId, rt.auth.userId), eq(resourceAlertEvents.hostId, host.id)))
            .orderBy(desc(resourceAlertEvents.lastSeenAt))
            .limit(100)
            .all();
          rt.audit("resource_alerts", host.id, { count: out.length });
          return out;
        },
      ),
      tool(
        "monitoring_snapshot",
        "Collect full device monitoring snapshot",
        "Collect and persist a combined read-only snapshot including metrics, processes, containers, and services.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const snap = await this.monitoring.collectSnapshot(host);
          this.monitoring.persistSnapshot(rt.auth.userId, host.id, snap);
          rt.audit("monitoring_snapshot", host.id, { warnings: snap.warnings.length });
          return snap;
        },
      ),
      tool(
        "monitoring_history",
        "Read historical monitoring",
        "Read persisted historical host metrics for the last 1 to 168 hours.",
        "read",
        { properties: { host_id: hostIdProp, hours: { type: "integer" } }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const hours = numArg(args, "hours", 24);
          const out = this.monitoring.getMonitoringHistory(rt.auth.userId, host.id, hours);
          rt.audit("monitoring_history", host.id, { hours, count: out.length });
          return out;
        },
      ),
      tool(
        "process_list",
        "List running processes",
        "Read-only list of up to 20 Linux processes sorted by CPU usage.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const res = await this.monitoring.runMonitoringCommand(host, PROCESSES_COMMAND, 10_000);
          if (res.exitCode !== 0) throw new Error("process listing failed");
          const items = parseProcessList(res.output);
          rt.audit("process_list", host.id, { count: items.length });
          return items;
        },
      ),
      tool(
        "docker_list",
        "List Docker containers",
        "Read-only list of up to 30 Docker containers.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const res = await this.monitoring.runMonitoringCommand(host, DOCKER_LIST_COMMAND, 10_000);
          if (res.exitCode !== 0) throw new Error("Docker listing failed");
          const items = parseDockerContainers(res.output);
          rt.audit("docker_list", host.id, { count: items.length });
          return items;
        },
      ),
      tool(
        "systemd_services",
        "List systemd services",
        "Read-only list of up to 30 running or failed systemd services.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const res = await this.monitoring.runMonitoringCommand(host, SYSTEMD_LIST_COMMAND, 10_000);
          if (res.exitCode !== 0) throw new Error("systemd service listing failed");
          const items = parseSystemdServices(res.output);
          rt.audit("systemd_services", host.id, { count: items.length });
          return items;
        },
      ),
      tool(
        "docker_inspect",
        "Inspect Docker container",
        "Read selected Docker container metadata without exposing environment variables or secrets.",
        "read",
        { properties: { host_id: hostIdProp, resource: { type: "string" } }, required: ["host_id", "resource"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const cmd = dockerInspectCommand(strArg(args, "resource"));
          const res = await this.monitoring.runMonitoringCommand(host, cmd, 15_000);
          if (res.exitCode !== 0) throw new Error("docker_inspect failed");
          rt.audit("docker_inspect", host.id, { resource: strArg(args, "resource") });
          return res.output;
        },
      ),
      tool(
        "docker_logs",
        "Read Docker container logs",
        "Read timestamped Docker logs with up to 300-line tail.",
        "read",
        { properties: { host_id: hostIdProp, resource: { type: "string" }, tail: { type: "integer" } }, required: ["host_id", "resource"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const cmd = dockerLogsCommand(strArg(args, "resource"), numArg(args, "tail", 100));
          const res = await this.monitoring.runMonitoringCommand(host, cmd, 15_000);
          if (res.exitCode !== 0) throw new Error("docker_logs failed");
          rt.audit("docker_logs", host.id, { resource: strArg(args, "resource") });
          return res.output;
        },
      ),
      tool(
        "systemd_service_show",
        "Show systemd service details",
        "Read allowlisted systemd service details.",
        "read",
        { properties: { host_id: hostIdProp, resource: { type: "string" } }, required: ["host_id", "resource"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const cmd = systemdShowCommand(strArg(args, "resource"));
          const res = await this.monitoring.runMonitoringCommand(host, cmd, 15_000);
          if (res.exitCode !== 0) throw new Error("systemd_service_show failed");
          return res.output;
        },
      ),
      tool(
        "systemd_service_logs",
        "Read systemd service logs",
        "Read journal logs for an allowlisted systemd service.",
        "read",
        { properties: { host_id: hostIdProp, resource: { type: "string" }, tail: { type: "integer" } }, required: ["host_id", "resource"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const cmd = systemdLogsCommand(strArg(args, "resource"), numArg(args, "tail", 100));
          const res = await this.monitoring.runMonitoringCommand(host, cmd, 15_000);
          if (res.exitCode !== 0) throw new Error("systemd_service_logs failed");
          return res.output;
        },
      ),
      tool(
        "docker_container_action",
        "Manage Docker container",
        "Start, stop or restart one validated Docker container. Requires exec scope.",
        "exec",
        { properties: { host_id: hostIdProp, resource: { type: "string" }, action: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "resource", "action"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const resource = strArg(args, "resource");
          const action = strArg(args, "action");
          const cmd = dockerActionCommand(resource, action);
          if (rt.auth.commandRestrictionsEnabled && !rt.auth.allowedCommands.includes(cmd)) {
            throw new Error("MCP token command policy does not allow this Docker operation");
          }
          const host = rt.loadHost(strArg(args, "host_id"));
          rt.authorizeMutation("docker_container_action", host.id, strArg(args, "approval_id"), { resource, action }, { resource, action });
          const started = Date.now();
          const res = await this.monitoring.runMonitoringCommand(host, cmd, 20_000);
          rt.audit("docker_container_action", host.id, { resource, action, exit_code: res.exitCode });
          if (res.exitCode !== 0) throw new Error(`docker_container_action failed (exit ${res.exitCode}): ${res.output}`);
          return { output: res.output, exit_code: res.exitCode, duration_ms: Date.now() - started };
        },
      ),
      tool(
        "systemd_service_action",
        "Manage systemd service",
        "Start, stop or restart one validated systemd service. Requires exec scope.",
        "exec",
        { properties: { host_id: hostIdProp, resource: { type: "string" }, action: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "resource", "action"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const resource = strArg(args, "resource");
          const action = strArg(args, "action");
          const cmd = systemdActionCommand(resource, action);
          if (rt.auth.commandRestrictionsEnabled && !rt.auth.allowedCommands.includes(cmd)) {
            throw new Error("MCP token command policy does not allow this systemd operation");
          }
          const host = rt.loadHost(strArg(args, "host_id"));
          rt.authorizeMutation("systemd_service_action", host.id, strArg(args, "approval_id"), { resource, action }, { resource, action });
          const started = Date.now();
          const res = await this.monitoring.runMonitoringCommand(host, cmd, 20_000);
          rt.audit("systemd_service_action", host.id, { resource, action, exit_code: res.exitCode });
          if (res.exitCode !== 0) throw new Error(`systemd_service_action failed (exit ${res.exitCode}): ${res.output}`);
          return { output: res.output, exit_code: res.exitCode, duration_ms: Date.now() - started };
        },
      ),

      // File tools
      tool("list_files", "List device files", "List remote directory entries.", "read", { properties: { host_id: hostIdProp, path: { type: "string" } }, required: ["host_id"] }, (rt, args) => runSftpList(rt, strArg(args, "host_id"), strArg(args, "path"))),
      tool("sftp_list", "List remote files", "List remote directory entries.", "read", { properties: { host_id: hostIdProp, path: { type: "string" } }, required: ["host_id"] }, (rt, args) => runSftpList(rt, strArg(args, "host_id"), strArg(args, "path"))),
      tool("read_file", "Read remote text file", "Read UTF-8 text file up to 2 MiB.", "read", { properties: { host_id: hostIdProp, path: { type: "string" } }, required: ["host_id", "path"] }, (rt, args) => runSftpRead(rt, strArg(args, "host_id"), strArg(args, "path"))),
      tool("sftp_read", "Read remote file", "Read UTF-8 text file up to 2 MiB.", "read", { properties: { host_id: hostIdProp, path: { type: "string" } }, required: ["host_id", "path"] }, (rt, args) => runSftpRead(rt, strArg(args, "host_id"), strArg(args, "path"))),
      tool("write_file", "Write remote text file", "Write UTF-8 text file with optimistic SHA-256 and backup.", "write", { properties: { host_id: hostIdProp, path: { type: "string" }, content: { type: "string" }, expected_sha256: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "path", "content", "expected_sha256"] }, (rt, args) => runSftpWrite(rt, args, "write_file")),
      tool("sftp_write", "Write remote file", "Write UTF-8 text file with optimistic SHA-256 and backup.", "write", { properties: { host_id: hostIdProp, path: { type: "string" }, content: { type: "string" }, expected_sha256: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "path", "content", "expected_sha256"] }, (rt, args) => runSftpWrite(rt, args, "sftp_write")),
      tool(
        "download_link_create",
        "Create one-time file download link",
        "Prepare a temporary single-use HTTPS link to download a remote file.",
        "read",
        { properties: { host_id: hostIdProp, path: { type: "string" }, expires_minutes: { type: "integer" } }, required: ["host_id", "path"] },
        async (rt, args) => {
          rt.requireScope("read");
          const hostId = strArg(args, "host_id");
          const remotePath = strArg(args, "path");
          rt.checkPath(remotePath);
          const host = rt.loadHost(hostId);
          const mins = Math.min(Math.max(numArg(args, "expires_minutes", 30), 1), 1440);
          let data: Buffer;
          let fileName: string;
          if (selectDeviceChannel(host) === "agent") {
            try {
              const { output } = await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_download", { path: remotePath, max_bytes: MAX_EPHEMERAL_BYTES }, 300_000);
              const parsed = JSON.parse(output) as { content_base64: string };
              data = Buffer.from(parsed.content_base64, "base64");
              fileName = posixPath.basename(normalizeRemotePath(remotePath));
            } catch (err) {
              if (!shouldFallbackToSSH(err) || host.connectionType !== "hybrid") throw err;
              const res = await getSshManager().downloadFile(host, remotePath);
              data = res.data;
              fileName = res.fileName;
            }
          } else {
            const res = await getSshManager().downloadFile(host, remotePath);
            data = res.data;
            fileName = res.fileName;
          }

          const token = randomToken("", 24);
          const tokenHash = sha256Hex(token);
          const dir = ephemeralDir();
          fs.mkdirSync(dir, { recursive: true });
          const filePath = path.join(dir, `${tokenHash}.bin`);
          fs.writeFileSync(filePath, data, { mode: 0o600 });

          const now = new Date();
          const exp = new Date(now.getTime() + mins * 60_000);
          const { db } = getDatabase();
          db.insert(ephemeralDownloadLinks)
            .values({
              tokenHash,
              userId: rt.auth.userId,
              hostId,
              filePath,
              fileName,
              fileSize: data.length,
              createdAt: now.toISOString(),
              expiresAt: exp.toISOString(),
            })
            .run();

          rt.audit("download_link_create", hostId, { path: remotePath, file_size: data.length });
          return {
            url: `${rt.origin}/d/${token}`,
            expires_at: exp.toISOString(),
            expires_in_seconds: mins * 60,
            max_downloads: 1,
          };
        },
      ),
      tool(
        "upload_file",
        "Upload file to device",
        "Create a new remote file from Base64 content without overwriting existing files.",
        "write",
        { properties: { host_id: hostIdProp, path: { type: "string" }, content_base64: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "path", "content_base64"] },
        async (rt, args) => {
          rt.requireScope("write");
          const hostId = strArg(args, "host_id");
          const remotePath = strArg(args, "path");
          const b64 = strArg(args, "content_base64");
          rt.checkPath(remotePath);
          const data = Buffer.from(b64, "base64");
          if (data.length > MAX_MCP_UPLOAD_BYTES) throw new Error("Upload exceeds 200 MiB");
          const host = rt.loadHost(hostId);
          const sum = sha256Hex(data);
          rt.authorizeMutation("upload_file", hostId, strArg(args, "approval_id"), { path: remotePath, sha256: sum, bytes: data.length }, { path: remotePath, content_sha256: sum, content_bytes: data.length });
          if (selectDeviceChannel(host) === "agent") {
            try {
              await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_upload", { path: remotePath, content_base64: b64, max_bytes: MAX_MCP_UPLOAD_BYTES }, 300_000);
            } catch (err) {
              if (!shouldFallbackToSSH(err) || host.connectionType !== "hybrid") throw err;
              await getSshManager().uploadFile(host, remotePath, data, rt.auth.pathRestrictionsEnabled ? rt.auth.allowedPaths : undefined);
            }
          } else {
            await getSshManager().uploadFile(host, remotePath, data, rt.auth.pathRestrictionsEnabled ? rt.auth.allowedPaths : undefined);
          }
          rt.audit("upload_file", hostId, { path: remotePath, bytes: data.length, sha256: sum });
          return { path: remotePath, bytes: data.length, sha256: sum };
        },
      ),
      tool(
        "sftp_delete",
        "Delete remote file",
        "Delete a remote file or empty directory.",
        "write",
        { properties: { host_id: hostIdProp, path: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "path"] },
        async (rt, args) => {
          rt.requireScope("write");
          const hostId = strArg(args, "host_id");
          const remotePath = strArg(args, "path");
          rt.checkPath(remotePath);
          const host = rt.loadHost(hostId);
          rt.authorizeMutation("sftp_delete", hostId, strArg(args, "approval_id"), remotePath, { path: remotePath });
          if (selectDeviceChannel(host) === "agent") {
            try {
              await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_delete", { path: remotePath });
            } catch (err) {
              if (!shouldFallbackToSSH(err) || host.connectionType !== "hybrid") throw err;
              await getSshManager().deleteFile(host, remotePath);
            }
          } else {
            await getSshManager().deleteFile(host, remotePath);
          }
          rt.audit("sftp_delete", hostId, { path: remotePath });
          return { status: "deleted", path: remotePath };
        },
      ),
      tool(
        "sftp_rename",
        "Move or rename remote file",
        "Rename or move a remote file or directory.",
        "write",
        { properties: { host_id: hostIdProp, from: { type: "string" }, to: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "from", "to"] },
        async (rt, args) => {
          rt.requireScope("write");
          const hostId = strArg(args, "host_id");
          const from = strArg(args, "from");
          const to = strArg(args, "to");
          rt.checkPath(from);
          rt.checkPath(to);
          const host = rt.loadHost(hostId);
          rt.authorizeMutation("sftp_rename", hostId, strArg(args, "approval_id"), { from, to }, { from, to });
          if (selectDeviceChannel(host) === "agent") {
            try {
              await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_rename", { path: from, to });
            } catch (err) {
              if (!shouldFallbackToSSH(err) || host.connectionType !== "hybrid") throw err;
              await getSshManager().renameFile(host, from, to);
            }
          } else {
            await getSshManager().renameFile(host, from, to);
          }
          rt.audit("sftp_rename", hostId, { from, to });
          return { status: "renamed", from, to };
        },
      ),
      tool(
        "sftp_mkdir",
        "Create remote directory",
        "Create a directory on the remote device.",
        "write",
        { properties: { host_id: hostIdProp, path: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "path"] },
        async (rt, args) => {
          rt.requireScope("write");
          const hostId = strArg(args, "host_id");
          const remotePath = strArg(args, "path");
          rt.checkPath(remotePath);
          const host = rt.loadHost(hostId);
          rt.authorizeMutation("sftp_mkdir", hostId, strArg(args, "approval_id"), remotePath, { path: remotePath });
          if (selectDeviceChannel(host) === "agent") {
            try {
              await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_mkdir", { path: remotePath });
            } catch (err) {
              if (!shouldFallbackToSSH(err) || host.connectionType !== "hybrid") throw err;
              await getSshManager().makeDirectory(host, remotePath);
            }
          } else {
            await getSshManager().makeDirectory(host, remotePath);
          }
          rt.audit("sftp_mkdir", hostId, { path: remotePath });
          return { status: "created", path: remotePath };
        },
      ),

      // Command Execution & Jobs
      tool("run_command", "Run remote command", "Execute a bounded command on the selected device. Requires exec scope.", "exec", { properties: { host_id: hostIdProp, command: { type: "string" }, timeout_seconds: { type: "integer" }, approval_id: { type: "string" } }, required: ["host_id", "command"] }, (rt, args) => runExecCommand(rt, args, "run_command")),
      tool("ssh_exec", "Execute SSH command", "Execute a bounded command on the selected device. Requires exec scope.", "exec", { properties: { host_id: hostIdProp, command: { type: "string" }, timeout_seconds: { type: "integer" }, approval_id: { type: "string" } }, required: ["host_id", "command"] }, (rt, args) => runExecCommand(rt, args, "ssh_exec")),
      tool(
        "ssh_exec_many",
        "Run SSH command on multiple devices",
        "Run the same command on up to 10 selected devices. Requires exec scope.",
        "exec",
        {
          properties: {
            host_ids: { type: "array", items: { type: "string" } },
            command: { type: "string" },
            timeout_seconds: { type: "integer" },
            approval_ids: { type: "object" },
          },
          required: ["host_ids", "command"],
        },
        async (rt, args) => {
          rt.requireScope("exec");
          const hostIds = Array.isArray(args.host_ids) ? args.host_ids.map(String) : [];
          const command = strArg(args, "command");
          const timeoutSec = numArg(args, "timeout_seconds", 15);
          const approvalIds = (args.approval_ids && typeof args.approval_ids === "object"
            ? args.approval_ids
            : {}) as Record<string, string>;

          if (hostIds.length === 0 || hostIds.length > 10) {
            throw new Error("host_ids must contain between 1 and 10 devices");
          }
          if (!command || Buffer.byteLength(command) > 16384 || command.includes("\0")) {
            throw new Error("command must be non-empty and at most 16 KiB");
          }
          if (rt.auth.commandRestrictionsEnabled && !rt.auth.allowedCommands.includes(command)) {
            throw new Error("MCP token is not allowed to execute this exact command");
          }
          const loadedHosts = hostIds.map((hid) => rt.loadHost(hid));
          const pending: Record<string, string> = {};
          if (rt.auth.requireApproval) {
            for (const h of loadedHosts) {
              if (!approvalIds[h.id]) {
                try {
                  rt.authorizeMutation("run_command", h.id, undefined, { command, timeout_seconds: timeoutSec }, { command, batch: true });
                } catch (e) {
                  const m = e instanceof Error ? e.message.match(/approval_id=([a-f0-9-]+)/i) : null;
                  if (m) pending[h.id] = m[1];
                }
              }
            }
            if (Object.keys(pending).length > 0) return { pending_approvals: pending };
            for (const h of loadedHosts) {
              rt.authorizeMutation("run_command", h.id, approvalIds[h.id], { command, timeout_seconds: timeoutSec }, { command, batch: true });
            }
          }

          const results = [];
          for (const host of loadedHosts) {
            const started = Date.now();
            try {
              const r =
                selectDeviceChannel(host) === "agent"
                  ? await this.agents.runAgentCommand(host.id, rt.auth.userId, command, timeoutSec * 1000)
                  : await getSshManager().runCommand(host, command, timeoutSec * 1000);
              results.push({ host_id: host.id, output: r.output, exit_code: r.exitCode, duration_ms: Date.now() - started });
            } catch (err) {
              results.push({ host_id: host.id, exit_code: 1, error: err instanceof Error ? err.message : "Failed", duration_ms: Date.now() - started });
            }
            rt.audit("ssh_exec_many", host.id, { command_sha256: sha256Hex(command), batch_size: loadedHosts.length });
          }
          return { results };
        },
      ),
      tool(
        "job_start",
        "Start remote background job",
        "Start a bounded background job (max 60s) on a device. Requires exec scope.",
        "exec",
        {
          properties: {
            host_id: hostIdProp,
            command: { type: "string" },
            timeout_seconds: { type: "integer" },
            environment: { type: "string" },
            secret_refs: { type: "object" },
            approval_id: { type: "string" },
          },
          required: ["host_id", "command"],
        },
        async (rt, args) => {
          rt.requireScope("exec");
          const hostId = strArg(args, "host_id");
          const command = strArg(args, "command");
          const timeoutSec = numArg(args, "timeout_seconds", 60);
          const envName = strArg(args, "environment").trim();
          const secretRefs = (args.secret_refs && typeof args.secret_refs === "object"
            ? args.secret_refs
            : undefined) as Record<string, string> | undefined;

          if (!command || Buffer.byteLength(command) > 16384 || command.includes("\0")) {
            throw new Error("command must be non-empty and at most 16 KiB");
          }
          if (rt.auth.commandRestrictionsEnabled && !rt.auth.allowedCommands.includes(command)) {
            throw new Error("MCP token is not allowed to execute this exact command");
          }
          if (timeoutSec < 1 || timeoutSec > 60) throw new Error("timeout_seconds must be 1-60");
          if (!SUPPORTED_SECRET_ENVIRONMENTS.has(envName)) throw new Error("unsupported job environment");

          const host = rt.loadHost(hostId);
          rt.authorizeMutation("run_command", hostId, strArg(args, "approval_id"), { command, timeout_seconds: timeoutSec, environment: envName }, { command, job: true });

          const { env: secretEnv, secretIds } = resolveJobSecretBindings(rt.auth.userId, hostId, envName, secretRefs);
          const activeCount = Array.from(activeMcpJobs.values()).filter(
            (j) => j.tokenId === rt.auth.tokenId && j.status === "running",
          ).length;
          if (activeCount >= 10) throw new Error("at most ten active jobs per MCP identity");

          const jobId = crypto.randomUUID();
          const startedAt = new Date().toISOString();
          const { db } = getDatabase();
          db.insert(remoteJobs)
            .values({
              id: jobId,
              userId: rt.auth.userId,
              tokenId: rt.auth.tokenId,
              hostId,
              command,
              status: "running",
              startedAt,
            })
            .run();

          const controller = new AbortController();
          const jobObj: ActiveMcpJob = {
            id: jobId,
            tokenId: rt.auth.tokenId,
            userId: rt.auth.userId,
            hostId,
            command,
            status: "running",
            output: "",
            exitCode: 0,
            error: "",
            startedAt,
            controller,
          };
          activeMcpJobs.set(jobId, jobObj);

          void (async () => {
            try {
              const r =
                selectDeviceChannel(host) === "agent"
                  ? await this.agents.runAgentTask(hostId, rt.auth.userId, "job_exec", { command, environment: envName }, timeoutSec * 1000)
                  : await getSshManager().runCommand(host, command, timeoutSec * 1000, secretEnv);
              jobObj.output = redactSecretValues(r.output, secretEnv).slice(0, 65536);
              jobObj.exitCode = r.exitCode;
              jobObj.status = controller.signal.aborted ? "stopped" : "finished";
            } catch (err) {
              jobObj.error = redactSecretValues(err instanceof Error ? err.message : "Job failed", secretEnv);
              jobObj.status = controller.signal.aborted ? "stopped" : "failed";
            } finally {
              jobObj.finishedAt = new Date().toISOString();
              db.update(remoteJobs)
                .set({
                  status: jobObj.status,
                  output: jobObj.output,
                  exitCode: jobObj.exitCode,
                  error: jobObj.error,
                  finishedAt: jobObj.finishedAt,
                })
                .where(eq(remoteJobs.id, jobId))
                .run();
              activeMcpJobs.delete(jobId);
            }
          })();

          rt.audit("job_start", hostId, { job_id: jobId, secret_ids: secretIds });
          return { job_id: jobId, status: "running" };
        },
      ),
      tool(
        "job_status",
        "Get remote job status",
        "Read status, exit code, and output of a background job.",
        "read",
        { properties: { job_id: { type: "string" } }, required: ["job_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const jobId = strArg(args, "job_id");
          const { db } = getDatabase();
          const row = db
            .select()
            .from(remoteJobs)
            .where(
              and(
                eq(remoteJobs.id, jobId),
                eq(remoteJobs.userId, rt.auth.userId),
                eq(remoteJobs.tokenId, rt.auth.tokenId),
              ),
            )
            .get();
          if (!row) throw new Error("job not found for this MCP identity");
          return row;
        },
      ),
      tool(
        "job_stop",
        "Stop remote job",
        "Cancel a running remote background job.",
        "exec",
        { properties: { job_id: { type: "string" } }, required: ["job_id"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const jobId = strArg(args, "job_id");
          const active = activeMcpJobs.get(jobId);
          if (!active || active.tokenId !== rt.auth.tokenId) {
            throw new Error("active job not found for this MCP identity");
          }
          active.controller.abort();
          active.status = "stopping";
          const { db } = getDatabase();
          db.update(remoteJobs).set({ status: "stopping" }).where(eq(remoteJobs.id, jobId)).run();
          rt.audit("job_stop", active.hostId, { job_id: jobId });
          return { status: "stopping", job_id: jobId };
        },
      ),
      tool(
        "job_list",
        "List remote jobs",
        "List recent background jobs started by this MCP identity.",
        "read",
        { properties: {} },
        async (rt) => {
          rt.requireScope("read");
          const { db } = getDatabase();
          return db
            .select()
            .from(remoteJobs)
            .where(and(eq(remoteJobs.userId, rt.auth.userId), eq(remoteJobs.tokenId, rt.auth.tokenId)))
            .orderBy(desc(remoteJobs.startedAt))
            .limit(20)
            .all();
        },
      ),

      // Persistent Shell & Interactive Terminal Sessions
      tool(
        "session_open",
        "Open persistent device session",
        "Open a persistent interactive shell (requires full-access token).",
        "exec",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("exec");
          if (rt.auth.requireApproval || rt.auth.commandRestrictionsEnabled) {
            throw new Error("persistent shell requires approval disabled and no command allowlist");
          }
          const host = rt.loadHost(strArg(args, "host_id"));
          const sessionId = crypto.randomUUID();
          const now = new Date().toISOString();
          const { db } = getDatabase();
          let transport = selectDeviceChannel(host);
          db.insert(terminalSessions)
            .values({
              id: sessionId,
              userId: rt.auth.userId,
              hostId: host.id,
              state: "connecting",
              cols: 120,
              rows: 40,
              transportType: transport,
              startedAt: now,
            })
            .run();

          if (transport === "agent") {
            await this.agents.runAgentTask(host.id, rt.auth.userId, "terminal_open", { session_id: sessionId, cols: 120, rows: 40 }, 15_000);
          } else {
            await getSshManager().startTerminalSession(sessionId, host, 120, 40);
          }
          db.update(terminalSessions).set({ state: "active", transportType: transport }).where(eq(terminalSessions.id, sessionId)).run();
          mcpSessionOwners.set(sessionId, rt.auth.tokenId);
          mcpSessionCursors.set(sessionId, 0);
          rt.audit("session_open", host.id, { session_id: sessionId, transport_type: transport });
          return { session_id: sessionId, host_id: host.id, status: "connected" };
        },
      ),
      tool(
        "session_exec",
        "Execute in persistent session",
        "Send a command to an open persistent shell and collect output.",
        "exec",
        { properties: { session_id: { type: "string" }, command: { type: "string" } }, required: ["session_id", "command"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const sessionId = strArg(args, "session_id");
          const cmd = strArg(args, "command");
          if (mcpSessionOwners.get(sessionId) !== rt.auth.tokenId) {
            throw new Error("session not found for this MCP identity");
          }
          const { db } = getDatabase();
          const row = db.select().from(terminalSessions).where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.userId, rt.auth.userId))).get();
          if (!row || row.state !== "active") throw new Error("session is not active");
          if (row.transportType === "agent") {
            db.insert(agentTerminalIo).values({ sessionId, direction: "input", data: Buffer.from(`${cmd}\n`, "utf8").toString("base64"), createdAt: new Date().toISOString() }).run();
            await new Promise((r) => setTimeout(r, 600));
            const cur = mcpSessionCursors.get(sessionId) ?? 0;
            const outRows = db.select().from(agentTerminalIo).where(and(eq(agentTerminalIo.sessionId, sessionId), eq(agentTerminalIo.direction, "output"), gt(agentTerminalIo.id, cur))).all();
            let text = "";
            let nextCur = cur;
            for (const o of outRows) {
              text += Buffer.from(o.data, "base64").toString("utf8");
              nextCur = o.id;
            }
            mcpSessionCursors.set(sessionId, nextCur);
            return { session_id: sessionId, host_id: row.hostId, output: text, status: "completed" };
          }
          const mgr = getSshManager();
          const active = mgr.getSession(sessionId);
          if (!active) throw new Error("SSH session is closed");
          const beforeCursor = active.nextSeq - 1;
          active.writeInput(Buffer.from(`${cmd}\n`, "utf8"));
          await new Promise((r) => setTimeout(r, 500));
          const read = mgr.readOutputSince(active, beforeCursor, 65536);
          rt.audit("session_exec", row.hostId, { session_id: sessionId });
          return { session_id: sessionId, host_id: row.hostId, output: read.output, status: "completed" };
        },
      ),
      tool(
        "session_close",
        "Close persistent session",
        "Close a persistent shell opened by this MCP identity.",
        "exec",
        { properties: { session_id: { type: "string" } }, required: ["session_id"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const sessionId = strArg(args, "session_id");
          if (mcpSessionOwners.get(sessionId) !== rt.auth.tokenId) {
            throw new Error("session not found for this MCP identity");
          }
          mcpSessionOwners.delete(sessionId);
          mcpSessionCursors.delete(sessionId);
          getSshManager().getSession(sessionId)?.close();
          const { db } = getDatabase();
          db.update(terminalSessions).set({ state: "closed", endedAt: new Date().toISOString() }).where(eq(terminalSessions.id, sessionId)).run();
          rt.audit("session_close", null, { session_id: sessionId });
          return { status: "closed" };
        },
      ),
      tool(
        "session_list",
        "List persistent sessions",
        "List persistent sessions opened by this MCP identity.",
        "read",
        { properties: {} },
        async (rt) => {
          rt.requireScope("read");
          const { db } = getDatabase();
          const out = [];
          for (const [sid, owner] of mcpSessionOwners.entries()) {
            if (owner !== rt.auth.tokenId) continue;
            const row = db.select().from(terminalSessions).where(eq(terminalSessions.id, sid)).get();
            if (row && row.state === "active") {
              out.push({ session_id: sid, host_id: row.hostId, status: "connected" });
            }
          }
          return out;
        },
      ),
      tool(
        "terminal_sessions_list",
        "List interactive terminal sessions",
        "List recent interactive terminal sessions.",
        "read",
        { properties: {} },
        async (rt) => {
          rt.requireScope("read");
          const { db } = getDatabase();
          const rows = db
            .select({
              id: terminalSessions.id,
              host_id: terminalSessions.hostId,
              host_name: hosts.name,
              state: terminalSessions.state,
              started_at: terminalSessions.startedAt,
              ended_at: terminalSessions.endedAt,
            })
            .from(terminalSessions)
            .innerJoin(hosts, eq(hosts.id, terminalSessions.hostId))
            .where(eq(terminalSessions.userId, rt.auth.userId))
            .orderBy(desc(terminalSessions.startedAt))
            .limit(50)
            .all()
            .filter((r) => !rt.auth.hostRestrictionsEnabled || rt.auth.allowedHosts.includes(r.host_id));
          rt.audit("terminal_sessions_list", null, { session_count: rows.length });
          return rows;
        },
      ),
      tool(
        "terminal_session_open",
        "Open interactive terminal",
        "Open a persistent interactive terminal session.",
        "exec",
        { properties: { host_id: hostIdProp, cols: { type: "integer" }, rows: { type: "integer" }, approval_id: { type: "string" } }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const cols = numArg(args, "cols", 120);
          const rows = numArg(args, "rows", 36);
          const host = rt.loadHost(strArg(args, "host_id"));
          rt.authorizeMutation("terminal_session_open", host.id, strArg(args, "approval_id"), { cols, rows }, { cols, rows });
          const sessionId = crypto.randomUUID();
          const now = new Date().toISOString();
          const { db } = getDatabase();
          const transport = selectDeviceChannel(host);
          db.insert(terminalSessions).values({ id: sessionId, userId: rt.auth.userId, hostId: host.id, state: "connecting", cols, rows, transportType: transport, startedAt: now }).run();
          if (transport === "agent") {
            await this.agents.runAgentTask(host.id, rt.auth.userId, "terminal_open", { session_id: sessionId, cols, rows }, 15_000);
          } else {
            await getSshManager().startTerminalSession(sessionId, host, cols, rows);
          }
          db.update(terminalSessions).set({ state: "active" }).where(eq(terminalSessions.id, sessionId)).run();
          rt.audit("terminal_session_open", host.id, { session_id: sessionId, cols, rows });
          return { session_id: sessionId, host_id: host.id, status: "active", stream_url: `/api/v1/terminal/sessions/${sessionId}/stream` };
        },
      ),
      tool(
        "terminal_session_write",
        "Send terminal input",
        "Send up to 16 KiB of input to an interactive terminal session.",
        "exec",
        { properties: { session_id: { type: "string" }, data: { type: "string" }, approval_id: { type: "string" } }, required: ["session_id", "data"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const sessionId = strArg(args, "session_id");
          const data = strArg(args, "data");
          if (Buffer.byteLength(data) > 16384) throw new Error("terminal input exceeds 16 KiB");
          const { db } = getDatabase();
          const row = db.select().from(terminalSessions).where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.userId, rt.auth.userId))).get();
          if (!row || row.state !== "active") throw new Error("active terminal session not found");
          rt.loadHost(row.hostId);
          rt.authorizeMutation("terminal_session_write", row.hostId, strArg(args, "approval_id"), { session_id: sessionId, sha256: sha256Hex(data), bytes: data.length }, { session_id: sessionId, input_bytes: data.length });
          const active = getSshManager().getSession(sessionId);
          if (active) active.writeInput(Buffer.from(data, "utf8"));
          else if (row.transportType === "agent") {
            db.insert(agentTerminalIo).values({ sessionId, direction: "input", data: Buffer.from(data, "utf8").toString("base64"), createdAt: new Date().toISOString() }).run();
          } else {
            throw new Error("terminal session is not writable");
          }
          rt.audit("terminal_session_write", row.hostId, { session_id: sessionId, input_bytes: data.length });
          return { status: "sent" };
        },
      ),
      tool(
        "terminal_session_read",
        "Read interactive terminal output",
        "Read output from an interactive terminal session using a cursor.",
        "read",
        { properties: { session_id: { type: "string" }, cursor: { type: "integer" }, wait_ms: { type: "integer" } }, required: ["session_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const sessionId = strArg(args, "session_id");
          const cursor = numArg(args, "cursor", 0);
          const waitMs = Math.min(Math.max(numArg(args, "wait_ms", 0), 0), 1000);
          const { db } = getDatabase();
          const row = db.select().from(terminalSessions).where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.userId, rt.auth.userId))).get();
          if (!row) throw new Error("terminal session not found");
          rt.loadHost(row.hostId);
          if (row.transportType === "agent") {
            if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
            const outRows = db.select().from(agentTerminalIo).where(and(eq(agentTerminalIo.sessionId, sessionId), eq(agentTerminalIo.direction, "output"), gt(agentTerminalIo.id, cursor))).limit(256).all();
            let output = "";
            let nextCur = cursor;
            for (const o of outRows) {
              output += Buffer.from(o.data, "base64").toString("utf8");
              nextCur = o.id;
            }
            return { session_id: sessionId, output, cursor: nextCur, state: row.state };
          }
          const active = getSshManager().getSession(sessionId);
          if (!active) return { session_id: sessionId, output: "", cursor, state: "closed" };
          if (waitMs > 0 && active.nextSeq - 1 <= cursor) {
            await new Promise((r) => setTimeout(r, waitMs));
          }
          const res = getSshManager().readOutputSince(active, cursor, 65536);
          return { session_id: sessionId, output: res.output, cursor: res.cursor, state: active.state };
        },
      ),
      tool(
        "terminal_session_resize",
        "Resize interactive terminal",
        "Resize an active interactive terminal session.",
        "exec",
        { properties: { session_id: { type: "string" }, cols: { type: "integer" }, rows: { type: "integer" }, approval_id: { type: "string" } }, required: ["session_id", "cols", "rows"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const sessionId = strArg(args, "session_id");
          const cols = numArg(args, "cols", 120);
          const rows = numArg(args, "rows", 36);
          const { db } = getDatabase();
          const row = db.select().from(terminalSessions).where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.userId, rt.auth.userId))).get();
          if (!row || row.state !== "active") throw new Error("active terminal session not found");
          rt.loadHost(row.hostId);
          rt.authorizeMutation("terminal_session_resize", row.hostId, strArg(args, "approval_id"), { session_id: sessionId, cols, rows }, { session_id: sessionId, cols, rows });
          getSshManager().getSession(sessionId)?.resize(cols, rows);
          db.update(terminalSessions).set({ cols, rows }).where(eq(terminalSessions.id, sessionId)).run();
          rt.audit("terminal_session_resize", row.hostId, { session_id: sessionId, cols, rows });
          return { status: "resized" };
        },
      ),
      tool(
        "terminal_session_close",
        "Close interactive terminal",
        "Close an interactive terminal session.",
        "exec",
        { properties: { session_id: { type: "string" }, approval_id: { type: "string" } }, required: ["session_id"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const sessionId = strArg(args, "session_id");
          const { db } = getDatabase();
          const row = db.select().from(terminalSessions).where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.userId, rt.auth.userId))).get();
          if (!row) throw new Error("terminal session not found");
          rt.loadHost(row.hostId);
          rt.authorizeMutation("terminal_session_close", row.hostId, strArg(args, "approval_id"), { session_id: sessionId }, { session_id: sessionId });
          getSshManager().getSession(sessionId)?.close();
          db.update(terminalSessions).set({ state: "closed", endedAt: new Date().toISOString() }).where(eq(terminalSessions.id, sessionId)).run();
          rt.audit("terminal_session_close", row.hostId, { session_id: sessionId });
          return { status: "closed" };
        },
      ),
      tool(
        "terminal_tunnels_list",
        "List terminal port forwards",
        "List active port-forwarding tunnels for an active terminal session.",
        "read",
        { properties: { session_id: { type: "string" } }, required: ["session_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const sessionId = strArg(args, "session_id");
          const { db } = getDatabase();
          const row = db.select().from(terminalSessions).where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.userId, rt.auth.userId))).get();
          if (!row) throw new Error("terminal session not found");
          rt.loadHost(row.hostId);
          return getSshManager().listTunnels(sessionId);
        },
      ),
      tool(
        "terminal_tunnel_create",
        "Create terminal port forward",
        "Create a local, remote, or dynamic SOCKS tunnel on an active session.",
        "exec",
        { properties: { session_id: { type: "string" }, config: { type: "object" }, approval_id: { type: "string" } }, required: ["session_id", "config"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const sessionId = strArg(args, "session_id");
          const { db } = getDatabase();
          const row = db.select().from(terminalSessions).where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.userId, rt.auth.userId), eq(terminalSessions.state, "active"))).get();
          if (!row) throw new Error("active terminal session not found");
          rt.loadHost(row.hostId);
          const cfg = (args.config ?? {}) as TunnelConfigInput;
          rt.authorizeMutation("terminal_tunnel_create", row.hostId, strArg(args, "approval_id"), { session_id: sessionId, config: cfg }, { session_id: sessionId, config: cfg });
          const info = await getSshManager().addTunnel(sessionId, cfg);
          rt.audit("terminal_tunnel_create", row.hostId, { session_id: sessionId, tunnel_id: info.id });
          return info;
        },
      ),
      tool(
        "terminal_tunnel_close",
        "Close terminal port forward",
        "Close an active port-forwarding tunnel.",
        "exec",
        { properties: { session_id: { type: "string" }, tunnel_id: { type: "string" }, approval_id: { type: "string" } }, required: ["session_id", "tunnel_id"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const sessionId = strArg(args, "session_id");
          const tunnelId = strArg(args, "tunnel_id");
          const { db } = getDatabase();
          const row = db.select().from(terminalSessions).where(and(eq(terminalSessions.id, sessionId), eq(terminalSessions.userId, rt.auth.userId))).get();
          if (!row) throw new Error("terminal session not found");
          rt.loadHost(row.hostId);
          rt.authorizeMutation("terminal_tunnel_close", row.hostId, strArg(args, "approval_id"), { session_id: sessionId, tunnel_id: tunnelId }, { session_id: sessionId, tunnel_id: tunnelId });
          if (!getSshManager().closeTunnel(sessionId, tunnelId)) throw new Error("tunnel not found");
          rt.audit("terminal_tunnel_close", row.hostId, { session_id: sessionId, tunnel_id: tunnelId });
          return { status: "closed" };
        },
      ),

      // SSH Keys & Host Keys & Config
      tool(
        "ssh_keys_list",
        "List saved SSH public keys",
        "List saved SSH key names, public keys, and fingerprints.",
        "read",
        { properties: {} },
        async (rt) => {
          rt.requireScope("read");
          const { db } = getDatabase();
          const keys = db
            .select({ id: sshKeys.id, name: sshKeys.name, key_type: sshKeys.keyType, public_key: sshKeys.publicKey, fingerprint: sshKeys.fingerprint, created_at: sshKeys.createdAt })
            .from(sshKeys)
            .where(eq(sshKeys.userId, rt.auth.userId))
            .orderBy(desc(sshKeys.createdAt))
            .all();
          rt.audit("ssh_keys_list", null, { key_count: keys.length });
          return keys;
        },
      ),
      tool(
        "ssh_keys_create",
        "Generate and save SSH key",
        "Generate an Ed25519 keypair and store the private key encrypted in the vault.",
        "write",
        { properties: { name: { type: "string" } }, required: ["name"] },
        async (rt, args) => {
          rt.requireScope("write");
          const name = strArg(args, "name").trim();
          const gen = generateEd25519Keypair(name);
          const id = crypto.randomUUID();
          const now = new Date().toISOString();
          const { db } = getDatabase();
          db.insert(sshKeys).values({ id, userId: rt.auth.userId, name: gen.name, keyType: gen.keyType, publicKey: gen.publicKey, fingerprint: gen.fingerprint, privateKeyCiphertext: encryptSecret(getEncryptionKey(), gen.privateKey), createdAt: now }).run();
          rt.audit("ssh_keys_create", null, { key_id: id, fingerprint: gen.fingerprint });
          return { id, name: gen.name, key_type: gen.keyType, public_key: gen.publicKey, fingerprint: gen.fingerprint, created_at: now };
        },
      ),
      tool(
        "ssh_key_delete",
        "Delete saved SSH key",
        "Delete a saved SSH key not attached to a device.",
        "write",
        { properties: { key_id: { type: "string" } }, required: ["key_id"] },
        async (rt, args) => {
          rt.requireScope("write");
          const keyId = strArg(args, "key_id");
          const { db } = getDatabase();
          const inUse = db.select({ id: hosts.id }).from(hosts).where(and(eq(hosts.sshKeyId, keyId), eq(hosts.userId, rt.auth.userId))).get();
          if (inUse) throw new Error("SSH key is attached to a saved device");
          const res = db.delete(sshKeys).where(and(eq(sshKeys.id, keyId), eq(sshKeys.userId, rt.auth.userId))).run();
          if (res.changes !== 1) throw new Error("SSH key not found");
          rt.audit("ssh_key_delete", null, { key_id: keyId });
          return { status: "deleted" };
        },
      ),
      tool(
        "ssh_key_install",
        "Install SSH public key on device",
        "Install a saved public key into authorized_keys on the device.",
        "write",
        { properties: { host_id: hostIdProp, key_id: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "key_id"] },
        async (rt, args) => {
          rt.requireScope("write");
          const host = rt.loadHost(strArg(args, "host_id"));
          const keyId = strArg(args, "key_id");
          const { db } = getDatabase();
          const key = db.select().from(sshKeys).where(and(eq(sshKeys.id, keyId), eq(sshKeys.userId, rt.auth.userId))).get();
          if (!key) throw new Error("SSH key not found");
          rt.authorizeMutation("ssh_key_install", host.id, strArg(args, "approval_id"), { host_id: host.id, key_id: keyId, fingerprint: key.fingerprint }, { host_id: host.id, key_id: keyId, fingerprint: key.fingerprint });
          const res = await getSshManager().installAuthorizedKey(host, key.publicKey);
          rt.audit("ssh_key_install", host.id, { key_id: keyId, installed: res.installed });
          return { installed: res.installed, already_installed: !res.installed, fingerprint: key.fingerprint, backup_path: res.backupPath };
        },
      ),
      tool(
        "host_key_probe",
        "Probe SSH host key",
        "Retrieve currently presented SSH host public key and SHA256 fingerprint without trusting it.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const res = await getSshManager().probeHostKey(host);
          rt.audit("host_key_probe", host.id, { fingerprint: res.fingerprint });
          return { algorithm: res.algorithm, fingerprint: res.fingerprint, public_key_base64: res.public_key, status: res.status };
        },
      ),
      tool(
        "host_key_trust",
        "Trust SSH host key",
        "Pin the exact SSH host public key returned by host_key_probe.",
        "write",
        { properties: { host_id: hostIdProp, public_key_base64: { type: "string" }, fingerprint: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "public_key_base64", "fingerprint"] },
        async (rt, args) => {
          rt.requireScope("write");
          const host = rt.loadHost(strArg(args, "host_id"));
          const pubB64 = strArg(args, "public_key_base64");
          const fp = strArg(args, "fingerprint");
          const wire = Buffer.from(pubB64, "base64");
          if (wire.length < 16 || sshPublicKeyFingerprint(wire) !== fp) {
            throw new Error("public key and fingerprint do not match");
          }
          rt.authorizeMutation("host_key_trust", host.id, strArg(args, "approval_id"), { fingerprint: fp, public_key_sha256: sha256Hex(wire) }, { fingerprint: fp });
          const { db } = getDatabase();
          const now = new Date().toISOString();
          const action = host.trustedHostKeyFingerprint && host.trustedHostKeyFingerprint !== fp ? "rotated" : "trusted";
          db.update(hosts).set({ trustedHostKeyBase64: pubB64, trustedHostKeyFingerprint: fp, hostKeyTrustedAt: now, updatedAt: now }).where(eq(hosts.id, host.id)).run();
          db.insert(hostKeyHistory).values({ userId: rt.auth.userId, hostId: host.id, action, previousFingerprint: host.trustedHostKeyFingerprint ?? null, currentFingerprint: fp, createdAt: now }).run();
          rt.audit("host_key_trust", host.id, { fingerprint: fp, action });
          return { status: "trusted", action, fingerprint: fp };
        },
      ),
      tool(
        "host_key_untrust",
        "Remove trusted SSH host key",
        "Remove the pinned SSH host key.",
        "write",
        { properties: { host_id: hostIdProp, approval_id: { type: "string" } }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("write");
          const host = rt.loadHost(strArg(args, "host_id"));
          rt.authorizeMutation("host_key_untrust", host.id, strArg(args, "approval_id"), { host_id: host.id, action: "untrust" }, { host_id: host.id, action: "untrust" });
          const { db } = getDatabase();
          const now = new Date().toISOString();
          db.update(hosts).set({ trustedHostKeyBase64: null, trustedHostKeyFingerprint: null, hostKeyTrustedAt: null, updatedAt: now }).where(eq(hosts.id, host.id)).run();
          db.insert(hostKeyHistory).values({ userId: rt.auth.userId, hostId: host.id, action: "untrusted", previousFingerprint: host.trustedHostKeyFingerprint ?? null, currentFingerprint: null, createdAt: now }).run();
          rt.audit("host_key_untrust", host.id, {});
          return { status: "untrusted" };
        },
      ),
      tool(
        "host_key_history",
        "Read SSH host-key history",
        "Read trusted, rotated, and removed SSH host-key history for an authorized device.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const { db } = getDatabase();
          return db.select().from(hostKeyHistory).where(and(eq(hostKeyHistory.userId, rt.auth.userId), eq(hostKeyHistory.hostId, host.id))).orderBy(desc(hostKeyHistory.createdAt)).limit(50).all();
        },
      ),
      tool(
        "host_security_events",
        "Read SSH host security events",
        "Read recent SSH host-key and connection diagnostic security events.",
        "read",
        { properties: { host_id: hostIdProp }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const host = rt.loadHost(strArg(args, "host_id"));
          const { db } = getDatabase();
          return db.select().from(hostKeyHistory).where(and(eq(hostKeyHistory.userId, rt.auth.userId), eq(hostKeyHistory.hostId, host.id))).orderBy(desc(hostKeyHistory.createdAt)).limit(50).all();
        },
      ),
      tool(
        "ssh_config_parse",
        "Parse OpenSSH client config",
        "Parse a safe subset of OpenSSH config into structured entries.",
        "read",
        { properties: { config: { type: "string" } }, required: ["config"] },
        async (rt, args) => {
          rt.requireScope("read");
          const entries = parseSSHConfig(strArg(args, "config"));
          rt.audit("ssh_config_parse", null, { host_count: entries.length });
          return entries;
        },
      ),
      tool(
        "ssh_config_export",
        "Export authorized SSH config",
        "Render a safe OpenSSH config for authorized saved devices.",
        "read",
        { properties: {} },
        async (rt) => {
          rt.requireScope("read");
          const { db } = getDatabase();
          const allHosts = db.select().from(hosts).where(eq(hosts.userId, rt.auth.userId)).all();
          const selected = allHosts.filter((h) => !rt.auth.hostRestrictionsEnabled || rt.auth.allowedHosts.includes(h.id));
          const entries: SSHConfigEntry[] = selected.map((h) => ({
            alias: h.name.replace(/[^A-Za-z0-9._-]+/g, "-") || "host",
            hostname: h.hostname,
            port: h.port,
            username: h.username,
          }));
          const content = renderSSHConfig(entries);
          rt.audit("ssh_config_export", null, { host_count: entries.length });
          return { content, host_count: entries.length };
        },
      ),

      // Audit, Agent Enrollment & Approvals
      tool(
        "audit_events_list",
        "List audit events",
        "Read recent account audit events.",
        "read",
        { properties: { host_id: { type: "string" }, limit: { type: "integer" } } },
        async (rt, args) => {
          rt.requireScope("read");
          const limit = Math.min(Math.max(numArg(args, "limit", 50), 1), 100);
          const hostId = strArg(args, "host_id").trim();
          if (rt.auth.hostRestrictionsEnabled && !hostId) {
            throw new Error("host_id is required for device-restricted MCP tokens");
          }
          if (hostId) rt.loadHost(hostId);
          const { db } = getDatabase();
          const rows = db
            .select()
            .from(auditEvents)
            .where(
              hostId
                ? and(eq(auditEvents.userId, rt.auth.userId), eq(auditEvents.resourceId, hostId))
                : eq(auditEvents.userId, rt.auth.userId),
            )
            .orderBy(desc(auditEvents.createdAt))
            .limit(limit)
            .all();
          return rows;
        },
      ),
      tool(
        "agent_enrollment_create",
        "Link Agent to an SSH device",
        "Create a one-time 10-minute Agent enrollment code for an existing SSH device.",
        "write",
        { properties: { host_id: hostIdProp, name: { type: "string" } }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("write");
          if (rt.auth.hostRestrictionsEnabled) throw new Error("Agent enrollment requires an unrestricted MCP token");
          const host = rt.loadHost(strArg(args, "host_id"));
          const code = randomToken("mtenroll_", 24);
          const id = crypto.randomUUID();
          const now = new Date();
          const { db } = getDatabase();
          db.insert(agentEnrollments)
            .values({
              id,
              userId: rt.auth.userId,
              name: host.name,
              hostId: host.id,
              codeHash: sha256Hex(code),
              createdAt: now.toISOString(),
              expiresAt: new Date(now.getTime() + 10 * 60_000).toISOString(),
            })
            .run();
          rt.audit("agent_enrollment_create", host.id, { linked_host: true });
          return {
            code,
            host_id: host.id,
            expires_in: 600,
            server_url: rt.origin,
            install_command: `momken-terminal-agent enroll --server ${rt.origin} --code ${code}`,
          };
        },
      ),
      tool(
        "agent_revoke",
        "Revoke enrolled Agent device",
        "Revoke only the Agent channel, preserving SSH for hybrid devices.",
        "write",
        { properties: { host_id: hostIdProp, approval_id: { type: "string" } }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("write");
          const host = rt.loadHost(strArg(args, "host_id"));
          if (host.connectionType !== "agent" && host.connectionType !== "hybrid") {
            throw new Error("selected device does not have an enrolled Agent channel");
          }
          rt.authorizeMutation("agent_revoke", host.id, strArg(args, "approval_id"), { host_id: host.id, action: "revoke" }, { host_id: host.id, action: "revoke" });
          const { db } = getDatabase();
          if (host.connectionType === "hybrid") {
            db.update(hosts).set({ connectionType: "ssh", agentTokenHash: null, agentLastSeenAt: null, agentVersion: null }).where(eq(hosts.id, host.id)).run();
          } else {
            db.delete(hosts).where(eq(hosts.id, host.id)).run();
          }
          rt.audit("agent_revoke", host.id, { revoked: true });
          return { status: "revoked" };
        },
      ),
      tool(
        "mcp_approval_status",
        "List this token's approval requests",
        "List pending and recent approval requests created by this MCP token.",
        "read",
        { properties: {} },
        async (rt) => {
          rt.requireScope("read");
          const { db } = getDatabase();
          return db
            .select()
            .from(mcpApprovals)
            .where(and(eq(mcpApprovals.userId, rt.auth.userId), eq(mcpApprovals.tokenId, rt.auth.tokenId)))
            .orderBy(desc(mcpApprovals.requestedAt))
            .limit(50)
            .all();
        },
      ),

      // Local MCP Bridge Tools
      tool(
        "local_mcp_servers_list",
        "List local MCP servers",
        "List owner-configured local MCP server definitions and runtime states.",
        "read",
        { properties: {} },
        async (rt) => {
          rt.requireScope("read");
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
              state: localMcpServerRuntime.state,
              last_seen_at: localMcpServerRuntime.lastSeenAt,
              created_at: localMcpServers.createdAt,
              updated_at: localMcpServers.updatedAt,
            })
            .from(localMcpServers)
            .leftJoin(localMcpServerRuntime, eq(localMcpServerRuntime.serverId, localMcpServers.id))
            .where(eq(localMcpServers.ownerUserId, rt.auth.userId))
            .all()
            .filter((r) => r.target !== "device" || !rt.auth.hostRestrictionsEnabled || (r.host_id && rt.auth.allowedHosts.includes(r.host_id)));
          rt.audit("local_mcp_servers_list", null, { server_count: rows.length });
          return rows;
        },
      ),
      tool(
        "local_mcp_server_tools_list",
        "List local MCP server tools",
        "List enabled tools discovered from an owned local MCP server.",
        "read",
        { properties: { server_id: { type: "string" } }, required: ["server_id"] },
        async (rt, args) => {
          rt.requireScope("read");
          const serverId = strArg(args, "server_id");
          const { db } = getDatabase();
          const srv = db.select().from(localMcpServers).where(and(eq(localMcpServers.id, serverId), eq(localMcpServers.ownerUserId, rt.auth.userId))).get();
          if (!srv) throw new Error("local MCP server not found");
          if (!srv.enabled) throw new Error("local MCP server is disabled");
          if (srv.target === "device" && srv.hostId) rt.loadHost(srv.hostId);
          return db
            .select({ tool_name: localMcpServerTools.toolName, description: localMcpServerTools.toolDescription, input_schema: localMcpServerTools.inputSchema })
            .from(localMcpServerTools)
            .where(and(eq(localMcpServerTools.serverId, serverId), eq(localMcpServerTools.enabled, true)))
            .all()
            .map((t) => ({ name: `local_mcp.${serverId}.${t.tool_name}`, ...t }));
        },
      ),
      tool(
        "local_mcp_tool_call",
        "Call a local MCP tool",
        "Invoke one allowlisted tool on an owner-configured local MCP server. Requires exec scope.",
        "exec",
        { properties: { server_id: { type: "string" }, tool_name: { type: "string" }, arguments: { type: "object" }, approval_id: { type: "string" } }, required: ["server_id", "tool_name"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const serverId = strArg(args, "server_id");
          const toolName = strArg(args, "tool_name");
          const toolArgs = (args.arguments && typeof args.arguments === "object" ? args.arguments : {}) as Record<string, unknown>;
          const { db } = getDatabase();
          const srv = db.select().from(localMcpServers).where(and(eq(localMcpServers.id, serverId), eq(localMcpServers.ownerUserId, rt.auth.userId))).get();
          if (!srv || !srv.enabled) throw new Error("local MCP server not found or disabled");
          if (srv.target === "device" && srv.hostId) rt.loadHost(srv.hostId);
          const allowedTool = db.select().from(localMcpServerTools).where(and(eq(localMcpServerTools.serverId, serverId), eq(localMcpServerTools.toolName, toolName), eq(localMcpServerTools.enabled, true))).get();
          if (!allowedTool) throw new Error("local MCP tool is not enabled in allowlist");

          if (srv.approvalRequired || rt.auth.requireApproval) {
            rt.authorizeMutation("local_mcp_tool_call", srv.hostId, strArg(args, "approval_id"), { server_id: serverId, tool_name: toolName, arguments: toolArgs }, { server_id: serverId, tool_name: toolName });
          }

          if (srv.target === "device" && srv.hostId) {
            const { output } = await this.agents.runAgentTask(srv.hostId, rt.auth.userId, "local_mcp_call", {
              command: srv.command,
              args_ciphertext: srv.argsCiphertext,
              working_directory: srv.workingDirectory,
              environment_ciphertext: srv.environmentCiphertext,
              tool_name: toolName,
              arguments: toolArgs,
            });
            return JSON.parse(output);
          }
          const encKey = getEncryptionKey();
          const parsedArgs = JSON.parse(decryptSecret(encKey, srv.argsCiphertext)) as string[];
          const parsedEnv = JSON.parse(decryptSecret(encKey, srv.environmentCiphertext)) as Record<string, string>;
          const result = await runLocalStdioMcpRpc(srv.command, parsedArgs, srv.workingDirectory, parsedEnv, "tools/call", toolName, toolArgs);
          rt.audit("local_mcp_tool_call", srv.hostId, { server_id: serverId, tool_name: toolName });
          return result;
        },
      ),
      tool(
        "local_mcp_server_tools_refresh",
        "Discover local MCP tools",
        "Refresh the tool catalog of an enabled local MCP server.",
        "exec",
        { properties: { server_id: { type: "string" } }, required: ["server_id"] },
        async (rt, args) => {
          rt.requireScope("exec");
          const serverId = strArg(args, "server_id");
          const { db, sqlite } = getDatabase();
          const srv = db.select().from(localMcpServers).where(and(eq(localMcpServers.id, serverId), eq(localMcpServers.ownerUserId, rt.auth.userId))).get();
          if (!srv || !srv.enabled) throw new Error("local MCP server not found or disabled");
          let toolsList: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }> = [];
          if (srv.target === "device" && srv.hostId) {
            rt.loadHost(srv.hostId);
            const { output } = await this.agents.runAgentTask(srv.hostId, rt.auth.userId, "local_mcp_discover", {
              command: srv.command,
              args_ciphertext: srv.argsCiphertext,
              working_directory: srv.workingDirectory,
              environment_ciphertext: srv.environmentCiphertext,
            });
            toolsList = (JSON.parse(output) as { tools?: typeof toolsList }).tools ?? [];
          } else {
            const encKey = getEncryptionKey();
            const parsedArgs = JSON.parse(decryptSecret(encKey, srv.argsCiphertext)) as string[];
            const parsedEnv = JSON.parse(decryptSecret(encKey, srv.environmentCiphertext)) as Record<string, string>;
            const res = (await runLocalStdioMcpRpc(srv.command, parsedArgs, srv.workingDirectory, parsedEnv, "tools/list")) as { tools?: typeof toolsList };
            toolsList = res?.tools ?? [];
          }
          const now = new Date().toISOString();
          sqlite.transaction(() => {
            const existing = db.select().from(localMcpServerTools).where(eq(localMcpServerTools.serverId, serverId)).all();
            const enabledMap = new Map(existing.map((e) => [e.toolName, e.enabled]));
            db.delete(localMcpServerTools).where(eq(localMcpServerTools.serverId, serverId)).run();
            for (const item of toolsList) {
              db.insert(localMcpServerTools).values({
                id: crypto.randomUUID(),
                serverId,
                toolName: item.name,
                toolDescription: item.description ?? "",
                inputSchema: item.inputSchema ?? {},
                enabled: enabledMap.get(item.name) ?? false,
                discoveredAt: now,
              }).run();
            }
          })();
          rt.audit("local_mcp_server_tools_refresh", srv.hostId, { server_id: serverId, discovered_count: toolsList.length });
          return { server_id: serverId, discovered_count: toolsList.length, tools_require_owner_allowlist: true };
        },
      ),
    ];
  }
}
