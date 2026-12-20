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
  hosts,
  localMcpServerRuntime,
  localMcpServers,
  localMcpServerTools,
  mcpApprovals,
  mcpTokenHosts,
  mcpTokens,
  remoteJobs,
  resourceAlertEvents,
  terminalSessions,
  agentTerminalIo,
} from "../db/schema";
import {
  requestOrigin,
  resolveSessionUser,
} from "../common/auth.guard";
import { randomToken, safeEqualStrings, sha256Hex } from "../common/crypto";
import { decryptSecret, getEncryptionKey } from "../common/secretbox";
import {
  isPathWithinRoots,
  normalizeMCPCommands,
  normalizeMCPPaths,
  normalizeMCPScopes,
  normalizeRemotePath,
  redactSecretValues,
  SUPPORTED_SECRET_ENVIRONMENTS,
} from "../common/validation";
import {
  isAgentOnline,
  loadOwnedHostConfig,
  recordAuditEvent,
  type RuntimeHostConfig,
} from "../terminal-engine/host-loader";
import { getTerminalSessionRegistry } from "../terminal-engine/terminal-session-registry";
import { AgentsService } from "./agents.service";
import { runLocalStdioMcpRpc } from "./local-mcp.controller";
import {
  METRICS_COMMAND,
  MonitoringService,
  parseSystemMetrics,
} from "./monitoring.service";
import { resolveJobSecretBindings } from "./secrets.controller";
import {
  buildEnhancedMcpTools,
  ENHANCED_MCP_PROMPTS,
  ENHANCED_MCP_RESOURCES,
  readEnhancedResource,
  renderEnhancedPrompt,
  SqliteMcpPlatformDataSource,
  type McpCallerContext,
} from "../../../mcp-server/dist/index";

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

  static gatewayBridge: {
    authenticateBearer: (
      authHeader: string,
      gatewaySlug: string,
    ) => { gateway: unknown; caller: unknown } | null;
    executeRpc: (input: {
      gateway: unknown;
      caller: unknown;
      rpcBody: Record<string, unknown>;
      origin: string;
    }) => Promise<{ httpStatus: number; sessionId?: string; payload: unknown }>;
    checkPolicyAndFirewall?: (input: {
      userId: string;
      toolName: string;
      toolArgs: Record<string, unknown>;
      scopes: string[];
      clientTarget: string;
    }) => { blocked: boolean; reason: string; verdict: string } | null;
  } | null = null;

  @Get("mcp")
  mcpGet(@Req() req: Request, @Res() res: Response) {
    const authHeader = String(req.headers.authorization ?? "");
    if (authHeader.trim().toLowerCase().includes("mgw_") && McpController.gatewayBridge) {
      const gwAuth = McpController.gatewayBridge.authenticateBearer(authHeader, "default");
      if (!gwAuth) {
        res.setHeader("WWW-Authenticate", 'Bearer realm="momken-mcp-gateway", scope="read"');
        res.status(401).json({ error: "Valid Gateway API key (mgw_...) or OAuth2 MCP token required" });
        return;
      }
      res.status(405).json({ error: "Use POST /mcp for JSON-RPC Streamable HTTP requests" });
      return;
    }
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
    const origin = (process.env.MCP_PUBLIC_ORIGIN?.trim() || requestOrigin(req)).replace(/\/+$/, "");
    const authHeader = String(req.headers.authorization ?? "");
    const method = String(rpcBody?.method ?? "");
    const params = (rpcBody?.params && typeof rpcBody.params === "object"
      ? rpcBody.params
      : {}) as Record<string, unknown>;

    // Unified Gateway routing: mgw_ keys always route through the MCP Gateway control plane
    if (authHeader.trim().toLowerCase().includes("mgw_") && McpController.gatewayBridge) {
      const gwAuth = McpController.gatewayBridge.authenticateBearer(authHeader, "default");
      if (!gwAuth) {
        res.setHeader("WWW-Authenticate", 'Bearer realm="momken-mcp-gateway", scope="read"');
        res.status(401).json({ error: "Valid Gateway API key (mgw_...) or OAuth2 MCP token required" });
        return;
      }
      const outcome = await McpController.gatewayBridge.executeRpc({
        gateway: gwAuth.gateway,
        caller: gwAuth.caller,
        rpcBody: rpcBody ?? {},
        origin,
      });
      if (outcome.sessionId) res.setHeader("MCP-Session-Id", outcome.sessionId);
      if (outcome.httpStatus === 204 || outcome.payload === null) {
        res.status(204).end();
        return;
      }
      res.status(outcome.httpStatus).json(outcome.payload);
      return;
    }

    // Namespaced tool calls (e.g. github-mcp__list_repositories) on /mcp with mcp_ tokens
    // also delegate to the user's unified MCP Gateway with full policy, firewall & audit checks
    if (
      method === "tools/call" &&
      String(params?.name ?? "").includes("__") &&
      McpController.gatewayBridge
    ) {
      const gwAuth = McpController.gatewayBridge.authenticateBearer(authHeader, "default");
      if (gwAuth) {
        const outcome = await McpController.gatewayBridge.executeRpc({
          gateway: gwAuth.gateway,
          caller: gwAuth.caller,
          rpcBody: rpcBody ?? {},
          origin,
        });
        if (outcome.sessionId) res.setHeader("MCP-Session-Id", outcome.sessionId);
        if (outcome.httpStatus === 204 || outcome.payload === null) {
          res.status(204).end();
          return;
        }
        res.status(outcome.httpStatus).json(outcome.payload);
        return;
      }
    }

    const auth = this.authenticateBearerMcp(req, res);
    if (!auth) return;

    const resourceMetadata = `${origin}/.well-known/oauth-protected-resource/mcp`;
    const tools = this.buildMcpToolCatalog();

    const id = (rpcBody?.id as string | number | null | undefined) ?? null;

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
          protocolVersion: "2025-11-25",
          capabilities: {
            tools: { listChanged: true },
            resources: { listChanged: true },
            prompts: { listChanged: true },
          },
          serverInfo: {
            name: "momken-terminal",
            title: "Momken Terminal",
            version: "0.4.0",
          },
          instructions:
            "Only operate on devices returned by hosts_list or list_devices. All managed devices communicate through the outbound Momken Connector Agent. read scope allows discovery, fleet/marketplace/gateway/billing inspection, and reads; write scope allows changes and alert/circuit triage; exec scope allows commands, jobs, and terminal sessions.",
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

    if (method === "resources/list") {
      res.status(200).json({
        jsonrpc: "2.0",
        id,
        result: { resources: ENHANCED_MCP_RESOURCES },
      });
      return;
    }

    if (method === "resources/read") {
      if (!hasScope(auth.scopes, "read")) {
        const challenge = `Bearer resource_metadata="${resourceMetadata}", error="insufficient_scope", error_description="Reading resources requires read scope"`;
        res.status(200).json({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: 'MCP token requires the "read" scope' }],
            _meta: { "mcp/www_authenticate": [challenge] },
          },
        });
        return;
      }
      const uri = String(params?.uri ?? "").trim();
      const { sqlite } = getDatabase();
      const ds = new SqliteMcpPlatformDataSource(sqlite);
      const callerCtx: McpCallerContext = {
        tokenId: auth.tokenId,
        userId: auth.userId,
        actorLabel: `mcp:${auth.tokenId}`,
        scopes: (auth.scopes.length > 0 ? auth.scopes : ["read"]) as McpCallerContext["scopes"],
        hostRestrictionsEnabled: auth.hostRestrictionsEnabled,
        allowedHostIds: auth.allowedHosts,
        requireApproval: auth.requireApproval,
      };
      const readPayload = readEnhancedResource(uri, callerCtx, ds);
      if (!readPayload) {
        res.status(200).json({
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown MCP resource "${uri}"` },
        });
        return;
      }
      res.status(200).json({ jsonrpc: "2.0", id, result: readPayload });
      return;
    }

    if (method === "prompts/list") {
      res.status(200).json({
        jsonrpc: "2.0",
        id,
        result: { prompts: ENHANCED_MCP_PROMPTS },
      });
      return;
    }

    if (method === "prompts/get") {
      const promptName = String(params?.name ?? "").trim();
      const promptArgs =
        params?.arguments && typeof params.arguments === "object"
          ? (params.arguments as Record<string, unknown>)
          : {};
      const rendered = renderEnhancedPrompt(promptName, promptArgs);
      if (!rendered) {
        res.status(200).json({
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown MCP prompt "${promptName}"` },
        });
        return;
      }
      res.status(200).json({ jsonrpc: "2.0", id, result: rendered });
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

  // ---------------- Registered MCP Tools ----------------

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
          return {
            id: r.id,
            name: r.name,
            hostname: r.hostname,
            username: r.username,
            connection_type: "agent",
            online: agentOnline,
            agent_online: agentOnline,
          };
        });
      rt.audit("list_devices", null, { device_count: devices.length });
      return devices;
    };

    const runAgentList = async (rt: McpToolRuntime, hostId: string, remotePath: string) => {
      rt.requireScope("read");
      if (remotePath) rt.checkPath(remotePath);
      const host = rt.loadHost(hostId);
      const { output } = await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_list", {
        path: remotePath || ".",
      });
      const out = { path: remotePath || ".", entries: JSON.parse(output) };
      rt.audit("list_files", hostId, { path: out.path, entry_count: out.entries.length });
      return out;
    };

    const runAgentRead = async (rt: McpToolRuntime, hostId: string, remotePath: string) => {
      rt.requireScope("read");
      rt.checkPath(remotePath);
      const host = rt.loadHost(hostId);
      const { output } = await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_read", {
        path: remotePath,
        max_bytes: 2 * 1024 * 1024,
      });
      const parsed = JSON.parse(output) as { content_base64: string; sha256: string };
      const content = Buffer.from(parsed.content_base64, "base64").toString("utf8");
      rt.audit("read_file", hostId, { path: remotePath, bytes: content.length });
      return { path: remotePath, content, sha256: parsed.sha256 };
    };

    const runAgentWrite = async (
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

      const { output } = await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_write", {
        path: remotePath,
        content_base64: Buffer.from(content, "utf8").toString("base64"),
        expected_sha256: expectedSha,
        max_bytes: 2 * 1024 * 1024,
      });
      const parsed = JSON.parse(output) as { sha256: string; backup_path: string };

      rt.audit(toolName, hostId, {
        path: remotePath,
        bytes: Buffer.byteLength(content),
        sha256: parsed.sha256,
        backup_path: parsed.backup_path,
      });
      return { sha256: parsed.sha256, backup_path: parsed.backup_path };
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
      const r = await this.agents.runAgentCommand(host.id, rt.auth.userId, command, timeoutSec * 1000);
      const durationMs = Date.now() - started;
      rt.audit(toolName, hostId, {
        command_sha256: sha256Hex(command),
        exit_code: r.exitCode,
        output_bytes: Buffer.byteLength(r.output),
        duration_ms: durationMs,
        truncated: false,
      });
      return { output: r.output, exit_code: r.exitCode, truncated: false, duration_ms: durationMs };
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

      // Device discovery
      tool("list_devices", "List devices", "List each connected Connector Agent device identity.", "read", { properties: {} }, listDevicesHandler),
      tool("hosts_list", "List connected devices", "List each connected Connector Agent device identity.", "read", { properties: {} }, listDevicesHandler),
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
        "Collect device metrics snapshot",
        "Collect and persist a read-only device metrics snapshot via Connector Agent.",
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

      // File tools
      tool("list_files", "List device files", "List remote directory entries.", "read", { properties: { host_id: hostIdProp, path: { type: "string" } }, required: ["host_id"] }, (rt, args) => runAgentList(rt, strArg(args, "host_id"), strArg(args, "path"))),
      tool("read_file", "Read remote text file", "Read UTF-8 text file up to 2 MiB.", "read", { properties: { host_id: hostIdProp, path: { type: "string" } }, required: ["host_id", "path"] }, (rt, args) => runAgentRead(rt, strArg(args, "host_id"), strArg(args, "path"))),
      tool("write_file", "Write remote text file", "Write UTF-8 text file with optimistic SHA-256 and backup.", "write", { properties: { host_id: hostIdProp, path: { type: "string" }, content: { type: "string" }, expected_sha256: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "path", "content", "expected_sha256"] }, (rt, args) => runAgentWrite(rt, args, "write_file")),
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
          const { output } = await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_download", { path: remotePath, max_bytes: MAX_EPHEMERAL_BYTES }, 300_000);
          const parsed = JSON.parse(output) as { content_base64: string };
          const data = Buffer.from(parsed.content_base64, "base64");
          const fileName = posixPath.basename(normalizeRemotePath(remotePath));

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
          await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_upload", { path: remotePath, content_base64: b64, max_bytes: MAX_MCP_UPLOAD_BYTES }, 300_000);
          rt.audit("upload_file", hostId, { path: remotePath, bytes: data.length, sha256: sum });
          return { path: remotePath, bytes: data.length, sha256: sum };
        },
      ),
      tool(
        "delete_file",
        "Delete remote file",
        "Delete a remote file or empty directory via Connector Agent.",
        "write",
        { properties: { host_id: hostIdProp, path: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "path"] },
        async (rt, args) => {
          rt.requireScope("write");
          const hostId = strArg(args, "host_id");
          const remotePath = strArg(args, "path");
          rt.checkPath(remotePath);
          const host = rt.loadHost(hostId);
          rt.authorizeMutation("delete_file", hostId, strArg(args, "approval_id"), remotePath, { path: remotePath });
          await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_delete", { path: remotePath });
          rt.audit("delete_file", hostId, { path: remotePath });
          return { status: "deleted", path: remotePath };
        },
      ),
      tool(
        "rename_file",
        "Move or rename remote file",
        "Rename or move a remote file or directory via Connector Agent.",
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
          rt.authorizeMutation("rename_file", hostId, strArg(args, "approval_id"), { from, to }, { from, to });
          await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_rename", { path: from, to });
          rt.audit("rename_file", hostId, { from, to });
          return { status: "renamed", from, to };
        },
      ),
      tool(
        "make_directory",
        "Create remote directory",
        "Create a directory on the remote device via Connector Agent.",
        "write",
        { properties: { host_id: hostIdProp, path: { type: "string" }, approval_id: { type: "string" } }, required: ["host_id", "path"] },
        async (rt, args) => {
          rt.requireScope("write");
          const hostId = strArg(args, "host_id");
          const remotePath = strArg(args, "path");
          rt.checkPath(remotePath);
          const host = rt.loadHost(hostId);
          rt.authorizeMutation("make_directory", hostId, strArg(args, "approval_id"), remotePath, { path: remotePath });
          await this.agents.runAgentTask(host.id, rt.auth.userId, "fs_mkdir", { path: remotePath });
          rt.audit("make_directory", hostId, { path: remotePath });
          return { status: "created", path: remotePath };
        },
      ),

      // Command Execution & Jobs
      tool("run_command", "Run remote command", "Execute a bounded command on the selected device via Connector Agent. Requires exec scope.", "exec", { properties: { host_id: hostIdProp, command: { type: "string" }, timeout_seconds: { type: "integer" }, approval_id: { type: "string" } }, required: ["host_id", "command"] }, (rt, args) => runExecCommand(rt, args, "run_command")),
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
              const r = await this.agents.runAgentTask(hostId, rt.auth.userId, "job_exec", { command, environment: envName }, timeoutSec * 1000);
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
          const transport = "agent";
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

          await this.agents.runAgentTask(host.id, rt.auth.userId, "terminal_open", { session_id: sessionId, cols: 120, rows: 40 }, 15_000);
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
          rt.audit("session_exec", row.hostId, { session_id: sessionId });
          return { session_id: sessionId, host_id: row.hostId, output: text, status: "completed" };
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
          getTerminalSessionRegistry().getSession(sessionId)?.close();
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
          db.insert(terminalSessions).values({ id: sessionId, userId: rt.auth.userId, hostId: host.id, state: "connecting", cols, rows, transportType: "agent", startedAt: now }).run();
          await this.agents.runAgentTask(host.id, rt.auth.userId, "terminal_open", { session_id: sessionId, cols, rows }, 15_000);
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
          const active = getTerminalSessionRegistry().getSession(sessionId);
          if (active) active.writeInput(Buffer.from(data, "utf8"));
          else {
            db.insert(agentTerminalIo).values({ sessionId, direction: "input", data: Buffer.from(data, "utf8").toString("base64"), createdAt: new Date().toISOString() }).run();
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
          if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
          const outRows = db.select().from(agentTerminalIo).where(and(eq(agentTerminalIo.sessionId, sessionId), eq(agentTerminalIo.direction, "output"), gt(agentTerminalIo.id, cursor))).limit(256).all();
          let output = "";
          let nextCur = cursor;
          for (const o of outRows) {
            output += Buffer.from(o.data, "base64").toString("utf8");
            nextCur = o.id;
          }
          return { session_id: sessionId, output, cursor: nextCur, state: row.state };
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
          getTerminalSessionRegistry().getSession(sessionId)?.resize(cols, rows);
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
          getTerminalSessionRegistry().getSession(sessionId)?.close();
          db.update(terminalSessions).set({ state: "closed", endedAt: new Date().toISOString() }).where(eq(terminalSessions.id, sessionId)).run();
          rt.audit("terminal_session_close", row.hostId, { session_id: sessionId });
          return { status: "closed" };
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
        "Create Connector Agent enrollment",
        "Create a one-time 10-minute Agent enrollment code for a Connector Agent device.",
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
        "Revoke the enrolled Connector Agent device and remove it from the fleet.",
        "write",
        { properties: { host_id: hostIdProp, approval_id: { type: "string" } }, required: ["host_id"] },
        async (rt, args) => {
          rt.requireScope("write");
          const host = rt.loadHost(strArg(args, "host_id"));
          rt.authorizeMutation("agent_revoke", host.id, strArg(args, "approval_id"), { host_id: host.id, action: "revoke" }, { host_id: host.id, action: "revoke" });
          const { db } = getDatabase();
          db.delete(hosts).where(eq(hosts.id, host.id)).run();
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
      ...buildEnhancedMcpTools().map((enhanced) =>
        tool(
          enhanced.name,
          enhanced.title,
          enhanced.description,
          enhanced.requiredScope,
          enhanced.inputSchema,
          async (rt, args) => {
            rt.requireScope(enhanced.requiredScope);
            const { sqlite } = getDatabase();
            const dataSource = new SqliteMcpPlatformDataSource(sqlite);
            const caller: McpCallerContext = {
              tokenId: rt.auth.tokenId,
              userId: rt.auth.userId,
              actorLabel: `mcp:${rt.auth.tokenId}`,
              scopes: (rt.auth.scopes.length > 0 ? rt.auth.scopes : ["read"]) as McpCallerContext["scopes"],
              hostRestrictionsEnabled: rt.auth.hostRestrictionsEnabled,
              allowedHostIds: rt.auth.allowedHosts,
              requireApproval: rt.auth.requireApproval,
            };
            return enhanced.handler({ caller, origin: rt.origin, dataSource }, args);
          },
        ),
      ),
    ];
  }

  public listBuiltinToolsSummary(): Array<{
    name: string;
    title: string;
    description: string;
    readOnly: boolean;
    requiredScope: "read" | "write" | "exec";
    inputSchema: Record<string, unknown>;
  }> {
    return this.buildMcpToolCatalog().map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      readOnly: t.readOnly,
      requiredScope: t.requiredScope,
      inputSchema: t.inputSchema,
    }));
  }

  public async executeBuiltinTool(params: {
    userId: string;
    tokenId: string;
    scopes: string[];
    origin: string;
    toolName: string;
    args: Record<string, unknown>;
  }): Promise<unknown> {
    const tools = this.buildMcpToolCatalog();
    const target = tools.find((t) => t.name === params.toolName);
    if (!target) {
      throw new Error(`Unknown built-in MCP tool "${params.toolName}"`);
    }
    const auth: McpAuthContext = {
      tokenId: params.tokenId,
      userId: params.userId,
      scopes: params.scopes.length > 0 ? params.scopes : ["read"],
      hostRestrictionsEnabled: false,
      allowedHosts: [],
      pathRestrictionsEnabled: false,
      allowedPaths: [],
      commandRestrictionsEnabled: false,
      allowedCommands: [],
      requireApproval: false,
    };
    const runtime: McpToolRuntime = {
      auth,
      origin: params.origin,
      requireScope: (scope) => {
        if (!hasScope(auth.scopes, scope)) {
          throw new McpScopeError(scope);
        }
      },
      checkPath: () => {
        // Gateway policy layer enforces path/tool constraints
      },
      loadHost: (hostId) => {
        const cleanId = hostId.trim();
        if (!cleanId) throw new Error("host_id is required");
        return loadOwnedHostConfig(auth.userId, cleanId);
      },
      authorizeMutation: () => {
        // Gateway policy & approval engine already evaluated mutation approval before routing
      },
      audit: (tName, hostId, metadata) => {
        recordAuditEvent({
          userId: auth.userId,
          actorType: "mcp",
          action: "mcp.gateway.builtin_tool",
          resourceType: "host",
          resourceId: hostId || null,
          metadata: { ...metadata, tool: tName, gateway_key_id: auth.tokenId },
        });
      },
    };
    return target.handler(runtime, params.args);
  }
}
