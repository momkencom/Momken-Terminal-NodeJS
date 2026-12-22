import crypto from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, asc, desc, eq, gte, gt, isNull, lte, or } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";
import type {
  mcpGatewayBindings as mcpGatewayBindingsTable,
  mcpGatewayKeys as mcpGatewayKeysTable,
  mcpGateways as mcpGatewaysTable,
  mcpGatewayUpstreams as mcpGatewayUpstreamsTable,
  mcpGatewayAuditLogs as mcpGatewayAuditLogsTable,
  GatewayDiscoveredResourceRecord,
  GatewayDiscoveredToolRecord,
  GatewayFirewallConfigRecord,
} from "../db/schema";
import { readAppConfig } from "../common/app-config";
import { randomToken, sha256Hex } from "../common/crypto";
import { getRedisClient } from "../common/redis-client";
import { decryptSecret, encryptSecret, getEncryptionKey } from "../common/secretbox";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import { AgentsService } from "./agents.service";
import { runLocalStdioMcpRpc } from "./local-mcp.controller";
import { McpController } from "./mcp.controller";
import { AsyncDrizzleMcpPlatformDataSource } from "./mcp-drizzle-datasource";
import { QuotaService } from "./quota.service";
import {
  assertSafeUpstreamTarget,
  buildNamespacedResourceUri,
  buildNamespacedToolName,
  DEFAULT_FIREWALL_CONFIG,
  evaluateGatewayPolicy,
  extractJsonRpcPayloadFromHttpResponse,
  inspectOutboundArgumentsFirewall,
  normalizeFirewallConfig,
  normalizeGatewaySlug,
  parseNamespacedResourceUri,
  parseNamespacedToolName,
  redactGatewayArguments,
  redactInboundPayloadFirewall,
  validateUpstreamEndpointUrl,
  type GatewayDefaultPolicy,
  type GatewayPolicyEffect,
  type GatewayPolicyRuleInput,
  type GatewayScope,
  type UpstreamAuthType,
  type UpstreamTransport,
} from "./mcp-gateway.policy";
import {
  buildOpenApiRequest,
  buildUpstreamAuthHeaders,
  extractCredentialsPayload,
  hasConfiguredCredentials,
  normalizeMarketplaceAuthType,
  parseOpenApiSpecToTools,
  type OpenApiToolHttpMeta,
  type StoredMarketplaceCredentials,
} from "./marketplace-scanner";
import {
  ENHANCED_MCP_PROMPTS,
  ENHANCED_MCP_RESOURCES,
  readEnhancedResource,
  renderEnhancedPrompt,
  type McpCallerContext,
} from "../../../mcp-server/dist/index";

type StoredUpstreamCredentials = StoredMarketplaceCredentials;

interface ResolvedGatewayCaller {
  userId: string;
  keyId: string | null;
  oauthClientId: string | null;
  clientTargets: string[];
  actorLabel: string;
  scopes: GatewayScope[];
  rateLimitPerMin: number | null;
}

interface ResolvedToolRoute {
  upstream: typeof mcpGatewayUpstreamsTable.$inferSelect;
  binding: typeof mcpGatewayBindingsTable.$inferSelect;
  upstreamToolName: string;
  namespacedTool: string;
  toolDef: GatewayDiscoveredToolRecord;
}

interface ResolvedResourceRoute {
  upstream: typeof mcpGatewayUpstreamsTable.$inferSelect;
  binding: typeof mcpGatewayBindingsTable.$inferSelect;
  rawUri: string;
  namespacedUri: string;
  resourceDef: GatewayDiscoveredResourceRecord;
}

const BUILTIN_RESOURCES: GatewayDiscoveredResourceRecord[] = ENHANCED_MCP_RESOURCES;

function normalizeScopeList(input: unknown): GatewayScope[] {
  const allowed: GatewayScope[] = ["read", "write", "exec"];
  if (!Array.isArray(input)) return ["read"];
  const unique = Array.from(
    new Set(
      input
        .map((s) => String(s ?? "").trim().toLowerCase())
        .filter((s): s is GatewayScope => (allowed as string[]).includes(s)),
    ),
  );
  return unique.length > 0 ? unique : ["read"];
}

function normalizeDefaultPolicy(input: unknown): GatewayDefaultPolicy {
  const val = String(input ?? "").trim().toLowerCase();
  if (val === "deny" || val === "require_approval" || val === "allow") {
    return val;
  }
  return "allow";
}

function normalizeTransport(input: unknown): UpstreamTransport {
  const val = String(input ?? "").trim().toLowerCase();
  if (val === "local_stdio" || val === "builtin" || val === "streamable_http" || val === "openapi") {
    return val;
  }
  throw new BadRequestException("transport must be streamable_http, openapi, local_stdio, or builtin");
}

function normalizeAuthType(input: unknown): UpstreamAuthType {
  try {
    return normalizeMarketplaceAuthType(input ?? "none");
  } catch (err) {
    throw new BadRequestException(err instanceof Error ? err.message : "Unsupported auth_type");
  }
}

function clampRateLimit(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n), 1), 10000);
}

function clampCircuitThreshold(raw: unknown, fallback = 5): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n), 1), 100);
}

function normalizeClientTarget(raw: unknown): string {
  const trimmed = String(raw ?? "*").trim();
  if (!trimmed || trimmed === "*") return "*";
  if (trimmed.startsWith("key:") || trimmed.startsWith("oauth:") || trimmed.startsWith("mcp:")) {
    return trimmed.slice(0, 120);
  }
  return "*";
}

@Injectable()
export class McpGatewayService {
  static oauthTokenResolver:
    | ((upstreamId: string) => Promise<Record<string, string> | null>)
    | null = null;
  private builtinMcp = new McpController();
  private agents = new AgentsService();
  private quota = new QuotaService();

  constructor() {
    McpController.gatewayBridge = {
      authenticateBearer: (authHeader, gatewaySlug) =>
        this.authenticateGatewayBearer(authHeader, gatewaySlug),
      executeRpc: (input) =>
        this.executeGatewayRpc({
          gateway: input.gateway as typeof mcpGatewaysTable.$inferSelect,
          caller: input.caller as ResolvedGatewayCaller,
          rpcBody: input.rpcBody,
          origin: input.origin,
        }),
    };
  }

  async ensureDefaultGateway(userId: string): Promise<typeof mcpGatewaysTable.$inferSelect> {
    const { db, tables } = getAsyncDb();
    const existing = await db
      .select()
      .from(tables.mcpGateways)
      .where(eq(tables.mcpGateways.userId, userId))
      .orderBy(asc(tables.mcpGateways.createdAt));

    const now = new Date().toISOString();
    const builtinTools = this.builtinMcp.listBuiltinToolsSummary().map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      readOnly: t.readOnly,
      requiredScope: t.requiredScope,
      inputSchema: t.inputSchema,
    }));

    if (existing.length > 0) {
      const existingBuiltin = firstRow(
        await db
          .select()
          .from(tables.mcpGatewayUpstreams)
          .where(and(eq(tables.mcpGatewayUpstreams.userId, userId), eq(tables.mcpGatewayUpstreams.slug, "momken")))
          .limit(1),
      );
      if (existingBuiltin && existingBuiltin.transport === "builtin") {
        const existingNames = Array.isArray(existingBuiltin.discoveredTools)
          ? existingBuiltin.discoveredTools.map((t) => t.name).join(",")
          : "";
        const nextNames = builtinTools.map((t) => t.name).join(",");
        const existingResUris = Array.isArray(existingBuiltin.discoveredResources)
          ? existingBuiltin.discoveredResources.map((r) => r.uri).join(",")
          : "";
        const nextResUris = BUILTIN_RESOURCES.map((r) => r.uri).join(",");
        if (existingNames !== nextNames || existingResUris !== nextResUris) {
          await db
            .update(tables.mcpGatewayUpstreams)
            .set({
              discoveredTools: builtinTools,
              discoveredResources: BUILTIN_RESOURCES,
              updatedAt: now,
            })
            .where(eq(tables.mcpGatewayUpstreams.id, existingBuiltin.id));
        }
      }
      return existing[0];
    }

    const gatewayId = crypto.randomUUID();

    await db.insert(tables.mcpGateways).values({
      id: gatewayId,
      userId,
      name: "Primary Infrastructure Gateway",
      slug: "default",
      description:
        "Single unified MCP endpoint routing agent tool calls across Momken tools and upstream MCP servers with policy guardrails and central auditing.",
      defaultPolicy: "allow",
      includeBuiltinTools: true,
      rateLimitPerMin: 120,
      enabled: true,
      firewallConfig: DEFAULT_FIREWALL_CONFIG,
      createdAt: now,
      updatedAt: now,
    });

    let builtinUpstream = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(and(eq(tables.mcpGatewayUpstreams.userId, userId), eq(tables.mcpGatewayUpstreams.slug, "momken")))
        .limit(1),
    );

    if (!builtinUpstream) {
      const appCfg = readAppConfig();
      const upstreamId = crypto.randomUUID();
      await db.insert(tables.mcpGatewayUpstreams).values({
        id: upstreamId,
        userId,
        name: `${appCfg.shortName} Core Infrastructure`,
        slug: "momken",
        description: `Built-in ${appCfg.name} devices, files, jobs, monitoring, and secret-safe operations.`,
        transport: "builtin",
        endpointUrl: "",
        localServerId: null,
        authType: "none",
        authHeaderName: "",
        credentialsCiphertext: "",
        enabled: true,
        healthStatus: "healthy",
        lastError: "",
        lastSyncedAt: now,
        rateLimitPerMin: 120,
        circuitBreakerThreshold: 5,
        consecutiveFailures: 0,
        circuitState: "closed",
        circuitOpenedAt: null,
        discoveredTools: builtinTools,
        discoveredResources: BUILTIN_RESOURCES,
        createdAt: now,
        updatedAt: now,
      });
      builtinUpstream = firstRow(
        await db
          .select()
          .from(tables.mcpGatewayUpstreams)
          .where(eq(tables.mcpGatewayUpstreams.id, upstreamId))
          .limit(1),
      )!;
    } else if (!Array.isArray(builtinUpstream.discoveredResources) || builtinUpstream.discoveredResources.length === 0) {
      await db
        .update(tables.mcpGatewayUpstreams)
        .set({ discoveredResources: BUILTIN_RESOURCES, updatedAt: now })
        .where(eq(tables.mcpGatewayUpstreams.id, builtinUpstream.id));
    }

    await db
      .insert(tables.mcpGatewayBindings)
      .values({
        gatewayId,
        upstreamId: builtinUpstream.id,
        enabled: true,
        toolPrefix: "",
        createdAt: now,
      })
      .onConflictDoNothing();

    await db.insert(tables.mcpGatewayPolicies).values([
      {
        id: crypto.randomUUID(),
        gatewayId,
        userId,
        name: "Block destructive device deletions",
        clientTarget: "*",
        upstreamId: builtinUpstream.id,
        toolPattern: "host_delete*",
        effect: "deny",
        priority: 10,
        enabled: true,
        readOnlyOnly: false,
        maxArgsBytes: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        gatewayId,
        userId,
        name: "Require approval for shell commands",
        clientTarget: "*",
        upstreamId: builtinUpstream.id,
        toolPattern: "run_command",
        effect: "require_approval",
        priority: 20,
        enabled: true,
        readOnlyOnly: false,
        maxArgsBytes: 16384,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    return firstRow(
      await db.select().from(tables.mcpGateways).where(eq(tables.mcpGateways.id, gatewayId)).limit(1),
    )!;
  }

  async getOverview(userId: string, requestedGatewayId?: string) {
    const defaultGw = await this.ensureDefaultGateway(userId);
    const { db, tables } = getAsyncDb();

    const gateways = await db
      .select()
      .from(tables.mcpGateways)
      .where(eq(tables.mcpGateways.userId, userId))
      .orderBy(asc(tables.mcpGateways.createdAt));

    const activeGateway =
      (requestedGatewayId
        ? gateways.find((g) => g.id === requestedGatewayId || g.slug === requestedGatewayId)
        : undefined) ??
      defaultGw;

    const last24hIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [
      upstreams,
      bindings,
      policies,
      keys,
      approvals,
      auditLogs,
      localServers,
      oauthClientRows,
      recentLogs,
    ] = await Promise.all([
      db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(eq(tables.mcpGatewayUpstreams.userId, userId))
        .orderBy(asc(tables.mcpGatewayUpstreams.createdAt)),
      db
        .select()
        .from(tables.mcpGatewayBindings)
        .where(eq(tables.mcpGatewayBindings.gatewayId, activeGateway.id)),
      db
        .select()
        .from(tables.mcpGatewayPolicies)
        .where(eq(tables.mcpGatewayPolicies.gatewayId, activeGateway.id))
        .orderBy(asc(tables.mcpGatewayPolicies.priority), asc(tables.mcpGatewayPolicies.createdAt)),
      db
        .select()
        .from(tables.mcpGatewayKeys)
        .where(eq(tables.mcpGatewayKeys.gatewayId, activeGateway.id))
        .orderBy(desc(tables.mcpGatewayKeys.createdAt)),
      db
        .select()
        .from(tables.mcpGatewayApprovals)
        .where(eq(tables.mcpGatewayApprovals.gatewayId, activeGateway.id))
        .orderBy(desc(tables.mcpGatewayApprovals.requestedAt))
        .limit(50),
      db
        .select()
        .from(tables.mcpGatewayAuditLogs)
        .where(eq(tables.mcpGatewayAuditLogs.gatewayId, activeGateway.id))
        .orderBy(desc(tables.mcpGatewayAuditLogs.id))
        .limit(120),
      db
        .select({
          id: tables.localMcpServers.id,
          name: tables.localMcpServers.name,
          target: tables.localMcpServers.target,
          enabled: tables.localMcpServers.enabled,
        })
        .from(tables.localMcpServers)
        .where(eq(tables.localMcpServers.ownerUserId, userId))
        .orderBy(asc(tables.localMcpServers.name)),
      db
        .select({
          clientId: tables.oauthClients.clientId,
          clientName: tables.oauthClients.clientName,
          scopes: tables.oauthUserGrants.scopes,
          connectedAt: tables.oauthUserGrants.connectedAt,
        })
        .from(tables.oauthUserGrants)
        .innerJoin(tables.oauthClients, eq(tables.oauthClients.clientId, tables.oauthUserGrants.clientId))
        .where(and(eq(tables.oauthUserGrants.userId, userId), isNull(tables.oauthUserGrants.revokedAt)))
        .orderBy(desc(tables.oauthUserGrants.connectedAt)),
      db
        .select({
          status: tables.mcpGatewayAuditLogs.status,
          verdict: tables.mcpGatewayAuditLogs.verdict,
          latencyMs: tables.mcpGatewayAuditLogs.latencyMs,
        })
        .from(tables.mcpGatewayAuditLogs)
        .where(
          and(
            eq(tables.mcpGatewayAuditLogs.gatewayId, activeGateway.id),
            gte(tables.mcpGatewayAuditLogs.createdAt, last24hIso),
          ),
        ),
    ]);

    const bindingMap = new Map(bindings.map((b) => [b.upstreamId, b]));
    const upstreamMap = new Map(upstreams.map((u) => [u.id, u]));
    const keyMap = new Map(keys.map((k) => [k.id, k.name]));
    const oauthMap = new Map(oauthClientRows.map((c) => [c.clientId, c.clientName]));

    const resolveClientLabel = (target: string | null | undefined) => {
      const clean = (target || "*").trim();
      if (!clean || clean === "*") return null;
      if (clean.startsWith("key:")) {
        return keyMap.get(clean.slice(4)) ?? clean;
      }
      if (clean.startsWith("oauth:")) {
        return oauthMap.get(clean.slice(6)) ?? clean;
      }
      return clean;
    };

    const catalog = this.buildGatewayToolCatalog(activeGateway, upstreams, bindings);
    const resourceCatalog = this.buildGatewayResourceCatalog(activeGateway, upstreams, bindings);

    const blockedCount = recentLogs.filter(
      (r) => r.status === "denied" || r.status === "rate_limited",
    ).length;
    const firewallBlocks = recentLogs.filter((r) => r.verdict === "blocked_firewall").length;
    const avgLatencyMs =
      recentLogs.length > 0
        ? Math.round(recentLogs.reduce((acc, r) => acc + r.latencyMs, 0) / recentLogs.length)
        : 0;

    return {
      gateways: gateways.map((g) => this.toSafeGatewayDto(g)),
      active_gateway: this.toSafeGatewayDto(activeGateway),
      upstreams: upstreams.map((u) => {
        const binding = bindingMap.get(u.id);
        return {
          ...this.toSafeUpstreamDto(u),
          bound: Boolean(binding),
          binding_enabled: binding?.enabled ?? false,
          tool_prefix: binding?.toolPrefix || u.slug,
        };
      }),
      policies: policies.map((p) => ({
        id: p.id,
        gateway_id: p.gatewayId,
        name: p.name,
        client_target: p.clientTarget || "*",
        client_label: resolveClientLabel(p.clientTarget),
        upstream_id: p.upstreamId,
        upstream_name: p.upstreamId ? (upstreamMap.get(p.upstreamId)?.name ?? null) : null,
        tool_pattern: p.toolPattern,
        effect: p.effect,
        priority: p.priority,
        enabled: p.enabled,
        read_only_only: p.readOnlyOnly,
        max_args_bytes: p.maxArgsBytes,
        created_at: p.createdAt,
        updated_at: p.updatedAt,
      })),
      keys: keys.map((k) => this.toSafeKeyDto(k)),
      oauth_clients: oauthClientRows.map((c) => ({
        client_id: c.clientId,
        client_name: c.clientName,
        scopes: c.scopes,
        connected_at: c.connectedAt,
      })),
      approvals: approvals.map((a) => ({
        id: a.id,
        gateway_id: a.gatewayId,
        upstream_id: a.upstreamId,
        namespaced_tool: a.namespacedTool,
        status: a.status,
        args_summary: a.argsSummary,
        requested_at: a.requestedAt,
        expires_at: a.expiresAt,
        decided_at: a.decidedAt,
        decision_note: a.decisionNote,
        consumed_at: a.consumedAt,
      })),
      audit_logs: auditLogs.map((l) => this.toSafeAuditDto(l)),
      aggregated_tools: catalog.map((entry) => ({
        namespaced_name: entry.namespacedTool,
        upstream_tool: entry.upstreamToolName,
        upstream_id: entry.upstream.id,
        upstream_name: entry.upstream.name,
        upstream_slug: entry.binding.toolPrefix || entry.upstream.slug,
        transport: entry.upstream.transport,
        title: entry.toolDef.title ?? entry.toolDef.name,
        description: entry.toolDef.description ?? "",
        read_only: Boolean(entry.toolDef.readOnly),
        required_scope: entry.toolDef.requiredScope ?? "read",
        input_schema: entry.toolDef.inputSchema ?? { type: "object", properties: {} },
      })),
      aggregated_resources: resourceCatalog.map((r) => ({
        namespaced_uri: r.namespacedUri,
        raw_uri: r.rawUri,
        upstream_id: r.upstream.id,
        upstream_name: r.upstream.name,
        upstream_slug: r.binding.toolPrefix || r.upstream.slug,
        name: r.resourceDef.name,
        description: r.resourceDef.description ?? "",
        mime_type: r.resourceDef.mimeType ?? "application/json",
      })),
      local_mcp_servers: localServers,
      stats: {
        active_upstreams: upstreams.filter((u) => {
          const b = bindingMap.get(u.id);
          return u.enabled && b?.enabled;
        }).length,
        total_upstreams: upstreams.length,
        exposed_tools: catalog.length,
        exposed_resources: resourceCatalog.length,
        active_policies: policies.filter((p) => p.enabled).length,
        active_keys: keys.filter((k) => !k.revokedAt).length,
        pending_approvals: approvals.filter((a) => a.status === "pending").length,
        calls_24h: recentLogs.length,
        blocked_24h: blockedCount,
        firewall_blocks_24h: firewallBlocks,
        avg_latency_ms: avgLatencyMs,
      },
    };
  }

  async createGateway(userId: string, body: Record<string, unknown>) {
    await this.ensureDefaultGateway(userId);
    await this.quota.assertCanAddGateway(userId);
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 80) {
      throw new BadRequestException("Gateway name is required (1-80 chars)");
    }
    const slug = normalizeGatewaySlug(String(body.slug ?? name), `gw-${crypto.randomBytes(2).toString("hex")}`);
    const description = String(body.description ?? "").trim().slice(0, 400);
    const defaultPolicy = normalizeDefaultPolicy(body.default_policy);
    const includeBuiltinTools = body.include_builtin_tools !== false;
    const rateLimitPerMin = clampRateLimit(body.rate_limit_per_min, 120);

    const { db, tables } = getAsyncDb();
    const conflict = firstRow(
      await db
        .select({ id: tables.mcpGateways.id })
        .from(tables.mcpGateways)
        .where(and(eq(tables.mcpGateways.userId, userId), eq(tables.mcpGateways.slug, slug)))
        .limit(1),
    );
    if (conflict) {
      throw new ConflictException(`Gateway slug "${slug}" already exists`);
    }

    const firewallConfig = normalizeFirewallConfig(body.firewall_config);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.insert(tables.mcpGateways).values({
      id,
      userId,
      name,
      slug,
      description,
      defaultPolicy,
      includeBuiltinTools,
      rateLimitPerMin,
      enabled: true,
      firewallConfig,
      createdAt: now,
      updatedAt: now,
    });

    if (includeBuiltinTools) {
      const builtin = firstRow(
        await db
          .select()
          .from(tables.mcpGatewayUpstreams)
          .where(and(eq(tables.mcpGatewayUpstreams.userId, userId), eq(tables.mcpGatewayUpstreams.transport, "builtin")))
          .limit(1),
      );
      if (builtin) {
        await db
          .insert(tables.mcpGatewayBindings)
          .values({
            gatewayId: id,
            upstreamId: builtin.id,
            enabled: true,
            toolPrefix: "",
            createdAt: now,
          })
          .onConflictDoNothing();
      }
    }

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.created",
      resourceType: "mcp_gateway",
      resourceId: id,
      metadata: { name, slug, default_policy: defaultPolicy },
    });

    const created = firstRow(
      await db.select().from(tables.mcpGateways).where(eq(tables.mcpGateways.id, id)).limit(1),
    )!;
    return this.toSafeGatewayDto(created);
  }

  async updateGateway(userId: string, gatewayId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.mcpGateways)
        .where(and(eq(tables.mcpGateways.id, gatewayId), eq(tables.mcpGateways.userId, userId)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("MCP Gateway not found");

    const name = body.name !== undefined ? String(body.name).trim().slice(0, 80) : existing.name;
    if (!name) throw new BadRequestException("Gateway name cannot be empty");
    const description =
      body.description !== undefined
        ? String(body.description).trim().slice(0, 400)
        : existing.description;
    const defaultPolicy =
      body.default_policy !== undefined
        ? normalizeDefaultPolicy(body.default_policy)
        : (existing.defaultPolicy as GatewayDefaultPolicy);
    const includeBuiltinTools =
      body.include_builtin_tools !== undefined
        ? Boolean(body.include_builtin_tools)
        : existing.includeBuiltinTools;
    const rateLimitPerMin =
      body.rate_limit_per_min !== undefined
        ? clampRateLimit(body.rate_limit_per_min, existing.rateLimitPerMin)
        : existing.rateLimitPerMin;
    const enabled = body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled;
    const firewallConfig: GatewayFirewallConfigRecord =
      body.firewall_config !== undefined
        ? normalizeFirewallConfig(body.firewall_config)
        : normalizeFirewallConfig(existing.firewallConfig);

    const now = new Date().toISOString();
    await db
      .update(tables.mcpGateways)
      .set({
        name,
        description,
        defaultPolicy,
        includeBuiltinTools,
        rateLimitPerMin,
        enabled,
        firewallConfig,
        updatedAt: now,
      })
      .where(eq(tables.mcpGateways.id, gatewayId));

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.updated",
      resourceType: "mcp_gateway",
      resourceId: gatewayId,
      metadata: {
        name,
        default_policy: defaultPolicy,
        enabled,
        firewall_enabled: firewallConfig.enabled,
      },
    });

    const updated = firstRow(
      await db.select().from(tables.mcpGateways).where(eq(tables.mcpGateways.id, gatewayId)).limit(1),
    )!;
    return this.toSafeGatewayDto(updated);
  }

  async deleteGateway(userId: string, gatewayId: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.mcpGateways)
        .where(and(eq(tables.mcpGateways.id, gatewayId), eq(tables.mcpGateways.userId, userId)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("MCP Gateway not found");

    const all = await db
      .select({ id: tables.mcpGateways.id })
      .from(tables.mcpGateways)
      .where(eq(tables.mcpGateways.userId, userId));
    if (all.length <= 1) {
      throw new BadRequestException("Cannot delete your only MCP Gateway");
    }

    await db.delete(tables.mcpGateways).where(eq(tables.mcpGateways.id, gatewayId));
    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.deleted",
      resourceType: "mcp_gateway",
      resourceId: gatewayId,
      metadata: { name: existing.name, slug: existing.slug },
    });
    return { deleted: true, id: gatewayId };
  }

  async createUpstream(userId: string, body: Record<string, unknown>) {
    await this.ensureDefaultGateway(userId);
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 80) {
      throw new BadRequestException("Upstream server name is required (1-80 chars)");
    }
    const slug = normalizeGatewaySlug(
      String(body.slug ?? name),
      `srv-${crypto.randomBytes(2).toString("hex")}`,
    );
    const description = String(body.description ?? "").trim().slice(0, 400);
    const transport = normalizeTransport(body.transport ?? "streamable_http");
    if (transport !== "builtin") {
      await this.quota.assertCanAddUpstream(userId);
    }
    const authType = normalizeAuthType(body.auth_type ?? "none");
    const enabled = body.enabled !== false;

    const { db, tables } = getAsyncDb();
    const duplicate = firstRow(
      await db
        .select({ id: tables.mcpGatewayUpstreams.id })
        .from(tables.mcpGatewayUpstreams)
        .where(and(eq(tables.mcpGatewayUpstreams.userId, userId), eq(tables.mcpGatewayUpstreams.slug, slug)))
        .limit(1),
    );
    if (duplicate) {
      throw new ConflictException(`Upstream slug "${slug}" already exists`);
    }

    let endpointUrl = "";
    let localServerId: string | null = null;
    let initialTools: GatewayDiscoveredToolRecord[] = [];
    let healthStatus = "unknown";

    if (transport === "streamable_http" || transport === "openapi") {
      try {
        endpointUrl = validateUpstreamEndpointUrl(String(body.endpoint_url ?? ""));
      } catch (err) {
        throw new BadRequestException(err instanceof Error ? err.message : "Invalid endpoint URL");
      }
      if (transport === "openapi" && Array.isArray(body.discovered_tools)) {
        initialTools = body.discovered_tools as GatewayDiscoveredToolRecord[];
        healthStatus = initialTools.length > 0 ? "healthy" : "unknown";
      } else if (transport === "openapi" && body.openapi_spec) {
        try {
          const parsed = parseOpenApiSpecToTools(body.openapi_spec, endpointUrl);
          initialTools = parsed.tools;
          healthStatus = "healthy";
        } catch (err) {
          throw new BadRequestException(err instanceof Error ? err.message : "Invalid OpenAPI spec");
        }
      }
    } else if (transport === "local_stdio") {
      localServerId = String(body.local_server_id ?? "").trim() || null;
      if (!localServerId) {
        throw new BadRequestException("local_server_id is required for local_stdio upstream");
      }
      const localSrv = firstRow(
        await db
          .select()
          .from(tables.localMcpServers)
          .where(and(eq(tables.localMcpServers.id, localServerId), eq(tables.localMcpServers.ownerUserId, userId)))
          .limit(1),
      );
      if (!localSrv) {
        throw new NotFoundException("Local MCP server not found");
      }
      const toolRows = await db
        .select()
        .from(tables.localMcpServerTools)
        .where(eq(tables.localMcpServerTools.serverId, localServerId));
      initialTools = toolRows.map((t) => ({
        name: t.toolName,
        title: t.toolName,
        description: t.toolDescription,
        readOnly: false,
        requiredScope: "exec" as const,
        inputSchema: t.inputSchema ?? { type: "object", properties: {} },
      }));
      healthStatus = localSrv.enabled ? "healthy" : "disabled";
    } else {
      initialTools = this.builtinMcp.listBuiltinToolsSummary().map((t) => ({
        name: t.name,
        title: t.title,
        description: t.description,
        readOnly: t.readOnly,
        requiredScope: t.requiredScope,
        inputSchema: t.inputSchema,
      }));
      healthStatus = "healthy";
    }

    const authHeaderName =
      authType === "bearer"
        ? "Authorization"
        : authType === "api_key"
          ? String(body.auth_header_name ?? "X-API-Key").trim().slice(0, 64) || "X-API-Key"
          : String(body.auth_header_name ?? "").trim().slice(0, 64);

    const credentialsCiphertext = this.encryptUpstreamCredentials(authType, body);

    const rateLimitPerMin = clampRateLimit(body.rate_limit_per_min, 60);
    const circuitBreakerThreshold = clampCircuitThreshold(body.circuit_breaker_threshold, 5);
    const initialResources = transport === "builtin" ? BUILTIN_RESOURCES : [];

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await db.insert(tables.mcpGatewayUpstreams).values({
      id,
      userId,
      name,
      slug,
      description,
      transport,
      endpointUrl,
      localServerId,
      authType,
      authHeaderName,
      credentialsCiphertext,
      enabled,
      healthStatus,
      lastError: "",
      lastSyncedAt: initialTools.length > 0 ? now : null,
      rateLimitPerMin,
      circuitBreakerThreshold,
      consecutiveFailures: 0,
      circuitState: "closed",
      circuitOpenedAt: null,
      discoveredTools: initialTools,
      discoveredResources: initialResources,
      createdAt: now,
      updatedAt: now,
    });

    const gatewayId = String(body.gateway_id ?? "").trim();
    if (gatewayId) {
      const gw = firstRow(
        await db
          .select({ id: tables.mcpGateways.id })
          .from(tables.mcpGateways)
          .where(and(eq(tables.mcpGateways.id, gatewayId), eq(tables.mcpGateways.userId, userId)))
          .limit(1),
      );
      if (gw) {
        await db
          .insert(tables.mcpGatewayBindings)
          .values({
            gatewayId: gw.id,
            upstreamId: id,
            enabled: true,
            toolPrefix: "",
            createdAt: now,
          })
          .onConflictDoNothing();
      }
    }

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.upstream_created",
      resourceType: "mcp_gateway_upstream",
      resourceId: id,
      metadata: { name, slug, transport, auth_type: authType },
    });

    const created = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(eq(tables.mcpGatewayUpstreams.id, id))
        .limit(1),
    )!;
    return this.toSafeUpstreamDto(created);
  }

  async updateUpstream(userId: string, upstreamId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(and(eq(tables.mcpGatewayUpstreams.id, upstreamId), eq(tables.mcpGatewayUpstreams.userId, userId)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Upstream MCP server not found");

    const name = body.name !== undefined ? String(body.name).trim().slice(0, 80) : existing.name;
    if (!name) throw new BadRequestException("Upstream server name cannot be empty");
    const description =
      body.description !== undefined
        ? String(body.description).trim().slice(0, 400)
        : existing.description;
    const enabled = body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled;
    const rateLimitPerMin =
      body.rate_limit_per_min !== undefined
        ? clampRateLimit(body.rate_limit_per_min, existing.rateLimitPerMin)
        : existing.rateLimitPerMin;
    const circuitBreakerThreshold =
      body.circuit_breaker_threshold !== undefined
        ? clampCircuitThreshold(body.circuit_breaker_threshold, existing.circuitBreakerThreshold)
        : existing.circuitBreakerThreshold;

    let endpointUrl = existing.endpointUrl;
    if (existing.transport === "streamable_http" && body.endpoint_url !== undefined) {
      try {
        endpointUrl = validateUpstreamEndpointUrl(String(body.endpoint_url));
      } catch (err) {
        throw new BadRequestException(err instanceof Error ? err.message : "Invalid endpoint URL");
      }
    }

    const authType =
      body.auth_type !== undefined ? normalizeAuthType(body.auth_type) : (existing.authType as UpstreamAuthType);
    const authHeaderName =
      body.auth_header_name !== undefined
        ? String(body.auth_header_name).trim().slice(0, 64)
        : existing.authHeaderName;

    let credentialsCiphertext = existing.credentialsCiphertext;
    if (authType === "none" || body.clear_credentials === true) {
      credentialsCiphertext = "";
    } else if (body.auth_token !== undefined || body.custom_headers !== undefined) {
      credentialsCiphertext = this.encryptUpstreamCredentials(authType, body, existing.credentialsCiphertext);
    }

    const now = new Date().toISOString();
    await db
      .update(tables.mcpGatewayUpstreams)
      .set({
        name,
        description,
        endpointUrl,
        authType,
        authHeaderName,
        credentialsCiphertext,
        enabled,
        rateLimitPerMin,
        circuitBreakerThreshold,
        updatedAt: now,
      })
      .where(eq(tables.mcpGatewayUpstreams.id, upstreamId));

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.upstream_updated",
      resourceType: "mcp_gateway_upstream",
      resourceId: upstreamId,
      metadata: { name, enabled, auth_type: authType },
    });

    const updated = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(eq(tables.mcpGatewayUpstreams.id, upstreamId))
        .limit(1),
    )!;
    return this.toSafeUpstreamDto(updated);
  }

  async resetUpstreamCircuit(userId: string, upstreamId: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(and(eq(tables.mcpGatewayUpstreams.id, upstreamId), eq(tables.mcpGatewayUpstreams.userId, userId)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Upstream MCP server not found");

    const now = new Date().toISOString();
    await db
      .update(tables.mcpGatewayUpstreams)
      .set({
        circuitState: "closed",
        consecutiveFailures: 0,
        circuitOpenedAt: null,
        healthStatus: existing.transport === "builtin" ? "healthy" : existing.lastSyncedAt ? "healthy" : "unknown",
        lastError: "",
        updatedAt: now,
      })
      .where(eq(tables.mcpGatewayUpstreams.id, upstreamId));

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.upstream_circuit_reset",
      resourceType: "mcp_gateway_upstream",
      resourceId: upstreamId,
      metadata: { name: existing.name },
    });

    const updated = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(eq(tables.mcpGatewayUpstreams.id, upstreamId))
        .limit(1),
    )!;
    return this.toSafeUpstreamDto(updated);
  }

  async deleteUpstream(userId: string, upstreamId: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(and(eq(tables.mcpGatewayUpstreams.id, upstreamId), eq(tables.mcpGatewayUpstreams.userId, userId)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Upstream MCP server not found");
    if (existing.transport === "builtin") {
      throw new BadRequestException("Cannot delete the built-in Momken Core upstream; disable or unbind it instead");
    }

    await db.delete(tables.mcpGatewayUpstreams).where(eq(tables.mcpGatewayUpstreams.id, upstreamId));
    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.upstream_deleted",
      resourceType: "mcp_gateway_upstream",
      resourceId: upstreamId,
      metadata: { name: existing.name, slug: existing.slug },
    });
    return { deleted: true, id: upstreamId };
  }

  async setUpstreamBinding(
    userId: string,
    gatewayId: string,
    upstreamId: string,
    body: Record<string, unknown>,
  ) {
    const { db, tables } = getAsyncDb();
    const gw = firstRow(
      await db
        .select()
        .from(tables.mcpGateways)
        .where(and(eq(tables.mcpGateways.id, gatewayId), eq(tables.mcpGateways.userId, userId)))
        .limit(1),
    );
    if (!gw) throw new NotFoundException("Gateway not found");

    const up = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(and(eq(tables.mcpGatewayUpstreams.id, upstreamId), eq(tables.mcpGatewayUpstreams.userId, userId)))
        .limit(1),
    );
    if (!up) throw new NotFoundException("Upstream server not found");

    const enabled = body.enabled !== false;
    const toolPrefix = body.tool_prefix
      ? normalizeGatewaySlug(String(body.tool_prefix), up.slug)
      : "";
    const now = new Date().toISOString();

    if (body.unbound === true) {
      await db
        .delete(tables.mcpGatewayBindings)
        .where(
          and(
            eq(tables.mcpGatewayBindings.gatewayId, gatewayId),
            eq(tables.mcpGatewayBindings.upstreamId, upstreamId),
          ),
        );
      return { gateway_id: gatewayId, upstream_id: upstreamId, bound: false, enabled: false };
    }

    await db
      .insert(tables.mcpGatewayBindings)
      .values({
        gatewayId,
        upstreamId,
        enabled,
        toolPrefix,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [tables.mcpGatewayBindings.gatewayId, tables.mcpGatewayBindings.upstreamId],
        set: { enabled, toolPrefix },
      });

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.binding_updated",
      resourceType: "mcp_gateway",
      resourceId: gatewayId,
      metadata: { upstream_id: upstreamId, upstream_slug: up.slug, enabled },
    });

    return {
      gateway_id: gatewayId,
      upstream_id: upstreamId,
      bound: true,
      enabled,
      tool_prefix: toolPrefix || up.slug,
    };
  }

  async syncUpstreamTools(userId: string, upstreamId: string) {
    const { db, tables } = getAsyncDb();
    const upstream = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(and(eq(tables.mcpGatewayUpstreams.id, upstreamId), eq(tables.mcpGatewayUpstreams.userId, userId)))
        .limit(1),
    );
    if (!upstream) throw new NotFoundException("Upstream MCP server not found");

    const now = new Date().toISOString();
    let tools: GatewayDiscoveredToolRecord[] = [];
    let resources: GatewayDiscoveredResourceRecord[] = [];

    try {
      if (upstream.transport === "builtin") {
        tools = this.builtinMcp.listBuiltinToolsSummary().map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          readOnly: t.readOnly,
          requiredScope: t.requiredScope,
          inputSchema: t.inputSchema,
        }));
        resources = BUILTIN_RESOURCES;
      } else if (upstream.transport === "local_stdio") {
        if (!upstream.localServerId) {
          throw new Error("Local MCP server reference missing");
        }
        const srv = firstRow(
          await db
            .select()
            .from(tables.localMcpServers)
            .where(
              and(
                eq(tables.localMcpServers.id, upstream.localServerId),
                eq(tables.localMcpServers.ownerUserId, userId),
              ),
            )
            .limit(1),
        );
        if (!srv) {
          throw new Error("Referenced local MCP server no longer exists");
        }
        const rows = await db
          .select()
          .from(tables.localMcpServerTools)
          .where(eq(tables.localMcpServerTools.serverId, srv.id));
        tools = rows.map((r) => ({
          name: r.toolName,
          title: r.toolName,
          description: r.toolDescription,
          readOnly: false,
          requiredScope: "exec" as const,
          inputSchema: r.inputSchema ?? { type: "object", properties: {} },
        }));
      } else if (upstream.transport === "openapi") {
        tools = Array.isArray(upstream.discoveredTools) ? upstream.discoveredTools : [];
        resources = Array.isArray(upstream.discoveredResources) ? upstream.discoveredResources : [];
        await assertSafeUpstreamTarget(upstream.endpointUrl);
      } else {
        const result = await this.invokeRemoteHttpUpstream(upstream, "tools/list", {});
        const rawList = Array.isArray((result as { tools?: unknown[] })?.tools)
          ? ((result as { tools: Array<Record<string, unknown>> }).tools ?? [])
          : [];
        tools = rawList
          .filter((item) => typeof item?.name === "string" && String(item.name).trim())
          .map((item) => {
            const ann =
              item.annotations && typeof item.annotations === "object"
                ? (item.annotations as Record<string, unknown>)
                : {};
            const readOnly = Boolean(ann.readOnlyHint);
            return {
              name: String(item.name).trim(),
              title: typeof item.title === "string" ? item.title : String(item.name),
              description: typeof item.description === "string" ? item.description : "",
              readOnly,
              requiredScope: (readOnly ? "read" : "write") as GatewayScope,
              inputSchema:
                item.inputSchema && typeof item.inputSchema === "object"
                  ? (item.inputSchema as Record<string, unknown>)
                  : { type: "object", properties: {} },
            };
          });

        try {
          const resResult = await this.invokeRemoteHttpUpstream(upstream, "resources/list", {});
          const rawResources = Array.isArray((resResult as { resources?: unknown[] })?.resources)
            ? ((resResult as { resources: Array<Record<string, unknown>> }).resources ?? [])
            : [];
          resources = rawResources
            .filter((item) => typeof item?.uri === "string" && String(item.uri).trim())
            .map((item) => ({
              uri: String(item.uri).trim(),
              name: typeof item.name === "string" ? item.name : String(item.uri),
              description: typeof item.description === "string" ? item.description : "",
              mimeType: typeof item.mimeType === "string" ? item.mimeType : "text/plain",
            }));
        } catch {
          // Optional MCP capability; keep previously discovered or empty list if unsupported
          resources = Array.isArray(upstream.discoveredResources) ? upstream.discoveredResources : [];
        }
      }

      await db
        .update(tables.mcpGatewayUpstreams)
        .set({
          discoveredTools: tools,
          discoveredResources: resources,
          healthStatus: "healthy",
          lastError: "",
          lastSyncedAt: now,
          consecutiveFailures: 0,
          circuitState: "closed",
          circuitOpenedAt: null,
          updatedAt: now,
        })
        .where(eq(tables.mcpGatewayUpstreams.id, upstreamId));

      await recordAuditEvent({
        userId,
        actorType: "user",
        action: "mcp.gateway.upstream_synced",
        resourceType: "mcp_gateway_upstream",
        resourceId: upstreamId,
        metadata: { name: upstream.name, tool_count: tools.length, resource_count: resources.length },
      });

      const updated = firstRow(
        await db
          .select()
          .from(tables.mcpGatewayUpstreams)
          .where(eq(tables.mcpGatewayUpstreams.id, upstreamId))
          .limit(1),
      )!;
      return this.toSafeUpstreamDto(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to sync upstream MCP tools";
      await db
        .update(tables.mcpGatewayUpstreams)
        .set({
          healthStatus: "error",
          lastError: msg.slice(0, 400),
          updatedAt: now,
        })
        .where(eq(tables.mcpGatewayUpstreams.id, upstreamId));
      throw new BadRequestException(msg);
    }
  }

  async createPolicy(userId: string, gatewayId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const gw = firstRow(
      await db
        .select()
        .from(tables.mcpGateways)
        .where(and(eq(tables.mcpGateways.id, gatewayId), eq(tables.mcpGateways.userId, userId)))
        .limit(1),
    );
    if (!gw) throw new NotFoundException("MCP Gateway not found");

    const name = String(body.name ?? "").trim();
    if (!name || name.length > 100) {
      throw new BadRequestException("Policy name is required (1-100 chars)");
    }

    const upstreamIdRaw = String(body.upstream_id ?? "").trim();
    let upstreamId: string | null = null;
    if (upstreamIdRaw && upstreamIdRaw !== "*") {
      const up = firstRow(
        await db
          .select({ id: tables.mcpGatewayUpstreams.id })
          .from(tables.mcpGatewayUpstreams)
          .where(and(eq(tables.mcpGatewayUpstreams.id, upstreamIdRaw), eq(tables.mcpGatewayUpstreams.userId, userId)))
          .limit(1),
      );
      if (!up) throw new NotFoundException("Referenced upstream server not found");
      upstreamId = up.id;
    }

    const clientTarget = normalizeClientTarget(body.client_target);
    const toolPattern = String(body.tool_pattern ?? "*").trim().slice(0, 120) || "*";
    const effect = normalizeDefaultPolicy(body.effect ?? "deny") as GatewayPolicyEffect;
    const priorityNum = Number(body.priority);
    const priority = Number.isFinite(priorityNum)
      ? Math.min(Math.max(Math.round(priorityNum), 1), 10000)
      : 100;
    const readOnlyOnly = Boolean(body.read_only_only);
    const maxArgsRaw = Number(body.max_args_bytes);
    const maxArgsBytes =
      Number.isFinite(maxArgsRaw) && maxArgsRaw > 0 ? Math.min(Math.round(maxArgsRaw), 1048576) : null;
    const enabled = body.enabled !== false;

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.insert(tables.mcpGatewayPolicies).values({
      id,
      gatewayId,
      userId,
      name,
      clientTarget,
      upstreamId,
      toolPattern,
      effect,
      priority,
      enabled,
      readOnlyOnly,
      maxArgsBytes,
      createdAt: now,
      updatedAt: now,
    });

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.policy_created",
      resourceType: "mcp_gateway_policy",
      resourceId: id,
      metadata: { gateway_id: gatewayId, name, client_target: clientTarget, effect, tool_pattern: toolPattern, priority },
    });

    const row = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayPolicies)
        .where(eq(tables.mcpGatewayPolicies.id, id))
        .limit(1),
    )!;
    return {
      id: row.id,
      gateway_id: row.gatewayId,
      name: row.name,
      client_target: row.clientTarget || "*",
      upstream_id: row.upstreamId,
      tool_pattern: row.toolPattern,
      effect: row.effect,
      priority: row.priority,
      enabled: row.enabled,
      read_only_only: row.readOnlyOnly,
      max_args_bytes: row.maxArgsBytes,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    };
  }

  async updatePolicy(userId: string, policyId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayPolicies)
        .where(and(eq(tables.mcpGatewayPolicies.id, policyId), eq(tables.mcpGatewayPolicies.userId, userId)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Gateway policy not found");

    const name = body.name !== undefined ? String(body.name).trim().slice(0, 100) : existing.name;
    if (!name) throw new BadRequestException("Policy name cannot be empty");

    let upstreamId = existing.upstreamId;
    if (body.upstream_id !== undefined) {
      const rawUp = String(body.upstream_id ?? "").trim();
      if (!rawUp || rawUp === "*") {
        upstreamId = null;
      } else {
        const up = firstRow(
          await db
            .select({ id: tables.mcpGatewayUpstreams.id })
            .from(tables.mcpGatewayUpstreams)
            .where(and(eq(tables.mcpGatewayUpstreams.id, rawUp), eq(tables.mcpGatewayUpstreams.userId, userId)))
            .limit(1),
        );
        if (!up) throw new NotFoundException("Referenced upstream server not found");
        upstreamId = up.id;
      }
    }

    const clientTarget =
      body.client_target !== undefined
        ? normalizeClientTarget(body.client_target)
        : existing.clientTarget || "*";
    const toolPattern =
      body.tool_pattern !== undefined
        ? String(body.tool_pattern).trim().slice(0, 120) || "*"
        : existing.toolPattern;
    const effect =
      body.effect !== undefined
        ? (normalizeDefaultPolicy(body.effect) as GatewayPolicyEffect)
        : (existing.effect as GatewayPolicyEffect);
    const priority =
      body.priority !== undefined
        ? Math.min(Math.max(Math.round(Number(body.priority) || existing.priority), 1), 10000)
        : existing.priority;
    const enabled = body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled;
    const readOnlyOnly =
      body.read_only_only !== undefined ? Boolean(body.read_only_only) : existing.readOnlyOnly;

    let maxArgsBytes = existing.maxArgsBytes;
    if (body.max_args_bytes !== undefined) {
      const n = Number(body.max_args_bytes);
      maxArgsBytes = Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 1048576) : null;
    }

    const now = new Date().toISOString();
    await db
      .update(tables.mcpGatewayPolicies)
      .set({
        name,
        clientTarget,
        upstreamId,
        toolPattern,
        effect,
        priority,
        enabled,
        readOnlyOnly,
        maxArgsBytes,
        updatedAt: now,
      })
      .where(eq(tables.mcpGatewayPolicies.id, policyId));

    const updated = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayPolicies)
        .where(eq(tables.mcpGatewayPolicies.id, policyId))
        .limit(1),
    )!;
    return {
      id: updated.id,
      gateway_id: updated.gatewayId,
      name: updated.name,
      client_target: updated.clientTarget || "*",
      upstream_id: updated.upstreamId,
      tool_pattern: updated.toolPattern,
      effect: updated.effect,
      priority: updated.priority,
      enabled: updated.enabled,
      read_only_only: updated.readOnlyOnly,
      max_args_bytes: updated.maxArgsBytes,
      created_at: updated.createdAt,
      updated_at: updated.updatedAt,
    };
  }

  async deletePolicy(userId: string, policyId: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayPolicies)
        .where(and(eq(tables.mcpGatewayPolicies.id, policyId), eq(tables.mcpGatewayPolicies.userId, userId)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Gateway policy not found");
    await db.delete(tables.mcpGatewayPolicies).where(eq(tables.mcpGatewayPolicies.id, policyId));
    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.policy_deleted",
      resourceType: "mcp_gateway_policy",
      resourceId: policyId,
      metadata: { gateway_id: existing.gatewayId, name: existing.name },
    });
    return { deleted: true, id: policyId };
  }

  async createGatewayKey(userId: string, gatewayId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const gw = firstRow(
      await db
        .select()
        .from(tables.mcpGateways)
        .where(and(eq(tables.mcpGateways.id, gatewayId), eq(tables.mcpGateways.userId, userId)))
        .limit(1),
    );
    if (!gw) throw new NotFoundException("MCP Gateway not found");

    const name = String(body.name ?? "").trim();
    if (!name || name.length > 80) {
      throw new BadRequestException("Gateway key name is required (1-80 chars)");
    }

    const scopes = normalizeScopeList(body.scopes);
    const rateLimitPerMin =
      body.rate_limit_per_min !== undefined && body.rate_limit_per_min !== null && body.rate_limit_per_min !== ""
        ? clampRateLimit(body.rate_limit_per_min, gw.rateLimitPerMin)
        : null;

    let expiresAt: string | null = null;
    if (body.expires_in_days !== undefined && body.expires_in_days !== null && body.expires_in_days !== "") {
      const days = Math.min(Math.max(Math.round(Number(body.expires_in_days)), 1), 3650);
      if (Number.isFinite(days)) {
        expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      }
    }

    const rawSecret = randomToken("mgw_", 30);
    const keyHash = sha256Hex(rawSecret);
    const keyPrefix = `${rawSecret.slice(0, 12)}…`;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await db.insert(tables.mcpGatewayKeys).values({
      id,
      gatewayId,
      userId,
      name,
      keyPrefix,
      keyHash,
      scopes,
      rateLimitPerMin,
      lastUsedAt: null,
      expiresAt,
      revokedAt: null,
      createdAt: now,
    });

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.key_created",
      resourceType: "mcp_gateway_key",
      resourceId: id,
      metadata: { gateway_id: gatewayId, name, scopes },
    });

    const created = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayKeys)
        .where(eq(tables.mcpGatewayKeys.id, id))
        .limit(1),
    )!;
    return {
      ...this.toSafeKeyDto(created),
      key: rawSecret,
    };
  }

  async revokeGatewayKey(userId: string, keyId: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.mcpGatewayKeys)
        .where(and(eq(tables.mcpGatewayKeys.id, keyId), eq(tables.mcpGatewayKeys.userId, userId)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Gateway key not found");

    const now = new Date().toISOString();
    await db
      .update(tables.mcpGatewayKeys)
      .set({ revokedAt: now })
      .where(eq(tables.mcpGatewayKeys.id, keyId));

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: "mcp.gateway.key_revoked",
      resourceType: "mcp_gateway_key",
      resourceId: keyId,
      metadata: { gateway_id: existing.gatewayId, name: existing.name },
    });
    return { id: keyId, revoked_at: now };
  }

  async decideApproval(userId: string, approvalId: string, decision: "approved" | "rejected", note = "") {
    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();

    await db
      .update(tables.mcpGatewayApprovals)
      .set({ status: "expired" })
      .where(
        and(
          eq(tables.mcpGatewayApprovals.id, approvalId),
          eq(tables.mcpGatewayApprovals.userId, userId),
          eq(tables.mcpGatewayApprovals.status, "pending"),
          lte(tables.mcpGatewayApprovals.expiresAt, now),
        ),
      );

    const upd = await db
      .update(tables.mcpGatewayApprovals)
      .set({ status: decision, decidedAt: now, decisionNote: note.slice(0, 200) })
      .where(
        and(
          eq(tables.mcpGatewayApprovals.id, approvalId),
          eq(tables.mcpGatewayApprovals.userId, userId),
          eq(tables.mcpGatewayApprovals.status, "pending"),
          gt(tables.mcpGatewayApprovals.expiresAt, now),
        ),
      )
      .returning({ id: tables.mcpGatewayApprovals.id });

    if (upd.length !== 1) {
      throw new BadRequestException("Gateway approval request is expired or already decided");
    }

    await recordAuditEvent({
      userId,
      actorType: "user",
      action: `mcp.gateway.approval_${decision}`,
      resourceType: "mcp_gateway_approval",
      resourceId: approvalId,
      metadata: { decision, note: note.slice(0, 120) },
    });
    return { id: approvalId, status: decision };
  }

  async listAuditLogs(
    userId: string,
    filters: {
      gatewayId?: string;
      status?: string;
      verdict?: string;
      upstreamId?: string;
      q?: string;
      limit?: number;
    },
  ) {
    const { db, tables } = getAsyncDb();
    const limit = Math.min(Math.max(filters.limit ?? 150, 10), 500);
    const rows = await db
      .select()
      .from(tables.mcpGatewayAuditLogs)
      .where(eq(tables.mcpGatewayAuditLogs.userId, userId))
      .orderBy(desc(tables.mcpGatewayAuditLogs.id))
      .limit(500);

    const qLower = (filters.q ?? "").trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (filters.gatewayId && filters.gatewayId !== "all" && row.gatewayId !== filters.gatewayId) {
        return false;
      }
      if (filters.status && filters.status !== "all" && row.status !== filters.status) {
        return false;
      }
      if (filters.verdict && filters.verdict !== "all" && row.verdict !== filters.verdict) {
        return false;
      }
      if (filters.upstreamId && filters.upstreamId !== "all" && row.upstreamId !== filters.upstreamId) {
        return false;
      }
      if (qLower) {
        const text = [
          row.traceId,
          row.namespacedTool,
          row.upstreamName,
          row.actorLabel,
          row.method,
          row.matchedPolicyName,
          row.verdict,
          row.errorMessage,
        ]
          .join(" ")
          .toLowerCase();
        if (!text.includes(qLower)) return false;
      }
      return true;
    });

    return {
      items: filtered.slice(0, limit).map((r) => this.toSafeAuditDto(r)),
      total: filtered.length,
    };
  }

  async authenticateGatewayBearer(
    authHeader: string,
    gatewaySlug: string,
  ): Promise<{ gateway: typeof mcpGatewaysTable.$inferSelect; caller: ResolvedGatewayCaller } | null> {
    const parts = authHeader.trim().split(/\s+/);
    if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer") {
      return null;
    }
    const rawToken = parts[1];
    if (!rawToken || rawToken.length > 160) return null;

    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    const tokenHash = sha256Hex(rawToken);
    const cleanSlug = normalizeGatewaySlug(gatewaySlug || "default", "default");

    if (rawToken.startsWith("mgw_")) {
      const keyRow = firstRow(
        await db
          .select()
          .from(tables.mcpGatewayKeys)
          .where(
            and(
              eq(tables.mcpGatewayKeys.keyHash, tokenHash),
              isNull(tables.mcpGatewayKeys.revokedAt),
              or(isNull(tables.mcpGatewayKeys.expiresAt), gt(tables.mcpGatewayKeys.expiresAt, now)),
            ),
          )
          .limit(1),
      );
      if (!keyRow) return null;

      const gateway = firstRow(
        await db
          .select()
          .from(tables.mcpGateways)
          .where(eq(tables.mcpGateways.id, keyRow.gatewayId))
          .limit(1),
      );
      if (!gateway || (gatewaySlug && gateway.slug !== cleanSlug)) {
        return null;
      }

      await db
        .update(tables.mcpGatewayKeys)
        .set({ lastUsedAt: now })
        .where(eq(tables.mcpGatewayKeys.id, keyRow.id));

      return {
        gateway,
        caller: {
          userId: keyRow.userId,
          keyId: keyRow.id,
          oauthClientId: null,
          clientTargets: [`key:${keyRow.id}`],
          actorLabel: keyRow.name,
          scopes: normalizeScopeList(keyRow.scopes),
          rateLimitPerMin: keyRow.rateLimitPerMin ?? null,
        },
      };
    }

    if (rawToken.startsWith("mcp_")) {
      const mcpRow = firstRow(
        await db
          .select()
          .from(tables.mcpTokens)
          .where(
            and(
              eq(tables.mcpTokens.tokenHash, tokenHash),
              isNull(tables.mcpTokens.revokedAt),
              or(isNull(tables.mcpTokens.expiresAt), gt(tables.mcpTokens.expiresAt, now)),
            ),
          )
          .limit(1),
      );
      if (!mcpRow) return null;

      if (mcpRow.oauthClientId) {
        const activeGrant = firstRow(
          await db
            .select({ id: tables.oauthUserGrants.id })
            .from(tables.oauthUserGrants)
            .where(
              and(
                eq(tables.oauthUserGrants.userId, mcpRow.userId),
                eq(tables.oauthUserGrants.clientId, mcpRow.oauthClientId),
                isNull(tables.oauthUserGrants.revokedAt),
              ),
            )
            .limit(1),
        );
        if (!activeGrant) return null;
      }

      const gateway = firstRow(
        await db
          .select()
          .from(tables.mcpGateways)
          .where(and(eq(tables.mcpGateways.userId, mcpRow.userId), eq(tables.mcpGateways.slug, cleanSlug)))
          .limit(1),
      );
      if (!gateway) return null;

      await db
        .update(tables.mcpTokens)
        .set({ lastUsedAt: now })
        .where(eq(tables.mcpTokens.id, mcpRow.id));

      const oauthClient = mcpRow.oauthClientId
        ? firstRow(
            await db
              .select({ clientName: tables.oauthClients.clientName })
              .from(tables.oauthClients)
              .where(eq(tables.oauthClients.clientId, mcpRow.oauthClientId))
              .limit(1),
          )
        : null;

      return {
        gateway,
        caller: {
          userId: mcpRow.userId,
          keyId: null,
          oauthClientId: mcpRow.oauthClientId ?? null,
          clientTargets: [mcpRow.oauthClientId ? `oauth:${mcpRow.oauthClientId}` : `mcp:${mcpRow.id}`],
          actorLabel: oauthClient ? `oauth:${oauthClient.clientName}` : `mcp:${mcpRow.name}`,
          scopes: normalizeScopeList(mcpRow.scopes),
          rateLimitPerMin: null,
        },
      };
    }

    return null;
  }

  async simulateGatewayRpc(
    userId: string,
    gatewayId: string,
    body: Record<string, unknown>,
    origin: string,
  ): Promise<{ httpStatus: number; payload: Record<string, unknown> | null }> {
    const { db, tables } = getAsyncDb();
    const gateway = firstRow(
      await db
        .select()
        .from(tables.mcpGateways)
        .where(and(eq(tables.mcpGateways.id, gatewayId), eq(tables.mcpGateways.userId, userId)))
        .limit(1),
    );
    if (!gateway) throw new NotFoundException("MCP Gateway not found");

    const scopes = normalizeScopeList(body.scopes ?? ["read", "write", "exec"]);
    const simClientTarget = normalizeClientTarget(body.client_target);
    const scopedUpstreamSlug = body.upstream_slug ? String(body.upstream_slug).trim() : undefined;
    const rpcBody =
      body.rpc && typeof body.rpc === "object"
        ? (body.rpc as Record<string, unknown>)
        : body;

    return this.executeGatewayRpc({
      gateway,
      caller: {
        userId,
        keyId: simClientTarget.startsWith("key:") ? simClientTarget.slice(4) : null,
        oauthClientId: simClientTarget.startsWith("oauth:") ? simClientTarget.slice(6) : null,
        clientTargets: simClientTarget !== "*" ? [simClientTarget] : [],
        actorLabel:
          simClientTarget !== "*" ? `Console Simulator (${simClientTarget})` : "Console Simulator",
        scopes,
        rateLimitPerMin: null,
      },
      rpcBody,
      origin,
      scopedUpstreamSlug,
    });
  }

  async testToolCall(
    userId: string,
    gatewayId: string,
    body: Record<string, unknown>,
    origin: string,
  ) {
    const toolName = String(body.tool_name ?? body.name ?? "").trim();
    if (!toolName) {
      throw new BadRequestException("tool_name is required");
    }
    const args =
      body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments)
        ? (body.arguments as Record<string, unknown>)
        : {};
    const scopes = normalizeScopeList(body.scopes ?? ["read", "write", "exec"]);
    const clientTarget = body.client_target ? normalizeClientTarget(body.client_target) : "*";
    const startMs = Date.now();
    const outcome = await this.simulateGatewayRpc(
      userId,
      gatewayId,
      {
        scopes,
        client_target: clientTarget,
        rpc: {
          jsonrpc: "2.0",
          id: `test_${Date.now()}`,
          method: "tools/call",
          params: { name: toolName, arguments: args },
        },
      },
      origin,
    );
    const latencyMs = Date.now() - startMs;
    const { db, tables } = getAsyncDb();
    const latestAudit = firstRow(
      await db
        .select({
          traceId: tables.mcpGatewayAuditLogs.traceId,
          verdict: tables.mcpGatewayAuditLogs.verdict,
          policyDecision: tables.mcpGatewayAuditLogs.policyDecision,
          status: tables.mcpGatewayAuditLogs.status,
        })
        .from(tables.mcpGatewayAuditLogs)
        .where(
          and(
            eq(tables.mcpGatewayAuditLogs.gatewayId, gatewayId),
            eq(tables.mcpGatewayAuditLogs.userId, userId),
          ),
        )
        .orderBy(desc(tables.mcpGatewayAuditLogs.id))
        .limit(1),
    );

    return {
      http_status: outcome.httpStatus,
      latency_ms: latencyMs,
      tool_name: toolName,
      trace_id: latestAudit?.traceId ?? null,
      verdict: latestAudit?.verdict ?? (outcome.httpStatus < 400 ? "allowed" : "error"),
      policy_decision: latestAudit?.policyDecision ?? null,
      status: latestAudit?.status ?? null,
      payload: outcome.payload,
    };
  }

  async executeGatewayRpc(params: {
    gateway: typeof mcpGatewaysTable.$inferSelect;
    caller: ResolvedGatewayCaller;
    rpcBody: Record<string, unknown>;
    origin: string;
    scopedUpstreamSlug?: string;
  }): Promise<{
    httpStatus: number;
    payload: Record<string, unknown> | null;
    sessionId?: string;
  }> {
    const { gateway, caller, rpcBody, origin, scopedUpstreamSlug } = params;
    const id = (rpcBody?.id as string | number | null | undefined) ?? null;
    const method = String(rpcBody?.method ?? "").trim();
    const rpcParams = (rpcBody?.params && typeof rpcBody.params === "object"
      ? rpcBody.params
      : {}) as Record<string, unknown>;
    const traceId = `tr_${crypto.randomBytes(6).toString("hex")}`;

    if (!gateway.enabled) {
      throw new ForbiddenException(`MCP Gateway "${gateway.slug}" is currently disabled`);
    }

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return { httpStatus: 204, payload: null };
    }

    const fwConfig = normalizeFirewallConfig(gateway.firewallConfig);
    const userPlan = await this.quota.getUserPlan(caller.userId);
    const effectiveGatewayLimit = caller.rateLimitPerMin ?? gateway.rateLimitPerMin ?? 120;
    const limitPerMin = Math.min(effectiveGatewayLimit, userPlan.max_calls_per_min);
    const windowStartIso = new Date(Date.now() - 60_000).toISOString();
    const { db, tables } = getAsyncDb();

    // Distributed Redis fixed-window rate limiter with DB fallback
    const rlKey =
      caller.keyId && effectiveGatewayLimit <= userPlan.max_calls_per_min
        ? `momken:rl:gw:key:${caller.keyId}`
        : `momken:rl:gw:user:${caller.userId}`;
    const redis = getRedisClient();
    const rlRes = redis ? await redis.incrRateWindow(rlKey, 60_000) : null;

    let callerRateLimited = false;
    let recentCount = 0;
    if (rlRes !== null) {
      callerRateLimited = rlRes.count > limitPerMin;
      recentCount = Math.min(rlRes.count, limitPerMin);
    } else {
      const recentConditions = [
        eq(tables.mcpGatewayAuditLogs.userId, caller.userId),
        gte(tables.mcpGatewayAuditLogs.createdAt, windowStartIso),
      ];
      if (caller.keyId && effectiveGatewayLimit <= userPlan.max_calls_per_min) {
        recentConditions.push(eq(tables.mcpGatewayAuditLogs.keyId, caller.keyId));
      }
      recentCount = (
        await db
          .select({ id: tables.mcpGatewayAuditLogs.id })
          .from(tables.mcpGatewayAuditLogs)
          .where(and(...recentConditions))
      ).length;
      callerRateLimited = recentCount >= limitPerMin;
    }

    if (callerRateLimited) {
      const hitPlanLimit = userPlan.max_calls_per_min <= effectiveGatewayLimit;
      const errMsg = hitPlanLimit
        ? `Plan rate limit reached for ${userPlan.plan_name} (${recentCount}/${userPlan.max_calls_per_min} calls/min). Upgrade at /settings/billing.`
        : `Gateway rate limit exceeded (${limitPerMin} requests/min)`;
      await this.writeGatewayAudit({
        traceId,
        gatewayId: gateway.id,
        userId: caller.userId,
        keyId: caller.keyId,
        actorLabel: caller.actorLabel,
        method: method || "unknown",
        policyDecision: "deny",
        verdict: "rate_limited",
        status: "rate_limited",
        latencyMs: 0,
        errorMessage: errMsg,
      });
      return {
        httpStatus: 429,
        payload: {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32029,
            message: errMsg,
            data: hitPlanLimit
              ? { code: "PLAN_RATE_LIMIT_EXCEEDED", upgrade_url: "/settings/billing", plan_name: userPlan.plan_name, limit: userPlan.max_calls_per_min }
              : { code: "GATEWAY_RATE_LIMIT_EXCEEDED", limit: limitPerMin },
          },
        },
      };
    }

    const startMs = Date.now();
    const [allUpstreams, bindings] = await Promise.all([
      db
        .select()
        .from(tables.mcpGatewayUpstreams)
        .where(eq(tables.mcpGatewayUpstreams.userId, caller.userId)),
      db
        .select()
        .from(tables.mcpGatewayBindings)
        .where(eq(tables.mcpGatewayBindings.gatewayId, gateway.id)),
    ]);
    const bindingMap = new Map(bindings.map((b) => [b.upstreamId, b]));

    let upstreams = allUpstreams;
    let scopedUpstream: typeof mcpGatewayUpstreamsTable.$inferSelect | undefined;
    if (scopedUpstreamSlug) {
      const cleanUpSlug = normalizeGatewaySlug(scopedUpstreamSlug, "");
      scopedUpstream = allUpstreams.find((u) => {
        const b = bindingMap.get(u.id);
        const prefix = b?.toolPrefix || u.slug;
        return u.slug === cleanUpSlug || prefix === cleanUpSlug;
      });
      if (!scopedUpstream || !scopedUpstream.enabled) {
        return {
          httpStatus: 404,
          payload: {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32004,
              message: `Upstream MCP server "${scopedUpstreamSlug}" not found or disabled on gateway "${gateway.slug}"`,
            },
          },
        };
      }
      const binding = bindingMap.get(scopedUpstream.id);
      if (!binding || !binding.enabled) {
        return {
          httpStatus: 404,
          payload: {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32004,
              message: `Upstream MCP server "${scopedUpstreamSlug}" is not bound to gateway "${gateway.slug}"`,
            },
          },
        };
      }
      upstreams = [scopedUpstream];
    }

    if (method === "initialize") {
      const activeNames = upstreams
        .filter((u) => u.enabled && bindings.some((b) => b.upstreamId === u.id && b.enabled))
        .map((u) => u.slug);

      await this.writeGatewayAudit({
        traceId,
        gatewayId: gateway.id,
        userId: caller.userId,
        keyId: caller.keyId,
        actorLabel: caller.actorLabel,
        method: "initialize",
        upstreamId: scopedUpstream?.id ?? null,
        upstreamName: scopedUpstream?.name ?? "",
        policyDecision: "allow",
        verdict: "allowed",
        status: "success",
        latencyMs: Date.now() - startMs,
      });

      return {
        httpStatus: 200,
        sessionId: crypto.randomUUID(),
        payload: {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: {
              tools: { listChanged: true },
              resources: { listChanged: true },
              prompts: { listChanged: true },
            },
            serverInfo: {
              name: scopedUpstream
                ? `momken-gateway-${gateway.slug}-${scopedUpstream.slug}`
                : `momken-gateway-${gateway.slug}`,
              title: scopedUpstream ? `${gateway.name} (${scopedUpstream.name})` : gateway.name,
              version: "2.1.0",
            },
            instructions: scopedUpstream
              ? `Connected to Momken MCP Gateway virtual server "${scopedUpstream.slug}" on "${gateway.slug}". Policy guardrails and payload firewall active.`
              : `Connected to Momken MCP Gateway (${gateway.slug}) at /mcp. Active namespaces: ${activeNames.join(", ") || "none"}. Policies, payload firewall, and central tracing enforced.`,
          },
        },
      };
    }

    if (method === "ping") {
      return { httpStatus: 200, payload: { jsonrpc: "2.0", id, result: {} } };
    }

    if (method === "tools/list") {
      const catalog = this.buildGatewayToolCatalog(gateway, upstreams, bindings, Boolean(scopedUpstream));

      await this.writeGatewayAudit({
        traceId,
        gatewayId: gateway.id,
        userId: caller.userId,
        keyId: caller.keyId,
        actorLabel: caller.actorLabel,
        method: "tools/list",
        upstreamId: scopedUpstream?.id ?? null,
        upstreamName: scopedUpstream?.name ?? "",
        policyDecision: "allow",
        verdict: "allowed",
        status: "success",
        latencyMs: Date.now() - startMs,
        argsSummary: { tool_count: catalog.length, scoped_upstream: scopedUpstream?.slug ?? null },
      });

      return {
        httpStatus: 200,
        payload: {
          jsonrpc: "2.0",
          id,
          result: {
            tools: catalog.map((entry) => ({
              name: scopedUpstream ? entry.upstreamToolName : entry.namespacedTool,
              title: scopedUpstream
                ? (entry.toolDef.title ?? entry.toolDef.name)
                : `[${entry.upstream.name}] ${entry.toolDef.title ?? entry.toolDef.name}`,
              description: entry.toolDef.description ?? "",
              inputSchema: entry.toolDef.inputSchema ?? { type: "object", properties: {} },
              annotations: {
                readOnlyHint: Boolean(entry.toolDef.readOnly),
                destructiveHint: !entry.toolDef.readOnly,
                openWorldHint: !entry.toolDef.readOnly,
              },
              _meta: {
                gateway: gateway.slug,
                trace_id: traceId,
                upstream_id: entry.upstream.id,
                upstream_slug: entry.binding.toolPrefix || entry.upstream.slug,
                transport: entry.upstream.transport,
                required_scope: entry.toolDef.requiredScope ?? "read",
              },
            })),
          },
        },
      };
    }

    if (method === "resources/list") {
      const resourceCatalog = this.buildGatewayResourceCatalog(
        gateway,
        upstreams,
        bindings,
        Boolean(scopedUpstream),
      );

      await this.writeGatewayAudit({
        traceId,
        gatewayId: gateway.id,
        userId: caller.userId,
        keyId: caller.keyId,
        actorLabel: caller.actorLabel,
        method: "resources/list",
        upstreamId: scopedUpstream?.id ?? null,
        upstreamName: scopedUpstream?.name ?? "",
        policyDecision: "allow",
        verdict: "allowed",
        status: "success",
        latencyMs: Date.now() - startMs,
        argsSummary: { resource_count: resourceCatalog.length },
      });

      return {
        httpStatus: 200,
        payload: {
          jsonrpc: "2.0",
          id,
          result: {
            resources: resourceCatalog.map((r) => ({
              uri: scopedUpstream ? r.rawUri : r.namespacedUri,
              name: r.resourceDef.name,
              description: r.resourceDef.description ?? "",
              mimeType: r.resourceDef.mimeType ?? "application/json",
            })),
          },
        },
      };
    }

    if (method === "resources/read") {
      const requestedUri = String(rpcParams?.uri ?? "").trim();
      const route = this.resolveResourceRoute(
        gateway,
        upstreams,
        bindings,
        requestedUri,
        scopedUpstream,
      );
      if (!route) {
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "resources/read",
          namespacedTool: requestedUri,
          policyDecision: "deny",
          verdict: "blocked_policy",
          status: "error",
          latencyMs: Date.now() - startMs,
          errorMessage: `Unknown or unbound MCP resource "${requestedUri}"`,
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32602,
              message: `Unknown or unbound MCP resource "${requestedUri}"`,
            },
          },
        };
      }

      const fwResCheck = inspectOutboundArgumentsFirewall({ uri: requestedUri }, fwConfig);
      if (fwResCheck.blocked) {
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "resources/read",
          upstreamId: route.upstream.id,
          upstreamName: route.upstream.name,
          namespacedTool: route.namespacedUri,
          upstreamTool: route.rawUri,
          policyDecision: "deny",
          verdict: "blocked_firewall",
          firewallFlags: fwResCheck.flags,
          status: "denied",
          latencyMs: Date.now() - startMs,
          errorMessage: fwResCheck.reason,
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            error: { code: -32003, message: fwResCheck.reason },
          },
        };
      }

      try {
        const readResult = await this.dispatchResourceRead(route.upstream, route.rawUri, caller);
        const redacted = redactInboundPayloadFirewall(readResult, fwConfig);
        await this.recordUpstreamSuccess(route.upstream);
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "resources/read",
          upstreamId: route.upstream.id,
          upstreamName: route.upstream.name,
          namespacedTool: route.namespacedUri,
          upstreamTool: route.rawUri,
          policyDecision: "allow",
          verdict: "allowed",
          firewallFlags: redacted.flags,
          status: "success",
          latencyMs: Date.now() - startMs,
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: redacted.sanitized,
          },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to read upstream resource";
        await this.recordUpstreamFailure(route.upstream, msg);
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "resources/read",
          upstreamId: route.upstream.id,
          upstreamName: route.upstream.name,
          namespacedTool: route.namespacedUri,
          upstreamTool: route.rawUri,
          policyDecision: "allow",
          verdict: "upstream_error",
          status: "error",
          latencyMs: Date.now() - startMs,
          errorMessage: msg.slice(0, 400),
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: msg },
          },
        };
      }
    }

    if (method === "prompts/list") {
      await this.writeGatewayAudit({
        traceId,
        gatewayId: gateway.id,
        userId: caller.userId,
        keyId: caller.keyId,
        actorLabel: caller.actorLabel,
        method: "prompts/list",
        upstreamId: scopedUpstream?.id ?? null,
        upstreamName: scopedUpstream?.name ?? "",
        policyDecision: "allow",
        verdict: "allowed",
        status: "success",
        latencyMs: Date.now() - startMs,
        argsSummary: { prompt_count: ENHANCED_MCP_PROMPTS.length },
      });
      return {
        httpStatus: 200,
        payload: {
          jsonrpc: "2.0",
          id,
          result: { prompts: ENHANCED_MCP_PROMPTS },
        },
      };
    }

    if (method === "prompts/get") {
      const promptName = String(rpcParams?.name ?? "").trim();
      const promptArgs = (rpcParams?.arguments && typeof rpcParams.arguments === "object"
        ? rpcParams.arguments
        : {}) as Record<string, unknown>;
      const rendered = renderEnhancedPrompt(promptName, promptArgs);
      if (!rendered) {
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "prompts/get",
          namespacedTool: promptName,
          policyDecision: "deny",
          verdict: "blocked_policy",
          status: "error",
          latencyMs: Date.now() - startMs,
          errorMessage: `Unknown MCP prompt "${promptName}"`,
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown MCP prompt "${promptName}"` },
          },
        };
      }
      await this.writeGatewayAudit({
        traceId,
        gatewayId: gateway.id,
        userId: caller.userId,
        keyId: caller.keyId,
        actorLabel: caller.actorLabel,
        method: "prompts/get",
        namespacedTool: promptName,
        policyDecision: "allow",
        verdict: "allowed",
        status: "success",
        latencyMs: Date.now() - startMs,
      });
      return {
        httpStatus: 200,
        payload: { jsonrpc: "2.0", id, result: rendered },
      };
    }

    if (method === "tools/call") {
      const requestedName = String(rpcParams?.name ?? "").trim();
      const rawArgs = (rpcParams?.arguments && typeof rpcParams.arguments === "object"
        ? rpcParams.arguments
        : {}) as Record<string, unknown>;
      const meta = (rpcParams?._meta && typeof rpcParams._meta === "object"
        ? rpcParams._meta
        : {}) as Record<string, unknown>;

      const resolved = this.resolveToolRoute(
        gateway,
        upstreams,
        bindings,
        requestedName,
        scopedUpstream,
      );
      if (!resolved) {
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "tools/call",
          namespacedTool: requestedName,
          policyDecision: "deny",
          verdict: "blocked_policy",
          status: "error",
          latencyMs: Date.now() - startMs,
          argsSummary: redactGatewayArguments(rawArgs, 0, fwConfig.redactSecretsInAudit) as Record<string, unknown>,
          errorMessage: `Unknown or unbound gateway tool "${requestedName}"`,
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32602,
              message: `Unknown or unbound gateway tool "${requestedName}"`,
            },
          },
        };
      }

      const approvalId =
        typeof rawArgs.__approval_id === "string"
          ? rawArgs.__approval_id.trim()
          : typeof meta.approval_id === "string"
            ? meta.approval_id.trim()
            : "";

      const forwardArgs: Record<string, unknown> = { ...rawArgs };
      delete forwardArgs.__approval_id;

      const serializedArgs = JSON.stringify(forwardArgs);
      const argsBytes = Buffer.byteLength(serializedArgs, "utf8");
      const requestSha256 = sha256Hex(
        JSON.stringify({
          gatewayId: gateway.id,
          upstreamId: resolved.upstream.id,
          tool: resolved.namespacedTool,
          args: forwardArgs,
        }),
      );
      const safeArgsSummary = redactGatewayArguments(
        forwardArgs,
        0,
        fwConfig.enabled ? fwConfig.redactSecretsInAudit : false,
      ) as Record<string, unknown>;

      const rulesRows = await db
        .select()
        .from(tables.mcpGatewayPolicies)
        .where(eq(tables.mcpGatewayPolicies.gatewayId, gateway.id))
        .orderBy(asc(tables.mcpGatewayPolicies.priority), asc(tables.mcpGatewayPolicies.createdAt));

      const rulesInput: GatewayPolicyRuleInput[] = rulesRows.map((r) => ({
        id: r.id,
        name: r.name,
        clientTarget: r.clientTarget || "*",
        upstreamId: r.upstreamId,
        toolPattern: r.toolPattern,
        effect: r.effect as GatewayPolicyEffect,
        priority: r.priority,
        enabled: r.enabled,
        readOnlyOnly: r.readOnlyOnly,
        maxArgsBytes: r.maxArgsBytes,
      }));

      const policyResult = evaluateGatewayPolicy({
        upstreamId: resolved.upstream.id,
        upstreamName: resolved.upstream.name,
        upstreamEnabled: resolved.upstream.enabled,
        bindingEnabled: resolved.binding.enabled,
        toolName: resolved.upstreamToolName,
        toolReadOnly: Boolean(resolved.toolDef.readOnly),
        requiredScope: (resolved.toolDef.requiredScope ?? "read") as GatewayScope,
        callerScopes: caller.scopes,
        callerClientTargets: caller.clientTargets,
        argsBytes,
        rules: rulesInput,
        defaultPolicy: gateway.defaultPolicy as GatewayDefaultPolicy,
      });

      if (policyResult.decision === "deny") {
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "tools/call",
          upstreamId: resolved.upstream.id,
          upstreamName: resolved.upstream.name,
          namespacedTool: resolved.namespacedTool,
          upstreamTool: resolved.upstreamToolName,
          policyDecision: "deny",
          verdict: "blocked_policy",
          matchedPolicyId: policyResult.matchedRuleId,
          matchedPolicyName: policyResult.matchedRuleName ?? "",
          status: "denied",
          latencyMs: Date.now() - startMs,
          requestSha256,
          argsSummary: safeArgsSummary,
          errorMessage: policyResult.reason,
        });
        await recordAuditEvent({
          userId: caller.userId,
          actorType: "mcp",
          action: "mcp.gateway.tool_denied",
          resourceType: "mcp_gateway",
          resourceId: gateway.id,
          metadata: {
            trace_id: traceId,
            tool: resolved.namespacedTool,
            upstream: resolved.upstream.slug,
            reason: policyResult.reason,
          },
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: policyResult.reason }],
              _meta: {
                trace_id: traceId,
                gateway_decision: "deny",
                policy_id: policyResult.matchedRuleId,
                policy_name: policyResult.matchedRuleName,
              },
            },
          },
        };
      }

      // Payload Firewall outbound inspection before approval persistence or upstream dispatch
      const fwCheck = inspectOutboundArgumentsFirewall(forwardArgs, fwConfig);
      if (fwCheck.blocked) {
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "tools/call",
          upstreamId: resolved.upstream.id,
          upstreamName: resolved.upstream.name,
          namespacedTool: resolved.namespacedTool,
          upstreamTool: resolved.upstreamToolName,
          policyDecision: "deny",
          verdict: "blocked_firewall",
          matchedPolicyId: policyResult.matchedRuleId,
          matchedPolicyName: policyResult.matchedRuleName ?? "",
          status: "denied",
          latencyMs: Date.now() - startMs,
          requestSha256,
          argsSummary: safeArgsSummary,
          firewallFlags: fwCheck.flags,
          errorMessage: fwCheck.reason,
        });
        await recordAuditEvent({
          userId: caller.userId,
          actorType: "mcp",
          action: "mcp.gateway.firewall_blocked",
          resourceType: "mcp_gateway",
          resourceId: gateway.id,
          metadata: {
            trace_id: traceId,
            tool: resolved.namespacedTool,
            flags: fwCheck.flags,
          },
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: fwCheck.reason }],
              _meta: {
                trace_id: traceId,
                gateway_decision: "blocked_firewall",
                firewall_flags: fwCheck.flags,
              },
            },
          },
        };
      }

      if (policyResult.decision === "require_approval") {
        const now = new Date();
        const nowIso = now.toISOString();

        if (!approvalId) {
          const newApprovalId = crypto.randomUUID();
          const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
          await db.insert(tables.mcpGatewayApprovals).values({
            id: newApprovalId,
            gatewayId: gateway.id,
            userId: caller.userId,
            keyId: caller.keyId,
            upstreamId: resolved.upstream.id,
            namespacedTool: resolved.namespacedTool,
            matchedPolicyId: policyResult.matchedRuleId,
            payloadSha256: requestSha256,
            argsSummary: safeArgsSummary,
            status: "pending",
            requestedAt: nowIso,
            expiresAt,
          });

          await this.writeGatewayAudit({
            traceId,
            gatewayId: gateway.id,
            userId: caller.userId,
            keyId: caller.keyId,
            actorLabel: caller.actorLabel,
            method: "tools/call",
            upstreamId: resolved.upstream.id,
            upstreamName: resolved.upstream.name,
            namespacedTool: resolved.namespacedTool,
            upstreamTool: resolved.upstreamToolName,
            policyDecision: "require_approval",
            verdict: "pending_approval",
            matchedPolicyId: policyResult.matchedRuleId,
            matchedPolicyName: policyResult.matchedRuleName ?? "",
            status: "pending_approval",
            latencyMs: Date.now() - startMs,
            requestSha256,
            argsSummary: safeArgsSummary,
            errorMessage: `Approval required (${newApprovalId})`,
          });

          return {
            httpStatus: 200,
            payload: {
              jsonrpc: "2.0",
              id,
              result: {
                isError: true,
                content: [
                  {
                    type: "text",
                    text: `${policyResult.reason}; approval_id=${newApprovalId}; approve in Momken MCP Gateway console and retry with __approval_id`,
                  },
                ],
                _meta: {
                  trace_id: traceId,
                  gateway_decision: "require_approval",
                  approval_id: newApprovalId,
                  expires_at: expiresAt,
                },
              },
            },
          };
        }

        const consumed = await db
          .update(tables.mcpGatewayApprovals)
          .set({ status: "consumed", consumedAt: nowIso })
          .where(
            and(
              eq(tables.mcpGatewayApprovals.id, approvalId),
              eq(tables.mcpGatewayApprovals.gatewayId, gateway.id),
              eq(tables.mcpGatewayApprovals.userId, caller.userId),
              eq(tables.mcpGatewayApprovals.namespacedTool, resolved.namespacedTool),
              eq(tables.mcpGatewayApprovals.payloadSha256, requestSha256),
              eq(tables.mcpGatewayApprovals.status, "approved"),
              gt(tables.mcpGatewayApprovals.expiresAt, nowIso),
              isNull(tables.mcpGatewayApprovals.consumedAt),
            ),
          )
          .returning({ id: tables.mcpGatewayApprovals.id });

        if (consumed.length !== 1) {
          const msg = "Gateway approval is missing, expired, already used, or does not match tool arguments";
          await this.writeGatewayAudit({
            traceId,
            gatewayId: gateway.id,
            userId: caller.userId,
            keyId: caller.keyId,
            actorLabel: caller.actorLabel,
            method: "tools/call",
            upstreamId: resolved.upstream.id,
            upstreamName: resolved.upstream.name,
            namespacedTool: resolved.namespacedTool,
            upstreamTool: resolved.upstreamToolName,
            policyDecision: "require_approval",
            verdict: "blocked_policy",
            matchedPolicyId: policyResult.matchedRuleId,
            matchedPolicyName: policyResult.matchedRuleName ?? "",
            status: "denied",
            latencyMs: Date.now() - startMs,
            requestSha256,
            argsSummary: safeArgsSummary,
            errorMessage: msg,
          });
          return {
            httpStatus: 200,
            payload: {
              jsonrpc: "2.0",
              id,
              result: {
                isError: true,
                content: [{ type: "text", text: msg }],
                _meta: { trace_id: traceId },
              },
            },
          };
        }
      }

      // Per-upstream rate limiting check (Redis shared bucket with DB fallback)
      const upRateLimit = resolved.upstream.rateLimitPerMin || 60;
      const upRlKey = `momken:rl:upstream:${gateway.id}:${resolved.upstream.id}`;
      const upRlRes = redis ? await redis.incrRateWindow(upRlKey, 60_000) : null;

      let upstreamRateLimited = false;
      if (upRlRes !== null) {
        upstreamRateLimited = upRlRes.count > upRateLimit;
      } else {
        const upstreamRecentCount = (
          await db
            .select({ id: tables.mcpGatewayAuditLogs.id })
            .from(tables.mcpGatewayAuditLogs)
            .where(
              and(
                eq(tables.mcpGatewayAuditLogs.gatewayId, gateway.id),
                eq(tables.mcpGatewayAuditLogs.upstreamId, resolved.upstream.id),
                gte(tables.mcpGatewayAuditLogs.createdAt, windowStartIso),
              ),
            )
        ).length;
        upstreamRateLimited = upstreamRecentCount >= upRateLimit;
      }

      if (upstreamRateLimited) {
        const msg = `Upstream "${resolved.upstream.name}" rate limit exceeded (${upRateLimit} req/min)`;
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "tools/call",
          upstreamId: resolved.upstream.id,
          upstreamName: resolved.upstream.name,
          namespacedTool: resolved.namespacedTool,
          upstreamTool: resolved.upstreamToolName,
          policyDecision: policyResult.decision,
          verdict: "rate_limited",
          matchedPolicyId: policyResult.matchedRuleId,
          matchedPolicyName: policyResult.matchedRuleName ?? "",
          status: "rate_limited",
          latencyMs: Date.now() - startMs,
          requestSha256,
          argsSummary: safeArgsSummary,
          errorMessage: msg,
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: msg }],
              _meta: { trace_id: traceId, gateway_decision: "rate_limited" },
            },
          },
        };
      }

      // Per-upstream circuit breaker check (auto-cooldown after 30s)
      if (resolved.upstream.circuitState === "open") {
        const openedMs = resolved.upstream.circuitOpenedAt
          ? Date.parse(resolved.upstream.circuitOpenedAt)
          : 0;
        if (openedMs > 0 && Date.now() - openedMs < 30_000) {
          const msg = `Circuit breaker open for "${resolved.upstream.name}" after ${resolved.upstream.consecutiveFailures} consecutive failures`;
          await this.writeGatewayAudit({
            traceId,
            gatewayId: gateway.id,
            userId: caller.userId,
            keyId: caller.keyId,
            actorLabel: caller.actorLabel,
            method: "tools/call",
            upstreamId: resolved.upstream.id,
            upstreamName: resolved.upstream.name,
            namespacedTool: resolved.namespacedTool,
            upstreamTool: resolved.upstreamToolName,
            policyDecision: policyResult.decision,
            verdict: "upstream_error",
            matchedPolicyId: policyResult.matchedRuleId,
            matchedPolicyName: policyResult.matchedRuleName ?? "",
            status: "error",
            latencyMs: Date.now() - startMs,
            requestSha256,
            argsSummary: safeArgsSummary,
            errorMessage: msg,
          });
          return {
            httpStatus: 200,
            payload: {
              jsonrpc: "2.0",
              id,
              result: {
                isError: true,
                content: [{ type: "text", text: msg }],
                _meta: {
                  trace_id: traceId,
                  circuit_state: "open",
                  gateway_decision: "circuit_open",
                },
              },
            },
          };
        }
      }

      try {
        const rawResultPayload = await this.dispatchToUpstream(
          resolved.upstream,
          resolved.upstreamToolName,
          forwardArgs,
          caller,
          origin,
        );

        const redacted = redactInboundPayloadFirewall(rawResultPayload, fwConfig);
        await this.recordUpstreamSuccess(resolved.upstream);

        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "tools/call",
          upstreamId: resolved.upstream.id,
          upstreamName: resolved.upstream.name,
          namespacedTool: resolved.namespacedTool,
          upstreamTool: resolved.upstreamToolName,
          policyDecision: policyResult.decision,
          verdict: "allowed",
          matchedPolicyId: policyResult.matchedRuleId,
          matchedPolicyName: policyResult.matchedRuleName ?? "",
          status: "success",
          latencyMs: Date.now() - startMs,
          requestSha256,
          argsSummary: safeArgsSummary,
          firewallFlags: redacted.flags,
        });

        await recordAuditEvent({
          userId: caller.userId,
          actorType: "mcp",
          action: "mcp.gateway.tool_called",
          resourceType: "mcp_gateway",
          resourceId: gateway.id,
          metadata: {
            trace_id: traceId,
            tool: resolved.namespacedTool,
            upstream: resolved.upstream.slug,
            latency_ms: Date.now() - startMs,
          },
        });

        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: redacted.sanitized,
          },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Upstream tool execution failed";
        await this.recordUpstreamFailure(resolved.upstream, msg);
        await this.writeGatewayAudit({
          traceId,
          gatewayId: gateway.id,
          userId: caller.userId,
          keyId: caller.keyId,
          actorLabel: caller.actorLabel,
          method: "tools/call",
          upstreamId: resolved.upstream.id,
          upstreamName: resolved.upstream.name,
          namespacedTool: resolved.namespacedTool,
          upstreamTool: resolved.upstreamToolName,
          policyDecision: policyResult.decision,
          verdict: "upstream_error",
          matchedPolicyId: policyResult.matchedRuleId,
          matchedPolicyName: policyResult.matchedRuleName ?? "",
          status: "error",
          latencyMs: Date.now() - startMs,
          requestSha256,
          argsSummary: safeArgsSummary,
          errorMessage: msg.slice(0, 400),
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: msg }],
              _meta: { trace_id: traceId, gateway_decision: "upstream_error" },
            },
          },
        };
      }
    }

    return {
      httpStatus: 200,
      payload: {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unsupported MCP method "${method}"` },
      },
    };
  }

  private async recordUpstreamSuccess(upstream: typeof mcpGatewayUpstreamsTable.$inferSelect) {
    if (
      upstream.consecutiveFailures === 0 &&
      upstream.circuitState === "closed" &&
      upstream.healthStatus === "healthy"
    ) {
      return;
    }
    const { db, tables } = getAsyncDb();
    await db
      .update(tables.mcpGatewayUpstreams)
      .set({
        consecutiveFailures: 0,
        circuitState: "closed",
        circuitOpenedAt: null,
        healthStatus: "healthy",
        lastError: "",
        updatedAt: new Date().toISOString(),
      })
      .where(eq(tables.mcpGatewayUpstreams.id, upstream.id));
  }

  private async recordUpstreamFailure(upstream: typeof mcpGatewayUpstreamsTable.$inferSelect, errorMsg: string) {
    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    const nextFailures = (upstream.consecutiveFailures || 0) + 1;
    const threshold = Math.max(upstream.circuitBreakerThreshold || 5, 1);
    const openCircuit = nextFailures >= threshold;
    await db
      .update(tables.mcpGatewayUpstreams)
      .set({
        consecutiveFailures: nextFailures,
        circuitState: openCircuit ? "open" : upstream.circuitState,
        circuitOpenedAt: openCircuit ? now : upstream.circuitOpenedAt,
        healthStatus: "error",
        lastError: errorMsg.slice(0, 400),
        updatedAt: now,
      })
      .where(eq(tables.mcpGatewayUpstreams.id, upstream.id));
  }

  private async dispatchResourceRead(
    upstream: typeof mcpGatewayUpstreamsTable.$inferSelect,
    rawUri: string,
    caller: ResolvedGatewayCaller,
  ): Promise<Record<string, unknown>> {
    if (upstream.transport === "builtin") {
      const ds = new AsyncDrizzleMcpPlatformDataSource();
      const callerCtx: McpCallerContext = {
        tokenId: caller.keyId ?? `gw-${caller.userId}`,
        userId: caller.userId,
        actorLabel: caller.actorLabel,
        scopes: caller.scopes,
        hostRestrictionsEnabled: false,
        allowedHostIds: [],
        requireApproval: false,
      };
      const enhancedPayload = await readEnhancedResource(rawUri, callerCtx, ds);
      if (enhancedPayload) {
        return enhancedPayload;
      }
      throw new Error(`Unknown built-in resource "${rawUri}"`);
    }

    if (upstream.transport === "streamable_http") {
      const res = await this.invokeRemoteHttpUpstream(upstream, "resources/read", { uri: rawUri });
      if (res && typeof res === "object" && !Array.isArray(res)) {
        return res as Record<string, unknown>;
      }
      return { contents: [{ uri: rawUri, mimeType: "application/json", text: JSON.stringify(res) }] };
    }

    throw new Error(`Resources are not supported on "${upstream.transport}" transport`);
  }

  private async dispatchToUpstream(
    upstream: typeof mcpGatewayUpstreamsTable.$inferSelect,
    toolName: string,
    args: Record<string, unknown>,
    caller: ResolvedGatewayCaller,
    origin: string,
  ): Promise<Record<string, unknown>> {
    if (upstream.transport === "builtin") {
      const data = await this.builtinMcp.executeBuiltinTool({
        userId: caller.userId,
        tokenId: caller.keyId ?? `gateway-sim-${caller.userId}`,
        scopes: caller.scopes,
        origin,
        toolName,
        args,
      });
      const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
      return {
        content: [{ type: "text", text }],
        structuredContent: Array.isArray(data)
          ? { items: data }
          : typeof data === "object" && data !== null
            ? (data as Record<string, unknown>)
            : { value: data },
      };
    }

    if (upstream.transport === "local_stdio") {
      if (!upstream.localServerId) {
        throw new Error("Local stdio MCP upstream has no local_server_id configured");
      }
      const { db, tables } = getAsyncDb();
      const srv = firstRow(
        await db
          .select()
          .from(tables.localMcpServers)
          .where(
            and(
              eq(tables.localMcpServers.id, upstream.localServerId),
              eq(tables.localMcpServers.ownerUserId, caller.userId),
            ),
          )
          .limit(1),
      );
      if (!srv || !srv.enabled) {
        throw new Error("Referenced local MCP server is missing or disabled");
      }
      if (srv.target === "device" && srv.hostId) {
        const hostRow = firstRow(
          await db
            .select({ id: tables.hosts.id })
            .from(tables.hosts)
            .where(and(eq(tables.hosts.id, srv.hostId), eq(tables.hosts.userId, caller.userId)))
            .limit(1),
        );
        if (!hostRow) throw new Error("Local MCP host device not found");
        const { output } = await this.agents.runAgentTask(srv.hostId, caller.userId, "local_mcp_call", {
          command: srv.command,
          args_ciphertext: srv.argsCiphertext,
          working_directory: srv.workingDirectory,
          environment_ciphertext: srv.environmentCiphertext,
          tool_name: toolName,
          arguments: args,
        });
        const parsed = JSON.parse(output) as Record<string, unknown>;
        return parsed;
      }
      const encKey = getEncryptionKey();
      const parsedArgs = JSON.parse(decryptSecret(encKey, srv.argsCiphertext)) as string[];
      const parsedEnv = JSON.parse(decryptSecret(encKey, srv.environmentCiphertext)) as Record<
        string,
        string
      >;
      const res = (await runLocalStdioMcpRpc(
        srv.command,
        parsedArgs,
        srv.workingDirectory,
        parsedEnv,
        "tools/call",
        toolName,
        args,
      )) as Record<string, unknown>;
      return res ?? { content: [{ type: "text", text: "ok" }] };
    }

    if (upstream.transport === "openapi") {
      const toolDef = (Array.isArray(upstream.discoveredTools) ? upstream.discoveredTools : []).find(
        (t) => t.name === toolName,
      );
      const meta = (toolDef?.inputSchema as { _http?: OpenApiToolHttpMeta } | undefined)?._http;
      if (!meta) {
        throw new Error(`OpenAPI HTTP metadata missing for tool "${toolName}"`);
      }
      await assertSafeUpstreamTarget(upstream.endpointUrl);
      const reqSpec = buildOpenApiRequest(upstream.endpointUrl, meta, args);
      const authHeaders = await this.resolveUpstreamAuthHeaders(upstream);
      const response = await fetch(reqSpec.url, {
        method: reqSpec.method,
        headers: { ...authHeaders, ...reqSpec.headers, Accept: "application/json, text/plain;q=0.9" },
        ...(reqSpec.body !== undefined ? { body: reqSpec.body } : {}),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`OpenAPI upstream HTTP ${response.status}: ${text.slice(0, 200)}`);
      }
      return { content: [{ type: "text", text: text.slice(0, 12000) }] };
    }

    const res = await this.invokeRemoteHttpUpstream(upstream, "tools/call", {
      name: toolName,
      arguments: args,
    });
    if (res && typeof res === "object" && !Array.isArray(res)) {
      return res as Record<string, unknown>;
    }
    return { content: [{ type: "text", text: JSON.stringify(res) }] };
  }

  private async resolveUpstreamAuthHeaders(
    upstream: typeof mcpGatewayUpstreamsTable.$inferSelect,
  ): Promise<Record<string, string>> {
    if (McpGatewayService.oauthTokenResolver && upstream.authType === "oauth2") {
      const dynamicHeaders = await McpGatewayService.oauthTokenResolver(upstream.id);
      if (dynamicHeaders) {
        return dynamicHeaders;
      }
    }
    return this.buildDecryptedAuthHeaders(upstream);
  }

  private buildDecryptedAuthHeaders(
    upstream: typeof mcpGatewayUpstreamsTable.$inferSelect,
  ): Record<string, string> {
    if (upstream.authType === "none" || !upstream.credentialsCiphertext) {
      return {};
    }
    try {
      const decrypted = JSON.parse(
        decryptSecret(getEncryptionKey(), upstream.credentialsCiphertext),
      ) as StoredUpstreamCredentials;
      return buildUpstreamAuthHeaders(
        upstream.authType as UpstreamAuthType,
        upstream.authHeaderName,
        decrypted,
      );
    } catch {
      return {};
    }
  }

  private async invokeRemoteHttpUpstream(
    upstream: typeof mcpGatewayUpstreamsTable.$inferSelect,
    method: "tools/list" | "tools/call" | "resources/list" | "resources/read",
    params: Record<string, unknown>,
  ): Promise<unknown> {
    await assertSafeUpstreamTarget(upstream.endpointUrl);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(await this.resolveUpstreamAuthHeaders(upstream)),
    };

    const sendRpc = async (
      rpcId: number,
      rpcMethod: string,
      rpcParams: Record<string, unknown>,
      sessionId?: string,
    ) => {
      const reqHeaders = sessionId ? { ...headers, "Mcp-Session-Id": sessionId } : headers;
      const response = await fetch(upstream.endpointUrl, {
        method: "POST",
        headers: reqHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: rpcId,
          method: rpcMethod,
          params: rpcParams,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`Upstream HTTP ${response.status}: ${text.slice(0, 180)}`);
      }
      const nextSessionId = response.headers.get("mcp-session-id") || sessionId;
      const payload = extractJsonRpcPayloadFromHttpResponse(
        response.headers.get("content-type") || "application/json",
        text,
      );
      if (payload.error && typeof payload.error === "object") {
        const errMsg = String((payload.error as { message?: unknown }).message ?? "Upstream JSON-RPC error");
        throw new Error(errMsg);
      }
      return { result: payload.result, sessionId: nextSessionId };
    };

    let sessionId: string | undefined;
    try {
      const init = await sendRpc(1, "initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "momken-mcp-gateway", version: "2.0.0" },
      });
      sessionId = init.sessionId;
    } catch {
      // Some lightweight HTTP MCP endpoints skip explicit initialize; continue directly to target RPC
    }

    const finalCall = await sendRpc(2, method, params, sessionId);
    return finalCall.result;
  }

  private buildGatewayToolCatalog(
    gateway: typeof mcpGatewaysTable.$inferSelect,
    upstreams: Array<typeof mcpGatewayUpstreamsTable.$inferSelect>,
    bindings: Array<typeof mcpGatewayBindingsTable.$inferSelect>,
    ignoreBuiltinToggle = false,
  ): ResolvedToolRoute[] {
    const bindingMap = new Map(bindings.map((b) => [b.upstreamId, b]));
    const out: ResolvedToolRoute[] = [];

    for (const upstream of upstreams) {
      if (!upstream.enabled) continue;
      const binding = bindingMap.get(upstream.id);
      if (!binding || !binding.enabled) continue;
      if (!ignoreBuiltinToggle && upstream.transport === "builtin" && !gateway.includeBuiltinTools) {
        continue;
      }

      const prefix = binding.toolPrefix || upstream.slug;
      const tools = Array.isArray(upstream.discoveredTools) ? upstream.discoveredTools : [];
      for (const toolDef of tools) {
        if (!toolDef?.name) continue;
        out.push({
          upstream,
          binding,
          upstreamToolName: toolDef.name,
          namespacedTool: buildNamespacedToolName(prefix, toolDef.name),
          toolDef,
        });
      }
    }
    return out;
  }

  private buildGatewayResourceCatalog(
    gateway: typeof mcpGatewaysTable.$inferSelect,
    upstreams: Array<typeof mcpGatewayUpstreamsTable.$inferSelect>,
    bindings: Array<typeof mcpGatewayBindingsTable.$inferSelect>,
    ignoreBuiltinToggle = false,
  ): ResolvedResourceRoute[] {
    const bindingMap = new Map(bindings.map((b) => [b.upstreamId, b]));
    const out: ResolvedResourceRoute[] = [];

    for (const upstream of upstreams) {
      if (!upstream.enabled) continue;
      const binding = bindingMap.get(upstream.id);
      if (!binding || !binding.enabled) continue;
      if (!ignoreBuiltinToggle && upstream.transport === "builtin" && !gateway.includeBuiltinTools) {
        continue;
      }

      const prefix = binding.toolPrefix || upstream.slug;
      const resources =
        upstream.transport === "builtin" &&
        (!Array.isArray(upstream.discoveredResources) || upstream.discoveredResources.length === 0)
          ? BUILTIN_RESOURCES
          : Array.isArray(upstream.discoveredResources)
            ? upstream.discoveredResources
            : [];

      for (const resDef of resources) {
        if (!resDef?.uri) continue;
        out.push({
          upstream,
          binding,
          rawUri: resDef.uri,
          namespacedUri: buildNamespacedResourceUri(prefix, resDef.uri),
          resourceDef: resDef,
        });
      }
    }
    return out;
  }

  private resolveToolRoute(
    gateway: typeof mcpGatewaysTable.$inferSelect,
    upstreams: Array<typeof mcpGatewayUpstreamsTable.$inferSelect>,
    bindings: Array<typeof mcpGatewayBindingsTable.$inferSelect>,
    requestedName: string,
    scopedUpstream?: typeof mcpGatewayUpstreamsTable.$inferSelect,
  ): ResolvedToolRoute | null {
    const bindingMap = new Map(bindings.map((b) => [b.upstreamId, b]));

    if (scopedUpstream) {
      const binding = bindingMap.get(scopedUpstream.id);
      if (!binding) return null;
      const prefix = binding.toolPrefix || scopedUpstream.slug;
      const parsed = parseNamespacedToolName(requestedName);
      const cleanName = parsed && parsed.upstreamSlug === prefix ? parsed.toolName : requestedName;
      const tools = Array.isArray(scopedUpstream.discoveredTools) ? scopedUpstream.discoveredTools : [];
      const found = tools.find((t) => t.name === cleanName);
      if (!found) return null;
      return {
        upstream: scopedUpstream,
        binding,
        upstreamToolName: found.name,
        namespacedTool: buildNamespacedToolName(prefix, found.name),
        toolDef: found,
      };
    }

    const parsed = parseNamespacedToolName(requestedName);
    if (parsed) {
      for (const upstream of upstreams) {
        const binding = bindingMap.get(upstream.id);
        if (!binding) continue;
        const prefix = binding.toolPrefix || upstream.slug;
        if (prefix !== parsed.upstreamSlug) continue;
        const tools = Array.isArray(upstream.discoveredTools) ? upstream.discoveredTools : [];
        const found = tools.find((t) => t.name === parsed.toolName);
        if (found) {
          return {
            upstream,
            binding,
            upstreamToolName: found.name,
            namespacedTool: buildNamespacedToolName(prefix, found.name),
            toolDef: found,
          };
        }
      }
    }

    for (const upstream of upstreams) {
      if (upstream.transport !== "builtin") continue;
      const binding = bindingMap.get(upstream.id);
      if (!binding) continue;
      const tools = Array.isArray(upstream.discoveredTools) ? upstream.discoveredTools : [];
      const found = tools.find((t) => t.name === requestedName);
      if (found) {
        return {
          upstream,
          binding,
          upstreamToolName: found.name,
          namespacedTool: buildNamespacedToolName(binding.toolPrefix || upstream.slug, found.name),
          toolDef: found,
        };
      }
    }
    return null;
  }

  private resolveResourceRoute(
    gateway: typeof mcpGatewaysTable.$inferSelect,
    upstreams: Array<typeof mcpGatewayUpstreamsTable.$inferSelect>,
    bindings: Array<typeof mcpGatewayBindingsTable.$inferSelect>,
    requestedUri: string,
    scopedUpstream?: typeof mcpGatewayUpstreamsTable.$inferSelect,
  ): ResolvedResourceRoute | null {
    const catalog = this.buildGatewayResourceCatalog(
      gateway,
      upstreams,
      bindings,
      Boolean(scopedUpstream),
    );
    if (scopedUpstream) {
      return (
        catalog.find((r) => r.rawUri === requestedUri || r.namespacedUri === requestedUri) ?? null
      );
    }
    const parsed = parseNamespacedResourceUri(requestedUri);
    if (parsed) {
      return (
        catalog.find(
          (r) =>
            (r.binding.toolPrefix || r.upstream.slug) === parsed.upstreamSlug &&
            r.rawUri === parsed.rawUri,
        ) ?? null
      );
    }
    return catalog.find((r) => r.rawUri === requestedUri) ?? null;
  }

  private encryptUpstreamCredentials(
    authType: UpstreamAuthType,
    body: Record<string, unknown>,
    existingCiphertext = "",
  ): string {
    if (authType === "none") return "";
    let prev: StoredUpstreamCredentials = {};
    if (existingCiphertext) {
      try {
        prev = JSON.parse(decryptSecret(getEncryptionKey(), existingCiphertext)) as StoredUpstreamCredentials;
      } catch {
        prev = {};
      }
    }
    const next = extractCredentialsPayload(body, prev);
    if (!hasConfiguredCredentials(authType, next)) {
      return existingCiphertext;
    }
    return encryptSecret(getEncryptionKey(), JSON.stringify(next));
  }

  private async writeGatewayAudit(input: {
    traceId?: string;
    gatewayId: string;
    userId: string;
    keyId: string | null;
    actorLabel: string;
    method: string;
    upstreamId?: string | null;
    upstreamName?: string;
    namespacedTool?: string;
    upstreamTool?: string;
    policyDecision: string;
    verdict?: "allowed" | "blocked_policy" | "blocked_firewall" | "pending_approval" | "rate_limited" | "upstream_error";
    matchedPolicyId?: string | null;
    matchedPolicyName?: string;
    status: "success" | "denied" | "pending_approval" | "rate_limited" | "error";
    latencyMs: number;
    requestSha256?: string;
    argsSummary?: Record<string, unknown>;
    firewallFlags?: string[];
    errorMessage?: string;
  }) {
    const { db, tables } = getAsyncDb();
    await db.insert(tables.mcpGatewayAuditLogs).values({
      traceId: input.traceId || `tr_${crypto.randomBytes(6).toString("hex")}`,
      gatewayId: input.gatewayId,
      userId: input.userId,
      keyId: input.keyId,
      actorLabel: input.actorLabel,
      method: input.method,
      upstreamId: input.upstreamId ?? null,
      upstreamName: input.upstreamName ?? "",
      namespacedTool: input.namespacedTool ?? "",
      upstreamTool: input.upstreamTool ?? "",
      policyDecision: input.policyDecision,
      verdict: input.verdict ?? (input.status === "success" ? "allowed" : "blocked_policy"),
      matchedPolicyId: input.matchedPolicyId ?? null,
      matchedPolicyName: input.matchedPolicyName ?? "",
      status: input.status,
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      requestSha256: input.requestSha256 ?? "",
      argsSummary: input.argsSummary ?? {},
      firewallFlags: input.firewallFlags ?? [],
      errorMessage: input.errorMessage ?? "",
      createdAt: new Date().toISOString(),
    });
  }

  private toSafeGatewayDto(row: typeof mcpGatewaysTable.$inferSelect) {
    const fw = normalizeFirewallConfig(row.firewallConfig);
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      default_policy: row.defaultPolicy,
      include_builtin_tools: row.includeBuiltinTools,
      rate_limit_per_min: row.rateLimitPerMin,
      enabled: row.enabled,
      firewall_config: {
        enabled: fw.enabled,
        block_credential_patterns: fw.blockCredentialPatterns,
        block_private_network_args: fw.blockPrivateNetworkArgs,
        redact_secrets_in_responses: fw.redactSecretsInResponses,
        redact_secrets_in_audit: fw.redactSecretsInAudit,
        blocked_keywords: fw.blockedKeywords,
      },
      endpoint_path: row.slug === "default" ? "/mcp" : `/mcp/g/${row.slug}`,
      slug_endpoint_path: row.slug === "default" ? "/mcp" : `/mcp/g/${row.slug}`,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    };
  }

  private toSafeUpstreamDto(row: typeof mcpGatewayUpstreamsTable.$inferSelect) {
    const tools = Array.isArray(row.discoveredTools) ? row.discoveredTools : [];
    const resources =
      row.transport === "builtin"
        ? BUILTIN_RESOURCES
        : Array.isArray(row.discoveredResources)
          ? row.discoveredResources
          : [];
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      transport: row.transport,
      endpoint_url: row.endpointUrl,
      local_server_id: row.localServerId,
      auth_type: row.authType,
      auth_header_name: row.authHeaderName,
      auth_configured: Boolean(row.credentialsCiphertext),
      enabled: row.enabled,
      health_status: row.healthStatus,
      last_error: row.lastError,
      last_synced_at: row.lastSyncedAt,
      rate_limit_per_min: row.rateLimitPerMin,
      circuit_breaker_threshold: row.circuitBreakerThreshold,
      consecutive_failures: row.consecutiveFailures,
      circuit_state: row.circuitState,
      circuit_opened_at: row.circuitOpenedAt,
      tool_count: tools.length,
      resource_count: resources.length,
      discovered_tools: tools.map((t) => ({
        name: t.name,
        title: t.title ?? t.name,
        description: t.description ?? "",
        read_only: Boolean(t.readOnly),
        required_scope: t.requiredScope ?? "read",
      })),
      discovered_resources: resources.map((r) => ({
        uri: r.uri,
        name: r.name,
        description: r.description ?? "",
        mime_type: r.mimeType ?? "application/json",
      })),
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    };
  }

  private toSafeKeyDto(row: typeof mcpGatewayKeysTable.$inferSelect) {
    return {
      id: row.id,
      gateway_id: row.gatewayId,
      name: row.name,
      key_prefix: row.keyPrefix,
      scopes: Array.isArray(row.scopes) ? row.scopes : ["read"],
      rate_limit_per_min: row.rateLimitPerMin,
      last_used_at: row.lastUsedAt,
      expires_at: row.expiresAt,
      revoked_at: row.revokedAt,
      created_at: row.createdAt,
    };
  }

  private toSafeAuditDto(row: typeof mcpGatewayAuditLogsTable.$inferSelect) {
    return {
      id: row.id,
      trace_id: row.traceId,
      gateway_id: row.gatewayId,
      key_id: row.keyId,
      actor_label: row.actorLabel,
      method: row.method,
      upstream_id: row.upstreamId,
      upstream_name: row.upstreamName,
      namespaced_tool: row.namespacedTool,
      upstream_tool: row.upstreamTool,
      policy_decision: row.policyDecision,
      verdict: row.verdict,
      matched_policy_id: row.matchedPolicyId,
      matched_policy_name: row.matchedPolicyName,
      status: row.status,
      latency_ms: row.latencyMs,
      request_sha256: row.requestSha256,
      args_summary: row.argsSummary,
      firewall_flags: Array.isArray(row.firewallFlags) ? row.firewallFlags : [],
      error_message: row.errorMessage,
      created_at: row.createdAt,
    };
  }
}
