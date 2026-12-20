import crypto from "node:crypto";
import Database from "better-sqlite3";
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
} from "./types";

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

function isAgentOnline(lastSeenAt: string | null): boolean {
  if (!lastSeenAt) return false;
  const ms = Date.parse(lastSeenAt);
  if (!Number.isFinite(ms)) return false;
  return Date.now() - ms <= 90_000;
}

function normalizeScopes(raw: unknown): McpScope[] {
  const arr = Array.isArray(raw) ? raw : parseJsonSafe<unknown[]>(raw, ["read"]);
  const allowed: McpScope[] = ["read", "write", "exec"];
  const filtered = arr
    .map((s) => String(s ?? "").trim().toLowerCase())
    .filter((s): s is McpScope => (allowed as string[]).includes(s));
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ["read"];
}

export class SqliteMcpPlatformDataSource implements McpPlatformDataSource {
  private readonly db: Database.Database;

  constructor(dbOrPath: Database.Database | string) {
    this.db = typeof dbOrPath === "string" ? new Database(dbOrPath) : dbOrPath;
  }

  public authenticateBearerToken(rawToken: string): McpCallerContext | null {
    const clean = rawToken.trim();
    if (!clean) return null;
    const tokenHash = sha256Hex(clean);
    const nowIso = new Date().toISOString();

    if (clean.startsWith("mgw_")) {
      const gwKey = this.db
        .prepare(
          `SELECT id, gateway_id, user_id, name, scopes, expires_at, revoked_at
           FROM mcp_gateway_keys
           WHERE key_hash = ? LIMIT 1`,
        )
        .get(tokenHash) as
        | {
            id: string;
            gateway_id: string;
            user_id: string;
            name: string;
            scopes: string;
            expires_at: string | null;
            revoked_at: string | null;
          }
        | undefined;
      if (!gwKey || gwKey.revoked_at) return null;
      if (gwKey.expires_at && gwKey.expires_at <= nowIso) return null;

      this.db
        .prepare(`UPDATE mcp_gateway_keys SET last_used_at = ? WHERE id = ?`)
        .run(nowIso, gwKey.id);

      return {
        tokenId: gwKey.id,
        userId: gwKey.user_id,
        actorLabel: gwKey.name || "gateway-key",
        scopes: normalizeScopes(gwKey.scopes),
        hostRestrictionsEnabled: false,
        allowedHostIds: [],
        requireApproval: false,
      };
    }

    const row = this.db
      .prepare(
        `SELECT id, user_id, name, scopes, host_restrictions_enabled, require_approval, expires_at, revoked_at
         FROM mcp_tokens
         WHERE token_hash = ? LIMIT 1`,
      )
      .get(tokenHash) as
      | {
          id: string;
          user_id: string;
          name: string;
          scopes: string;
          host_restrictions_enabled: number;
          require_approval: number;
          expires_at: string | null;
          revoked_at: string | null;
        }
      | undefined;

    if (!row || row.revoked_at) return null;
    if (row.expires_at && row.expires_at <= nowIso) return null;

    this.db.prepare(`UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?`).run(nowIso, row.id);

    const hostRestrictionsEnabled = Boolean(row.host_restrictions_enabled);
    const allowedHostIds = hostRestrictionsEnabled
      ? (
          this.db
            .prepare(`SELECT host_id FROM mcp_token_hosts WHERE token_id = ?`)
            .all(row.id) as Array<{ host_id: string }>
        ).map((h) => h.host_id)
      : [];

    return {
      tokenId: row.id,
      userId: row.user_id,
      actorLabel: row.name || "mcp-token",
      scopes: normalizeScopes(row.scopes),
      hostRestrictionsEnabled,
      allowedHostIds,
      requireApproval: Boolean(row.require_approval),
    };
  }

  public listFleetHosts(userId: string, allowedHostIds?: string[] | null): FleetHostSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, hostname, connection_type, agent_last_seen_at, agent_version, tags
         FROM hosts
         WHERE user_id = ?
         ORDER BY name ASC`,
      )
      .all(userId) as Array<{
      id: string;
      name: string;
      hostname: string;
      connection_type: string;
      agent_last_seen_at: string | null;
      agent_version: string | null;
      tags: string;
    }>;

    const filtered =
      Array.isArray(allowedHostIds) ? rows.filter((r) => allowedHostIds.includes(r.id)) : rows;

    return filtered.map((r) => ({
      id: r.id,
      name: r.name,
      hostname: r.hostname,
      connectionType: r.connection_type,
      online: r.connection_type === "ssh" ? false : isAgentOnline(r.agent_last_seen_at),
      agentLastSeenAt: r.agent_last_seen_at,
      agentVersion: r.agent_version,
      tags: parseJsonSafe<string[]>(r.tags, []),
    }));
  }

  public countRecentJobs(userId: string): number {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM remote_jobs WHERE user_id = ? AND started_at >= ?`)
      .get(userId, since) as { cnt: number } | undefined;
    return row?.cnt ?? 0;
  }

  public listResourceAlerts(
    userId: string,
    opts: { hostId?: string; status?: string; limit?: number; allowedHostIds?: string[] | null },
  ): ResourceAlertSummary[] {
    const status = opts.status && opts.status !== "all" ? opts.status : null;
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
    const clauses = ["a.user_id = ?"];
    const params: unknown[] = [userId];

    if (opts.hostId) {
      clauses.push("a.host_id = ?");
      params.push(opts.hostId);
    }
    if (status) {
      clauses.push("a.status = ?");
      params.push(status);
    }

    const rows = this.db
      .prepare(
        `SELECT a.id, a.host_id, h.name AS host_name, a.metric, a.severity, a.value, a.threshold,
                a.message, a.status, a.first_seen_at, a.last_seen_at, a.acknowledged_at, a.resolved_at
         FROM resource_alert_events a
         LEFT JOIN hosts h ON h.id = a.host_id
         WHERE ${clauses.join(" AND ")}
         ORDER BY a.last_seen_at DESC
         LIMIT ?`,
      )
      .all(...params, limit) as Array<{
      id: number;
      host_id: string;
      host_name: string | null;
      metric: string;
      severity: string;
      value: number;
      threshold: number;
      message: string;
      status: string;
      first_seen_at: string;
      last_seen_at: string;
      acknowledged_at: string | null;
      resolved_at: string | null;
    }>;

    const scoped =
      Array.isArray(opts.allowedHostIds)
        ? rows.filter((r) => opts.allowedHostIds!.includes(r.host_id))
        : rows;

    return scoped.map((r) => ({
      id: r.id,
      hostId: r.host_id,
      hostName: r.host_name ?? undefined,
      metric: r.metric,
      severity: r.severity,
      value: r.value,
      threshold: r.threshold,
      message: r.message,
      status: r.status,
      firstSeenAt: r.first_seen_at,
      lastSeenAt: r.last_seen_at,
      acknowledgedAt: r.acknowledged_at,
      resolvedAt: r.resolved_at,
    }));
  }

  public updateResourceAlertStatus(
    userId: string,
    alertId: number,
    nextStatus: "acknowledged" | "resolved",
    actorLabel: string,
    allowedHostIds?: string[] | null,
  ): ResourceAlertSummary | null {
    const existing = this.db
      .prepare(
        `SELECT id, host_id FROM resource_alert_events WHERE id = ? AND user_id = ? LIMIT 1`,
      )
      .get(alertId, userId) as { id: number; host_id: string } | undefined;
    if (!existing) return null;
    if (Array.isArray(allowedHostIds) && !allowedHostIds.includes(existing.host_id)) {
      return null;
    }

    const nowIso = new Date().toISOString();
    if (nextStatus === "acknowledged") {
      this.db
        .prepare(
          `UPDATE resource_alert_events
           SET status = 'acknowledged', acknowledged_at = ?, acknowledged_by = ?
           WHERE id = ? AND user_id = ?`,
        )
        .run(nowIso, actorLabel, alertId, userId);
    } else {
      this.db
        .prepare(
          `UPDATE resource_alert_events
           SET status = 'resolved', resolved_at = ?
           WHERE id = ? AND user_id = ?`,
        )
        .run(nowIso, alertId, userId);
    }

    const updated = this.listResourceAlerts(userId, { status: "all", limit: 100 }).find(
      (a) => a.id === alertId,
    );
    return updated ?? null;
  }

  public listMarketplaceApps(
    userId: string,
    opts: { category?: string; sourceType?: string; installedOnly?: boolean },
  ): MarketplaceAppSummary[] {
    const items = this.db
      .prepare(
        `SELECT id, name, slug, category, app_type, source_type, auth_mode, description,
                endpoint_url, requested_scopes, discovered_tools, verified, downloads_count
         FROM app_marketplace_items
         WHERE is_public = 1 OR publisher_id = ?
         ORDER BY verified DESC, downloads_count DESC`,
      )
      .all(userId) as Array<{
      id: string;
      name: string;
      slug: string;
      category: string;
      app_type: string;
      source_type: string;
      auth_mode: string;
      description: string;
      endpoint_url: string;
      requested_scopes: string;
      discovered_tools: string;
      verified: number;
      downloads_count: number;
    }>;

    const installs = this.db
      .prepare(
        `SELECT app_id, upstream_id, gateway_id, status FROM app_marketplace_installs WHERE user_id = ?`,
      )
      .all(userId) as Array<{
      app_id: string;
      upstream_id: string | null;
      gateway_id: string | null;
      status: string;
    }>;
    const installByApp = new Map(installs.map((i) => [i.app_id, i]));

    const mapped = items.map((item) => {
      const inst = installByApp.get(item.id);
      const tools = parseJsonSafe<MarketplaceAppSummary["discoveredTools"]>(item.discovered_tools, []);
      return {
        id: item.id,
        slug: item.slug,
        name: item.name,
        category: item.category,
        appType: item.app_type || "mcp",
        sourceType: item.source_type === "custom" ? "custom" : "official",
        authMode: item.auth_mode || "manual_token",
        verified: Boolean(item.verified),
        downloadsCount: item.downloads_count,
        toolCount: tools.length,
        installed: Boolean(inst),
        installStatus: inst ? inst.status || "installed" : "not_installed",
        installedGatewayId: inst?.gateway_id ?? null,
        installedUpstreamId: inst?.upstream_id ?? null,
        description: item.description,
        endpointUrl: item.endpoint_url,
        requestedScopes: parseJsonSafe<string[]>(item.requested_scopes, []),
        discoveredTools: tools,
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

  public getMarketplaceApp(userId: string, identifier: string): MarketplaceAppSummary | null {
    const clean = identifier.trim().toLowerCase();
    const apps = this.listMarketplaceApps(userId, {});
    return apps.find((a) => a.id === identifier || a.slug.toLowerCase() === clean) ?? null;
  }

  public listOAuthConnections(userId: string): OAuthConnectionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.app_id, COALESCE(a.name, c.app_id) AS app_name,
                COALESCE(a.slug, c.app_id) AS app_slug, c.label, c.external_account_label,
                c.status, c.granted_scopes, c.expires_at, c.created_at
         FROM app_connections c
         LEFT JOIN app_marketplace_items a ON a.id = c.app_id
         WHERE c.user_id = ? AND c.status != 'revoked'
         ORDER BY c.created_at DESC`,
      )
      .all(userId) as Array<{
      id: string;
      app_id: string;
      app_name: string;
      app_slug: string;
      label: string;
      external_account_label: string;
      status: string;
      granted_scopes: string;
      expires_at: string | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      appId: r.app_id,
      appName: r.app_name,
      appSlug: r.app_slug,
      label: r.label,
      externalAccountLabel: r.external_account_label,
      status: r.status,
      grantedScopes: parseJsonSafe<string[]>(r.granted_scopes, []),
      expiresAt: r.expires_at,
      createdAt: r.created_at,
    }));
  }

  public listGateways(userId: string): GatewaySummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, slug, default_policy, include_builtin_tools, rate_limit_per_min, enabled, firewall_config
         FROM mcp_gateways
         WHERE user_id = ?
         ORDER BY created_at ASC`,
      )
      .all(userId) as Array<{
      id: string;
      name: string;
      slug: string;
      default_policy: string;
      include_builtin_tools: number;
      rate_limit_per_min: number;
      enabled: number;
      firewall_config: string;
    }>;

    return rows.map((r) => {
      const fw = parseJsonSafe<{ enabled?: boolean }>(r.firewall_config, { enabled: true });
      return {
        id: r.id,
        name: r.name,
        slug: r.slug,
        endpointPath: r.slug === "default" ? "/mcp" : `/mcp/g/${r.slug}`,
        defaultPolicy: r.default_policy,
        includeBuiltinTools: Boolean(r.include_builtin_tools),
        rateLimitPerMin: r.rate_limit_per_min,
        enabled: Boolean(r.enabled),
        firewallEnabled: Boolean(fw.enabled ?? true),
      };
    });
  }

  public listGatewayUpstreams(userId: string): GatewayUpstreamSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, slug, transport, endpoint_url, auth_type, enabled, health_status,
                circuit_state, consecutive_failures, circuit_breaker_threshold, rate_limit_per_min,
                discovered_tools, discovered_resources, last_error, last_synced_at
         FROM mcp_gateway_upstreams
         WHERE user_id = ?
         ORDER BY created_at ASC`,
      )
      .all(userId) as Array<{
      id: string;
      name: string;
      slug: string;
      transport: string;
      endpoint_url: string;
      auth_type: string;
      enabled: number;
      health_status: string;
      circuit_state: string;
      consecutive_failures: number;
      circuit_breaker_threshold: number;
      rate_limit_per_min: number;
      discovered_tools: string;
      discovered_resources: string;
      last_error: string;
      last_synced_at: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      transport: r.transport,
      endpointUrl: r.endpoint_url,
      authType: r.auth_type,
      enabled: Boolean(r.enabled),
      healthStatus: r.health_status,
      circuitState: r.circuit_state,
      consecutiveFailures: r.consecutive_failures,
      circuitBreakerThreshold: r.circuit_breaker_threshold,
      rateLimitPerMin: r.rate_limit_per_min,
      toolCount: parseJsonSafe<unknown[]>(r.discovered_tools, []).length,
      resourceCount: parseJsonSafe<unknown[]>(r.discovered_resources, []).length,
      lastError: r.last_error,
      lastSyncedAt: r.last_synced_at,
    }));
  }

  public listGatewayPolicies(userId: string, gatewayId?: string): GatewayPolicySummary[] {
    const clauses = ["user_id = ?"];
    const params: unknown[] = [userId];
    if (gatewayId) {
      clauses.push("gateway_id = ?");
      params.push(gatewayId);
    }
    const rows = this.db
      .prepare(
        `SELECT id, gateway_id, name, client_target, upstream_id, tool_pattern, effect, priority,
                enabled, read_only_only, max_args_bytes
         FROM mcp_gateway_policies
         WHERE ${clauses.join(" AND ")}
         ORDER BY priority ASC, created_at ASC`,
      )
      .all(...params) as Array<{
      id: string;
      gateway_id: string;
      name: string;
      client_target: string;
      upstream_id: string | null;
      tool_pattern: string;
      effect: string;
      priority: number;
      enabled: number;
      read_only_only: number;
      max_args_bytes: number | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      gatewayId: r.gateway_id,
      name: r.name,
      clientTarget: r.client_target || "*",
      upstreamId: r.upstream_id,
      toolPattern: r.tool_pattern,
      effect: r.effect,
      priority: r.priority,
      enabled: Boolean(r.enabled),
      readOnlyOnly: Boolean(r.read_only_only),
      maxArgsBytes: r.max_args_bytes,
    }));
  }

  public queryGatewayAuditLogs(
    userId: string,
    opts: { gatewayId?: string; verdict?: string; toolQuery?: string; limit?: number },
  ): GatewayAuditSummary[] {
    const clauses = ["user_id = ?"];
    const params: unknown[] = [userId];
    if (opts.gatewayId) {
      clauses.push("gateway_id = ?");
      params.push(opts.gatewayId);
    }
    if (opts.verdict) {
      clauses.push("verdict = ?");
      params.push(opts.verdict);
    }
    if (opts.toolQuery) {
      clauses.push("LOWER(namespaced_tool) LIKE ?");
      params.push(`%${opts.toolQuery.toLowerCase()}%`);
    }
    const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
    const rows = this.db
      .prepare(
        `SELECT id, trace_id, gateway_id, actor_label, method, upstream_name, namespaced_tool,
                policy_decision, verdict, status, latency_ms, firewall_flags, error_message, created_at
         FROM mcp_gateway_audit_logs
         WHERE ${clauses.join(" AND ")}
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(...params, limit) as Array<{
      id: number;
      trace_id: string;
      gateway_id: string;
      actor_label: string;
      method: string;
      upstream_name: string;
      namespaced_tool: string;
      policy_decision: string;
      verdict: string;
      status: string;
      latency_ms: number;
      firewall_flags: string;
      error_message: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      traceId: r.trace_id,
      gatewayId: r.gateway_id,
      actorLabel: r.actor_label,
      method: r.method,
      upstreamName: r.upstream_name,
      namespacedTool: r.namespaced_tool,
      policyDecision: r.policy_decision,
      verdict: r.verdict,
      status: r.status,
      latencyMs: r.latency_ms,
      firewallFlags: parseJsonSafe<string[]>(r.firewall_flags, []),
      errorMessage: r.error_message,
      createdAt: r.created_at,
    }));
  }

  public listPendingGatewayApprovals(
    userId: string,
    gatewayId?: string,
  ): GatewayApprovalSummary[] {
    const clauses = ["user_id = ?", "status = 'pending'"];
    const params: unknown[] = [userId];
    if (gatewayId) {
      clauses.push("gateway_id = ?");
      params.push(gatewayId);
    }
    const rows = this.db
      .prepare(
        `SELECT id, gateway_id, upstream_id, namespaced_tool, status, args_summary, requested_at, expires_at
         FROM mcp_gateway_approvals
         WHERE ${clauses.join(" AND ")}
         ORDER BY requested_at DESC
         LIMIT 50`,
      )
      .all(...params) as Array<{
      id: string;
      gateway_id: string;
      upstream_id: string | null;
      namespaced_tool: string;
      status: string;
      args_summary: string;
      requested_at: string;
      expires_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      gatewayId: r.gateway_id,
      upstreamId: r.upstream_id,
      namespacedTool: r.namespaced_tool,
      status: r.status,
      argsSummary: parseJsonSafe<Record<string, unknown>>(r.args_summary, {}),
      requestedAt: r.requested_at,
      expiresAt: r.expires_at,
    }));
  }

  public resetUpstreamCircuit(userId: string, upstreamId: string): GatewayUpstreamSummary | null {
    const existing = this.db
      .prepare(`SELECT id FROM mcp_gateway_upstreams WHERE id = ? AND user_id = ? LIMIT 1`)
      .get(upstreamId, userId) as { id: string } | undefined;
    if (!existing) return null;

    this.db
      .prepare(
        `UPDATE mcp_gateway_upstreams
         SET consecutive_failures = 0,
             circuit_state = 'closed',
             circuit_opened_at = NULL,
             health_status = 'healthy',
             last_error = '',
             updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(new Date().toISOString(), upstreamId, userId);

    return this.listGatewayUpstreams(userId).find((u) => u.id === upstreamId) ?? null;
  }

  public getBillingQuotaStatus(userId: string): BillingQuotaSummary {
    const sub = this.db
      .prepare(
        `SELECT s.status AS sub_status, p.id, p.slug, p.name, p.monthly_price_cents,
                p.max_devices, p.max_gateways, p.max_upstreams, p.max_calls_per_min
         FROM user_subscriptions s
         INNER JOIN subscription_plans p ON p.id = s.plan_id
         WHERE s.user_id = ?
         LIMIT 1`,
      )
      .get(userId) as
      | {
          sub_status: string;
          id: string;
          slug: string;
          name: string;
          monthly_price_cents: number;
          max_devices: number;
          max_gateways: number;
          max_upstreams: number;
          max_calls_per_min: number;
        }
      | undefined;

    const freePlan = !sub
      ? (this.db
          .prepare(
            `SELECT id, slug, name, monthly_price_cents, max_devices, max_gateways, max_upstreams, max_calls_per_min
             FROM subscription_plans WHERE id = 'plan_free' LIMIT 1`,
          )
          .get() as
          | {
              id: string;
              slug: string;
              name: string;
              monthly_price_cents: number;
              max_devices: number;
              max_gateways: number;
              max_upstreams: number;
              max_calls_per_min: number;
            }
          | undefined)
      : undefined;

    const active = sub ?? freePlan;
    const devices = (
      this.db.prepare(`SELECT COUNT(*) AS cnt FROM hosts WHERE user_id = ?`).get(userId) as {
        cnt: number;
      }
    ).cnt;
    const gateways = (
      this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM mcp_gateways WHERE user_id = ?`)
        .get(userId) as { cnt: number }
    ).cnt;
    const upstreams = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM mcp_gateway_upstreams WHERE user_id = ? AND transport != 'builtin'`,
        )
        .get(userId) as { cnt: number }
    ).cnt;

    const lastMinIso = new Date(Date.now() - 60_000).toISOString();
    const last24hIso = new Date(Date.now() - 86_400_000).toISOString();
    const callsPerMin = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM mcp_gateway_audit_logs WHERE user_id = ? AND created_at >= ?`,
        )
        .get(userId, lastMinIso) as { cnt: number }
    ).cnt;
    const calls24h = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM mcp_gateway_audit_logs WHERE user_id = ? AND created_at >= ?`,
        )
        .get(userId, last24hIso) as { cnt: number }
    ).cnt;

    return {
      planId: active?.id ?? "plan_free",
      planSlug: active?.slug ?? "free",
      planName: active?.name ?? "Free",
      monthlyPriceCents: active?.monthly_price_cents ?? 0,
      subscriptionStatus: sub?.sub_status ?? "active",
      limits: {
        maxDevices: active?.max_devices ?? 3,
        maxGateways: active?.max_gateways ?? 1,
        maxUpstreams: active?.max_upstreams ?? 3,
        maxCallsPerMin: active?.max_calls_per_min ?? 30,
      },
      usage: {
        devices,
        gateways,
        upstreams,
        callsPerMin,
        calls24h,
      },
    };
  }

  public listSecretsMetadata(userId: string, scopeFilter?: string): SecretMetadataSummary[] {
    const clauses = ["user_id = ?"];
    const params: unknown[] = [userId];
    if (scopeFilter) {
      clauses.push("scope = ?");
      params.push(scopeFilter);
    }
    const rows = this.db
      .prepare(
        `SELECT id, name, description, type, scope, scope_ref, environment, version, updated_at
         FROM secrets
         WHERE ${clauses.join(" AND ")}
         ORDER BY name ASC`,
      )
      .all(...params) as Array<{
      id: string;
      name: string;
      description: string;
      type: string;
      scope: string;
      scope_ref: string;
      environment: string;
      version: number;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      type: r.type,
      scope: r.scope,
      scopeRef: r.scope_ref,
      environment: r.environment,
      version: r.version,
      updatedAt: r.updated_at,
    }));
  }

  public listJobTemplates(userId: string): JobTemplateSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, description, command, tags, default_environment, updated_at
         FROM job_templates
         WHERE user_id = ?
         ORDER BY name ASC`,
      )
      .all(userId) as Array<{
      id: string;
      name: string;
      description: string;
      command: string;
      tags: string;
      default_environment: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      command: r.command,
      tags: parseJsonSafe<string[]>(r.tags, []),
      defaultEnvironment: r.default_environment,
      updatedAt: r.updated_at,
    }));
  }

  public listJobSchedules(userId: string): JobScheduleSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, command, host_ids, cadence_type, interval_minutes, enabled,
                last_status, last_run_at, next_run_at
         FROM job_schedules
         WHERE user_id = ?
         ORDER BY name ASC`,
      )
      .all(userId) as Array<{
      id: string;
      name: string;
      command: string;
      host_ids: string;
      cadence_type: string;
      interval_minutes: number | null;
      enabled: number;
      last_status: string | null;
      last_run_at: string | null;
      next_run_at: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      command: r.command,
      hostIds: parseJsonSafe<string[]>(r.host_ids, []),
      cadenceType: r.cadence_type,
      intervalMinutes: r.interval_minutes,
      enabled: Boolean(r.enabled),
      lastStatus: r.last_status,
      lastRunAt: r.last_run_at,
      nextRunAt: r.next_run_at,
    }));
  }

  public recordAudit(input: {
    userId: string;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }): void {
    this.db
      .prepare(
        `INSERT INTO audit_events (user_id, actor_type, action, resource_type, resource_id, metadata, created_at)
         VALUES (?, 'mcp', ?, ?, ?, ?, ?)`,
      )
      .run(
        input.userId,
        input.action,
        input.resourceType,
        input.resourceId ?? null,
        JSON.stringify(input.metadata ?? {}),
        new Date().toISOString(),
      );
  }
}
