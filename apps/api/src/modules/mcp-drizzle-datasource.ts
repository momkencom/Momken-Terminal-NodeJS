import { and, asc, desc, eq, gte, ne, or } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";
import { sha256Hex } from "../common/crypto";
import { isAgentOnline } from "../terminal-engine/host-loader";
import { emitAlertUpdatedEvent } from "./live-events.service";
import type {
  BillingQuotaSummary,
  FleetHostSummary,
  GatewayApprovalSummary,
  GatewayAuditSummary,
  GatewayPolicySummary,
  GatewaySummary,
  GatewayUpstreamSummary,
  JobScheduleSummary,
  JobTemplateSummary,
  MarketplaceAppSummary,
  McpCallerContext,
  McpPlatformDataSource,
  McpScope,
  OAuthConnectionSummary,
  ResourceAlertSummary,
  SecretMetadataSummary,
} from "../../../mcp-server/dist/index";

function normalizeScopes(raw: unknown): McpScope[] {
  const arr = Array.isArray(raw) ? raw : [];
  const allowed: McpScope[] = ["read", "write", "exec"];
  const filtered = arr
    .map((s) => String(s ?? "").trim().toLowerCase())
    .filter((s): s is McpScope => (allowed as string[]).includes(s));
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ["read"];
}

export class AsyncDrizzleMcpPlatformDataSource implements McpPlatformDataSource {
  public async authenticateBearerToken(rawToken: string): Promise<McpCallerContext | null> {
    const clean = rawToken.trim();
    if (!clean) return null;
    const tokenHash = sha256Hex(clean);
    const nowIso = new Date().toISOString();
    const { db, tables } = getAsyncDb();

    if (clean.startsWith("mgw_")) {
      const gwKey = firstRow(
        await db
          .select()
          .from(tables.mcpGatewayKeys)
          .where(eq(tables.mcpGatewayKeys.keyHash, tokenHash))
          .limit(1),
      );
      if (!gwKey || gwKey.revokedAt) return null;
      if (gwKey.expiresAt && gwKey.expiresAt <= nowIso) return null;

      await db
        .update(tables.mcpGatewayKeys)
        .set({ lastUsedAt: nowIso })
        .where(eq(tables.mcpGatewayKeys.id, gwKey.id));

      return {
        tokenId: gwKey.id,
        userId: gwKey.userId,
        actorLabel: gwKey.name || "gateway-key",
        scopes: normalizeScopes(gwKey.scopes),
        hostRestrictionsEnabled: false,
        allowedHostIds: [],
        requireApproval: false,
      };
    }

    const row = firstRow(
      await db
        .select()
        .from(tables.mcpTokens)
        .where(eq(tables.mcpTokens.tokenHash, tokenHash))
        .limit(1),
    );
    if (!row || row.revokedAt) return null;
    if (row.expiresAt && row.expiresAt <= nowIso) return null;

    await db
      .update(tables.mcpTokens)
      .set({ lastUsedAt: nowIso })
      .where(eq(tables.mcpTokens.id, row.id));

    const hostRestrictionsEnabled = Boolean(row.hostRestrictionsEnabled);
    const allowedHostIds = hostRestrictionsEnabled
      ? (
          await db
            .select({ hostId: tables.mcpTokenHosts.hostId })
            .from(tables.mcpTokenHosts)
            .where(eq(tables.mcpTokenHosts.tokenId, row.id))
        ).map((h) => h.hostId)
      : [];

    return {
      tokenId: row.id,
      userId: row.userId,
      actorLabel: row.name || "mcp-token",
      scopes: normalizeScopes(row.scopes),
      hostRestrictionsEnabled,
      allowedHostIds,
      requireApproval: Boolean(row.requireApproval),
    };
  }

  public async listFleetHosts(
    userId: string,
    allowedHostIds?: string[] | null,
  ): Promise<FleetHostSummary[]> {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select({
        id: tables.hosts.id,
        name: tables.hosts.name,
        hostname: tables.hosts.hostname,
        connectionType: tables.hosts.connectionType,
        agentLastSeenAt: tables.hosts.agentLastSeenAt,
        agentVersion: tables.hosts.agentVersion,
        tags: tables.hosts.tags,
      })
      .from(tables.hosts)
      .where(eq(tables.hosts.userId, userId))
      .orderBy(asc(tables.hosts.name));

    const filtered = Array.isArray(allowedHostIds)
      ? rows.filter((r) => allowedHostIds.includes(r.id))
      : rows;

    return filtered.map((r) => ({
      id: r.id,
      name: r.name,
      hostname: r.hostname,
      connectionType: r.connectionType,
      online: r.connectionType === "ssh" ? false : isAgentOnline(r.agentLastSeenAt),
      agentLastSeenAt: r.agentLastSeenAt,
      agentVersion: r.agentVersion,
      tags: Array.isArray(r.tags) ? r.tags : [],
    }));
  }

  public async countRecentJobs(userId: string): Promise<number> {
    const { db, tables } = getAsyncDb();
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const rows = await db
      .select({ id: tables.remoteJobs.id })
      .from(tables.remoteJobs)
      .where(and(eq(tables.remoteJobs.userId, userId), gte(tables.remoteJobs.startedAt, since)));
    return rows.length;
  }

  public async listResourceAlerts(
    userId: string,
    opts: { hostId?: string; status?: string; limit?: number; allowedHostIds?: string[] | null },
  ): Promise<ResourceAlertSummary[]> {
    const { db, tables } = getAsyncDb();
    const status = opts.status && opts.status !== "all" ? opts.status : null;
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
    const conditions = [eq(tables.resourceAlertEvents.userId, userId)];
    if (opts.hostId) {
      conditions.push(eq(tables.resourceAlertEvents.hostId, opts.hostId));
    }
    if (status) {
      conditions.push(eq(tables.resourceAlertEvents.status, status));
    }

    const rows = await db
      .select({
        id: tables.resourceAlertEvents.id,
        hostId: tables.resourceAlertEvents.hostId,
        hostName: tables.hosts.name,
        metric: tables.resourceAlertEvents.metric,
        severity: tables.resourceAlertEvents.severity,
        value: tables.resourceAlertEvents.value,
        threshold: tables.resourceAlertEvents.threshold,
        message: tables.resourceAlertEvents.message,
        status: tables.resourceAlertEvents.status,
        firstSeenAt: tables.resourceAlertEvents.firstSeenAt,
        lastSeenAt: tables.resourceAlertEvents.lastSeenAt,
        acknowledgedAt: tables.resourceAlertEvents.acknowledgedAt,
        resolvedAt: tables.resourceAlertEvents.resolvedAt,
      })
      .from(tables.resourceAlertEvents)
      .leftJoin(tables.hosts, eq(tables.hosts.id, tables.resourceAlertEvents.hostId))
      .where(and(...conditions))
      .orderBy(desc(tables.resourceAlertEvents.lastSeenAt))
      .limit(limit);

    const scoped = Array.isArray(opts.allowedHostIds)
      ? rows.filter((r) => opts.allowedHostIds!.includes(r.hostId))
      : rows;

    return scoped.map((r) => ({
      id: r.id,
      hostId: r.hostId,
      hostName: r.hostName ?? undefined,
      metric: r.metric,
      severity: r.severity,
      value: r.value,
      threshold: r.threshold,
      message: r.message,
      status: r.status,
      firstSeenAt: r.firstSeenAt,
      lastSeenAt: r.lastSeenAt,
      acknowledgedAt: r.acknowledgedAt,
      resolvedAt: r.resolvedAt,
    }));
  }

  public async updateResourceAlertStatus(
    userId: string,
    alertId: number,
    nextStatus: "acknowledged" | "resolved",
    actorLabel: string,
    allowedHostIds?: string[] | null,
  ): Promise<ResourceAlertSummary | null> {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select({
          id: tables.resourceAlertEvents.id,
          hostId: tables.resourceAlertEvents.hostId,
          severity: tables.resourceAlertEvents.severity,
          metric: tables.resourceAlertEvents.metric,
        })
        .from(tables.resourceAlertEvents)
        .where(
          and(
            eq(tables.resourceAlertEvents.id, alertId),
            eq(tables.resourceAlertEvents.userId, userId),
          ),
        )
        .limit(1),
    );
    if (!existing) return null;
    if (Array.isArray(allowedHostIds) && !allowedHostIds.includes(existing.hostId)) {
      return null;
    }

    const nowIso = new Date().toISOString();
    if (nextStatus === "acknowledged") {
      await db
        .update(tables.resourceAlertEvents)
        .set({ status: "acknowledged", acknowledgedAt: nowIso, acknowledgedBy: actorLabel })
        .where(
          and(
            eq(tables.resourceAlertEvents.id, alertId),
            eq(tables.resourceAlertEvents.userId, userId),
          ),
        );
    } else {
      await db
        .update(tables.resourceAlertEvents)
        .set({ status: "resolved", resolvedAt: nowIso })
        .where(
          and(
            eq(tables.resourceAlertEvents.id, alertId),
            eq(tables.resourceAlertEvents.userId, userId),
          ),
        );
    }

    emitAlertUpdatedEvent(userId, {
      hostId: existing.hostId,
      alertId: existing.id,
      status: nextStatus,
      severity: existing.severity,
      metric: existing.metric,
      updatedAt: nowIso,
    });

    const alerts = await this.listResourceAlerts(userId, { status: "all", limit: 100 });
    return alerts.find((a) => a.id === alertId) ?? null;
  }

  public async listMarketplaceApps(
    userId: string,
    opts: { category?: string; sourceType?: string; installedOnly?: boolean },
  ): Promise<MarketplaceAppSummary[]> {
    const { db, tables } = getAsyncDb();
    const [items, installs] = await Promise.all([
      db
        .select()
        .from(tables.appMarketplaceItems)
        .where(
          or(
            eq(tables.appMarketplaceItems.isPublic, true),
            eq(tables.appMarketplaceItems.publisherId, userId),
          ),
        )
        .orderBy(desc(tables.appMarketplaceItems.verified), desc(tables.appMarketplaceItems.downloadsCount)),
      db
        .select()
        .from(tables.appMarketplaceInstalls)
        .where(eq(tables.appMarketplaceInstalls.userId, userId)),
    ]);

    const installByApp = new Map(installs.map((i) => [i.appId, i]));

    const mapped: MarketplaceAppSummary[] = items.map((item) => {
      const inst = installByApp.get(item.id);
      const tools = Array.isArray(item.discoveredTools) ? item.discoveredTools : [];
      return {
        id: item.id,
        slug: item.slug,
        name: item.name,
        category: item.category,
        appType: item.appType || "mcp",
        sourceType: item.sourceType === "custom" ? "custom" : "official",
        authMode: item.authMode || "manual_token",
        verified: Boolean(item.verified),
        downloadsCount: item.downloadsCount,
        toolCount: tools.length,
        installed: Boolean(inst),
        installStatus: inst ? inst.status || "installed" : "not_installed",
        installedGatewayId: inst?.gatewayId ?? null,
        installedUpstreamId: inst?.upstreamId ?? null,
        description: item.description,
        endpointUrl: item.endpointUrl,
        requestedScopes: Array.isArray(item.requestedScopes) ? item.requestedScopes : [],
        discoveredTools: tools.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          readOnly: t.readOnly,
          requiredScope: t.requiredScope,
        })),
      };
    });

    return mapped.filter((a) => {
      if (opts.category && a.category !== opts.category) return false;
      if (opts.sourceType && opts.sourceType !== "all" && a.sourceType !== opts.sourceType) {
        return false;
      }
      if (opts.installedOnly && !a.installed) return false;
      return true;
    });
  }

  public async getMarketplaceApp(
    userId: string,
    identifier: string,
  ): Promise<MarketplaceAppSummary | null> {
    const clean = identifier.trim().toLowerCase();
    const apps = await this.listMarketplaceApps(userId, {});
    return apps.find((a) => a.id === identifier || a.slug.toLowerCase() === clean) ?? null;
  }

  public async listOAuthConnections(userId: string): Promise<OAuthConnectionSummary[]> {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select({
        id: tables.appConnections.id,
        appId: tables.appConnections.appId,
        appName: tables.appMarketplaceItems.name,
        appSlug: tables.appMarketplaceItems.slug,
        label: tables.appConnections.label,
        externalAccountLabel: tables.appConnections.externalAccountLabel,
        status: tables.appConnections.status,
        grantedScopes: tables.appConnections.grantedScopes,
        expiresAt: tables.appConnections.expiresAt,
        createdAt: tables.appConnections.createdAt,
      })
      .from(tables.appConnections)
      .leftJoin(
        tables.appMarketplaceItems,
        eq(tables.appMarketplaceItems.id, tables.appConnections.appId),
      )
      .where(and(eq(tables.appConnections.userId, userId), ne(tables.appConnections.status, "revoked")))
      .orderBy(desc(tables.appConnections.createdAt));

    return rows.map((r) => ({
      id: r.id,
      appId: r.appId,
      appName: r.appName || r.appId,
      appSlug: r.appSlug || r.appId,
      label: r.label,
      externalAccountLabel: r.externalAccountLabel,
      status: r.status,
      grantedScopes: Array.isArray(r.grantedScopes) ? r.grantedScopes : [],
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    }));
  }

  public async listGateways(userId: string): Promise<GatewaySummary[]> {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.mcpGateways)
      .where(eq(tables.mcpGateways.userId, userId))
      .orderBy(asc(tables.mcpGateways.createdAt));

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      endpointPath: r.slug === "default" ? "/mcp" : `/mcp/g/${r.slug}`,
      defaultPolicy: r.defaultPolicy,
      includeBuiltinTools: Boolean(r.includeBuiltinTools),
      rateLimitPerMin: r.rateLimitPerMin,
      enabled: Boolean(r.enabled),
      firewallEnabled: r.firewallConfig?.enabled !== false,
    }));
  }

  public async listGatewayUpstreams(userId: string): Promise<GatewayUpstreamSummary[]> {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.mcpGatewayUpstreams)
      .where(eq(tables.mcpGatewayUpstreams.userId, userId))
      .orderBy(asc(tables.mcpGatewayUpstreams.createdAt));

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      transport: r.transport,
      endpointUrl: r.endpointUrl,
      authType: r.authType,
      enabled: Boolean(r.enabled),
      healthStatus: r.healthStatus,
      circuitState: r.circuitState,
      consecutiveFailures: r.consecutiveFailures,
      circuitBreakerThreshold: r.circuitBreakerThreshold,
      rateLimitPerMin: r.rateLimitPerMin,
      toolCount: Array.isArray(r.discoveredTools) ? r.discoveredTools.length : 0,
      resourceCount: Array.isArray(r.discoveredResources) ? r.discoveredResources.length : 0,
      lastError: r.lastError,
      lastSyncedAt: r.lastSyncedAt,
    }));
  }

  public async listGatewayPolicies(
    userId: string,
    gatewayId?: string,
  ): Promise<GatewayPolicySummary[]> {
    const { db, tables } = getAsyncDb();
    const conditions = [eq(tables.mcpGatewayPolicies.userId, userId)];
    if (gatewayId) {
      conditions.push(eq(tables.mcpGatewayPolicies.gatewayId, gatewayId));
    }
    const rows = await db
      .select()
      .from(tables.mcpGatewayPolicies)
      .where(and(...conditions))
      .orderBy(asc(tables.mcpGatewayPolicies.priority), asc(tables.mcpGatewayPolicies.createdAt));

    return rows.map((r) => ({
      id: r.id,
      gatewayId: r.gatewayId,
      name: r.name,
      clientTarget: r.clientTarget || "*",
      upstreamId: r.upstreamId,
      toolPattern: r.toolPattern,
      effect: r.effect,
      priority: r.priority,
      enabled: Boolean(r.enabled),
      readOnlyOnly: Boolean(r.readOnlyOnly),
      maxArgsBytes: r.maxArgsBytes,
    }));
  }

  public async queryGatewayAuditLogs(
    userId: string,
    opts: { gatewayId?: string; verdict?: string; toolQuery?: string; limit?: number },
  ): Promise<GatewayAuditSummary[]> {
    const { db, tables } = getAsyncDb();
    const conditions = [eq(tables.mcpGatewayAuditLogs.userId, userId)];
    if (opts.gatewayId) {
      conditions.push(eq(tables.mcpGatewayAuditLogs.gatewayId, opts.gatewayId));
    }
    if (opts.verdict) {
      conditions.push(eq(tables.mcpGatewayAuditLogs.verdict, opts.verdict));
    }

    const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
    const rows = await db
      .select()
      .from(tables.mcpGatewayAuditLogs)
      .where(and(...conditions))
      .orderBy(desc(tables.mcpGatewayAuditLogs.id))
      .limit(opts.toolQuery ? 250 : limit);

    const needle = opts.toolQuery?.trim().toLowerCase() ?? "";
    const filtered = needle
      ? rows.filter((r) => r.namespacedTool.toLowerCase().includes(needle)).slice(0, limit)
      : rows;

    return filtered.map((r) => ({
      id: r.id,
      traceId: r.traceId,
      gatewayId: r.gatewayId,
      actorLabel: r.actorLabel,
      method: r.method,
      upstreamName: r.upstreamName,
      namespacedTool: r.namespacedTool,
      policyDecision: r.policyDecision,
      verdict: r.verdict,
      status: r.status,
      latencyMs: r.latencyMs,
      firewallFlags: Array.isArray(r.firewallFlags) ? r.firewallFlags : [],
      errorMessage: r.errorMessage,
      createdAt: r.createdAt,
    }));
  }

  public async listPendingGatewayApprovals(
    userId: string,
    gatewayId?: string,
  ): Promise<GatewayApprovalSummary[]> {
    const { db, tables } = getAsyncDb();
    const conditions = [
      eq(tables.mcpGatewayApprovals.userId, userId),
      eq(tables.mcpGatewayApprovals.status, "pending"),
    ];
    if (gatewayId) {
      conditions.push(eq(tables.mcpGatewayApprovals.gatewayId, gatewayId));
    }

    const rows = await db
      .select()
      .from(tables.mcpGatewayApprovals)
      .where(and(...conditions))
      .orderBy(desc(tables.mcpGatewayApprovals.requestedAt))
      .limit(50);

    return rows.map((r) => ({
      id: r.id,
      gatewayId: r.gatewayId,
      upstreamId: r.upstreamId,
      namespacedTool: r.namespacedTool,
      status: r.status,
      argsSummary: (r.argsSummary ?? {}) as Record<string, unknown>,
      requestedAt: r.requestedAt,
      expiresAt: r.expiresAt,
    }));
  }

  public async resetUpstreamCircuit(
    userId: string,
    upstreamId: string,
  ): Promise<GatewayUpstreamSummary | null> {
    const { db, tables } = getAsyncDb();
    const updated = await db
      .update(tables.mcpGatewayUpstreams)
      .set({
        consecutiveFailures: 0,
        circuitState: "closed",
        circuitOpenedAt: null,
        healthStatus: "healthy",
        lastError: "",
        updatedAt: new Date().toISOString(),
      })
      .where(
        and(
          eq(tables.mcpGatewayUpstreams.id, upstreamId),
          eq(tables.mcpGatewayUpstreams.userId, userId),
        ),
      )
      .returning({ id: tables.mcpGatewayUpstreams.id });

    if (updated.length === 0) return null;
    const all = await this.listGatewayUpstreams(userId);
    return all.find((u) => u.id === upstreamId) ?? null;
  }

  public async getBillingQuotaStatus(userId: string): Promise<BillingQuotaSummary> {
    const { db, tables } = getAsyncDb();
    const lastMinIso = new Date(Date.now() - 60_000).toISOString();
    const last24hIso = new Date(Date.now() - 86_400_000).toISOString();

    const [sub, freePlan, deviceRows, gatewayRows, upstreamRows, minLogs, dayLogs] = await Promise.all([
      db
        .select({
          subStatus: tables.userSubscriptions.status,
          id: tables.subscriptionPlans.id,
          slug: tables.subscriptionPlans.slug,
          name: tables.subscriptionPlans.name,
          monthlyPriceCents: tables.subscriptionPlans.monthlyPriceCents,
          maxDevices: tables.subscriptionPlans.maxDevices,
          maxGateways: tables.subscriptionPlans.maxGateways,
          maxUpstreams: tables.subscriptionPlans.maxUpstreams,
          maxCallsPerMin: tables.subscriptionPlans.maxCallsPerMin,
        })
        .from(tables.userSubscriptions)
        .innerJoin(
          tables.subscriptionPlans,
          eq(tables.subscriptionPlans.id, tables.userSubscriptions.planId),
        )
        .where(eq(tables.userSubscriptions.userId, userId))
        .limit(1)
        .then(firstRow),
      db
        .select()
        .from(tables.subscriptionPlans)
        .where(eq(tables.subscriptionPlans.id, "plan_free"))
        .limit(1)
        .then(firstRow),
      db.select({ id: tables.hosts.id }).from(tables.hosts).where(eq(tables.hosts.userId, userId)),
      db
        .select({ id: tables.mcpGateways.id })
        .from(tables.mcpGateways)
        .where(eq(tables.mcpGateways.userId, userId)),
      db
        .select({ id: tables.mcpGatewayUpstreams.id })
        .from(tables.mcpGatewayUpstreams)
        .where(
          and(
            eq(tables.mcpGatewayUpstreams.userId, userId),
            ne(tables.mcpGatewayUpstreams.transport, "builtin"),
          ),
        ),
      db
        .select({ id: tables.mcpGatewayAuditLogs.id })
        .from(tables.mcpGatewayAuditLogs)
        .where(
          and(
            eq(tables.mcpGatewayAuditLogs.userId, userId),
            gte(tables.mcpGatewayAuditLogs.createdAt, lastMinIso),
          ),
        ),
      db
        .select({ id: tables.mcpGatewayAuditLogs.id })
        .from(tables.mcpGatewayAuditLogs)
        .where(
          and(
            eq(tables.mcpGatewayAuditLogs.userId, userId),
            gte(tables.mcpGatewayAuditLogs.createdAt, last24hIso),
          ),
        ),
    ]);

    const active = sub ?? freePlan;
    return {
      planId: active?.id ?? "plan_free",
      planSlug: active?.slug ?? "free",
      planName: active?.name ?? "Free",
      monthlyPriceCents: active?.monthlyPriceCents ?? 0,
      subscriptionStatus: sub?.subStatus ?? "active",
      limits: {
        maxDevices: active?.maxDevices ?? 3,
        maxGateways: active?.maxGateways ?? 1,
        maxUpstreams: active?.maxUpstreams ?? 3,
        maxCallsPerMin: active?.maxCallsPerMin ?? 30,
      },
      usage: {
        devices: deviceRows.length,
        gateways: gatewayRows.length,
        upstreams: upstreamRows.length,
        callsPerMin: minLogs.length,
        calls24h: dayLogs.length,
      },
    };
  }

  public async listSecretsMetadata(
    userId: string,
    scopeFilter?: string,
  ): Promise<SecretMetadataSummary[]> {
    const { db, tables } = getAsyncDb();
    const conditions = [eq(tables.secrets.userId, userId)];
    if (scopeFilter) {
      conditions.push(eq(tables.secrets.scope, scopeFilter));
    }
    const rows = await db
      .select({
        id: tables.secrets.id,
        name: tables.secrets.name,
        description: tables.secrets.description,
        type: tables.secrets.type,
        scope: tables.secrets.scope,
        scopeRef: tables.secrets.scopeRef,
        environment: tables.secrets.environment,
        version: tables.secrets.version,
        updatedAt: tables.secrets.updatedAt,
      })
      .from(tables.secrets)
      .where(and(...conditions))
      .orderBy(asc(tables.secrets.name));

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      type: r.type,
      scope: r.scope,
      scopeRef: r.scopeRef,
      environment: r.environment,
      version: r.version,
      updatedAt: r.updatedAt,
    }));
  }

  public async listJobTemplates(userId: string): Promise<JobTemplateSummary[]> {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.jobTemplates)
      .where(eq(tables.jobTemplates.userId, userId))
      .orderBy(asc(tables.jobTemplates.name));

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      command: r.command,
      tags: Array.isArray(r.tags) ? r.tags : [],
      defaultEnvironment: r.defaultEnvironment,
      updatedAt: r.updatedAt,
    }));
  }

  public async listJobSchedules(userId: string): Promise<JobScheduleSummary[]> {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.jobSchedules)
      .where(eq(tables.jobSchedules.userId, userId))
      .orderBy(asc(tables.jobSchedules.name));

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      command: r.command,
      hostIds: Array.isArray(r.hostIds) ? r.hostIds : [],
      cadenceType: r.cadenceType,
      intervalMinutes: r.intervalMinutes,
      enabled: Boolean(r.enabled),
      lastStatus: r.lastStatus,
      lastRunAt: r.lastRunAt,
      nextRunAt: r.nextRunAt,
    }));
  }

  public async recordAudit(input: {
    userId: string;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const { db, tables } = getAsyncDb();
    await db.insert(tables.auditEvents).values({
      userId: input.userId,
      actorType: "mcp",
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      metadata: input.metadata ?? {},
      createdAt: new Date().toISOString(),
    });
  }
}
