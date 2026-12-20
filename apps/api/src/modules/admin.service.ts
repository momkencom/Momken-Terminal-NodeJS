import crypto from "node:crypto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { desc, eq, gte } from "drizzle-orm";
import { getDatabase } from "../db";
import {
  appConnections,
  appMarketplaceInstalls,
  appMarketplaceItems,
  auditEvents,
  hosts,
  marketplaceOauthProviders,
  mcpGatewayApprovals,
  mcpGatewayAuditLogs,
  mcpGateways,
  mcpGatewayUpstreams,
  subscriptionPlans,
  users,
  userSubscriptions,
} from "../db/schema";
import { hashPassword } from "../common/crypto";
import { encryptSecret, getEncryptionKey } from "../common/secretbox";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import { validateUpstreamEndpointUrl } from "./mcp-gateway.policy";
import {
  buildMarketplaceSlug,
  normalizeMarketplaceAppType,
  normalizeMarketplaceAuthType,
  parseOpenApiSpecToTools,
} from "./marketplace-scanner";
import {
  getMarketplaceOAuthRedirectUri,
  normalizeProviderKind,
  normalizeScopes,
  resolveOAuthProviderCredentials,
  validateOAuthEndpointUrl,
} from "./marketplace-oauth";
import { buildDailyUsageSeries } from "./quota.service";

const VALID_ROLES = new Set(["user", "auditor", "admin", "super_admin"]);

@Injectable()
export class AdminService {
  getOverview() {
    const { db } = getDatabase();
    const allUsers = db.select({ id: users.id, isActive: users.isActive, role: users.role }).from(users).all();
    const allPlans = db.select().from(subscriptionPlans).all();
    const allSubs = db.select().from(userSubscriptions).all();
    const allApps = db.select({ id: appMarketplaceItems.id, verified: appMarketplaceItems.verified }).from(appMarketplaceItems).all();
    const allInstalls = db.select({ id: appMarketplaceInstalls.id }).from(appMarketplaceInstalls).all();
    const allGateways = db.select().from(mcpGateways).all();
    const allUpstreams = db.select({ id: mcpGatewayUpstreams.id, circuitState: mcpGatewayUpstreams.circuitState }).from(mcpGatewayUpstreams).all();
    const allHosts = db.select({ id: hosts.id }).from(hosts).all();

    const last24hIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const recentGatewayLogs = db
      .select({ status: mcpGatewayAuditLogs.status, verdict: mcpGatewayAuditLogs.verdict })
      .from(mcpGatewayAuditLogs)
      .where(gte(mcpGatewayAuditLogs.createdAt, last24hIso))
      .all();
    const pendingApprovals = db
      .select({ id: mcpGatewayApprovals.id })
      .from(mcpGatewayApprovals)
      .where(eq(mcpGatewayApprovals.status, "pending"))
      .all();

    const planPriceMap = new Map(allPlans.map((p) => [p.id, p.monthlyPriceCents]));
    const estimatedMrrCents = allSubs
      .filter((s) => s.status === "active")
      .reduce((acc, s) => acc + (planPriceMap.get(s.planId) ?? 0), 0);

    const sevenDaysAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const weekGatewayLogs = db
      .select({ createdAt: mcpGatewayAuditLogs.createdAt, verdict: mcpGatewayAuditLogs.verdict })
      .from(mcpGatewayAuditLogs)
      .where(gte(mcpGatewayAuditLogs.createdAt, sevenDaysAgoIso))
      .all();
    const usageSeries = buildDailyUsageSeries(
      weekGatewayLogs.map((l) => l.createdAt),
      weekGatewayLogs.map((l) => l.verdict),
      7,
    );

    const planSubCounts = new Map<string, number>();
    for (const s of allSubs) {
      if (s.status === "active") {
        planSubCounts.set(s.planId, (planSubCounts.get(s.planId) ?? 0) + 1);
      }
    }
    const planDistribution = allPlans.map((p) => {
      const subscribers = planSubCounts.get(p.id) ?? 0;
      return {
        plan_id: p.id,
        name: p.name,
        subscribers,
        mrr_cents: subscribers * p.monthlyPriceCents,
      };
    });

    const allProviders = db.select().from(marketplaceOauthProviders).all();
    const allConnections = db.select({ status: appConnections.status }).from(appConnections).all();

    return {
      users_total: allUsers.length,
      users_active: allUsers.filter((u) => u.isActive).length,
      admins_count: allUsers.filter((u) => u.role === "admin" || u.role === "super_admin").length,
      plans_count: allPlans.length,
      estimated_mrr_cents: estimatedMrrCents,
      marketplace_apps_total: allApps.length,
      marketplace_apps_verified: allApps.filter((a) => a.verified).length,
      marketplace_installs_total: allInstalls.length,
      oauth_providers_total: allProviders.length,
      oauth_providers_configured: allProviders.filter((p) => resolveOAuthProviderCredentials(p).configured).length,
      connections_active: allConnections.filter((c) => c.status === "active").length,
      connections_needs_reauth: allConnections.filter((c) => c.status === "needs_reauth").length,
      gateways_total: allGateways.length,
      upstreams_total: allUpstreams.length,
      circuits_open: allUpstreams.filter((u) => u.circuitState === "open").length,
      devices_total: allHosts.length,
      gateway_calls_24h: recentGatewayLogs.length,
      firewall_blocks_24h: recentGatewayLogs.filter((l) => l.verdict === "blocked_firewall").length,
      pending_approvals: pendingApprovals.length,
      usage_series: usageSeries,
      plan_distribution: planDistribution,
    };
  }

  listUsers() {
    const { db } = getDatabase();
    const userRows = db.select().from(users).orderBy(desc(users.createdAt)).all();
    const subRows = db.select().from(userSubscriptions).all();
    const planRows = db.select().from(subscriptionPlans).all();
    const hostRows = db.select({ userId: hosts.userId }).from(hosts).all();
    const gwRows = db.select({ userId: mcpGateways.userId }).from(mcpGateways).all();

    const subMap = new Map(subRows.map((s) => [s.userId, s]));
    const planMap = new Map(planRows.map((p) => [p.id, p]));
    const hostCountMap = new Map<string, number>();
    const gwCountMap = new Map<string, number>();
    for (const h of hostRows) hostCountMap.set(h.userId, (hostCountMap.get(h.userId) ?? 0) + 1);
    for (const g of gwRows) gwCountMap.set(g.userId, (gwCountMap.get(g.userId) ?? 0) + 1);

    return userRows.map((u) => {
      const sub = subMap.get(u.id);
      const plan = sub ? planMap.get(sub.planId) : undefined;
      return {
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        is_active: u.isActive,
        plan_id: sub?.planId ?? null,
        plan_name: plan?.name ?? null,
        subscription_status: sub?.status ?? "none",
        devices_count: hostCountMap.get(u.id) ?? 0,
        gateways_count: gwCountMap.get(u.id) ?? 0,
        created_at: u.createdAt,
        updated_at: u.updatedAt,
      };
    });
  }

  createUser(adminUserId: string, body: Record<string, unknown>) {
    const email = String(body.email ?? "").trim().toLowerCase();
    if (!email || !email.includes("@") || email.length > 160) {
      throw new BadRequestException("A valid email address is required");
    }
    const name = String(body.name ?? email.split("@")[0]).trim().slice(0, 80) || "User";
    const password = String(body.password ?? "");
    if (password.length < 10) {
      throw new BadRequestException("Password must be at least 10 characters");
    }
    const role = String(body.role ?? "user").trim().toLowerCase();
    if (!VALID_ROLES.has(role)) {
      throw new BadRequestException("role must be user, auditor, admin, or super_admin");
    }
    const { db } = getDatabase();
    const existing = db.select({ id: users.id }).from(users).where(eq(users.email, email)).get();
    if (existing) {
      throw new ConflictException(`A user with email "${email}" already exists`);
    }

    const planId = String(body.plan_id ?? "plan_free").trim() || "plan_free";
    const plan = db
      .select({ id: subscriptionPlans.id })
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.id, planId))
      .get();
    if (!plan) {
      throw new BadRequestException("Selected subscription plan not found");
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);
    db.insert(users)
      .values({
        id,
        email,
        name,
        passwordHash,
        isActive: body.is_active !== false,
        role,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(userSubscriptions)
      .values({ userId: id, planId, status: "active", updatedAt: now })
      .run();

    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.user_created",
      resourceType: "user",
      resourceId: id,
      metadata: { email, role, plan_id: planId },
    });
    return this.listUsers().find((u) => u.id === id);
  }

  updateUser(adminUserId: string, targetUserId: string, body: Record<string, unknown>) {
    const { db } = getDatabase();
    const target = db.select().from(users).where(eq(users.id, targetUserId)).get();
    if (!target) throw new NotFoundException("User not found");

    const now = new Date().toISOString();
    let nextRole = target.role;
    if (body.role !== undefined) {
      const candidate = String(body.role).trim().toLowerCase();
      if (!VALID_ROLES.has(candidate)) {
        throw new BadRequestException("role must be user, auditor, admin, or super_admin");
      }
      nextRole = candidate;
    }
    const nextActive = body.is_active !== undefined ? Boolean(body.is_active) : target.isActive;
    if (targetUserId === adminUserId && !nextActive) {
      throw new BadRequestException("Cannot suspend your own administrator account");
    }

    db.update(users)
      .set({ role: nextRole, isActive: nextActive, updatedAt: now })
      .where(eq(users.id, targetUserId))
      .run();

    if (body.plan_id !== undefined && body.plan_id !== null && String(body.plan_id).trim()) {
      const planId = String(body.plan_id).trim();
      const plan = db.select({ id: subscriptionPlans.id }).from(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).get();
      if (!plan) throw new NotFoundException("Subscription plan not found");
      const status = body.subscription_status ? String(body.subscription_status).trim() : "active";
      db.insert(userSubscriptions)
        .values({ userId: targetUserId, planId, status, updatedAt: now })
        .onConflictDoUpdate({
          target: userSubscriptions.userId,
          set: { planId, status, updatedAt: now },
        })
        .run();
    }

    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.user_updated",
      resourceType: "user",
      resourceId: targetUserId,
      metadata: { role: nextRole, is_active: nextActive, plan_id: body.plan_id ?? null },
    });

    const updated = this.listUsers().find((u) => u.id === targetUserId);
    return updated;
  }

  listPlans() {
    const { db } = getDatabase();
    const plans = db.select().from(subscriptionPlans).all();
    const subs = db.select().from(userSubscriptions).all();
    const countMap = new Map<string, number>();
    for (const s of subs) {
      if (s.status === "active") countMap.set(s.planId, (countMap.get(s.planId) ?? 0) + 1);
    }

    return plans.map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description,
      monthly_price_cents: p.monthlyPriceCents,
      max_devices: p.maxDevices,
      max_gateways: p.maxGateways,
      max_upstreams: p.maxUpstreams,
      max_calls_per_min: p.maxCallsPerMin,
      is_active: p.isActive,
      active_subscribers: countMap.get(p.id) ?? 0,
      created_at: p.createdAt,
      updated_at: p.updatedAt,
    }));
  }

  createPlan(adminUserId: string, body: Record<string, unknown>) {
    const name = String(body.name ?? "").trim().slice(0, 60);
    if (!name) throw new BadRequestException("Plan name is required");
    const slug = buildMarketplaceSlug(name, body.slug ? String(body.slug) : undefined);

    const { db } = getDatabase();
    const conflict = db
      .select({ id: subscriptionPlans.id })
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.slug, slug))
      .get();
    if (conflict) throw new ConflictException(`Plan slug "${slug}" already exists`);

    const id = `plan_${crypto.randomBytes(4).toString("hex")}`;
    const now = new Date().toISOString();
    const record = {
      id,
      slug,
      name,
      description: String(body.description ?? "").trim().slice(0, 240),
      monthlyPriceCents: Math.max(0, Math.round(Number(body.monthly_price_cents ?? 0) || 0)),
      maxDevices: Math.max(1, Math.round(Number(body.max_devices ?? 5) || 5)),
      maxGateways: Math.max(1, Math.round(Number(body.max_gateways ?? 2) || 2)),
      maxUpstreams: Math.max(1, Math.round(Number(body.max_upstreams ?? 5) || 5)),
      maxCallsPerMin: Math.max(10, Math.round(Number(body.max_calls_per_min ?? 60) || 60)),
      isActive: body.is_active !== false,
      createdAt: now,
      updatedAt: now,
    };

    db.insert(subscriptionPlans).values(record).run();
    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.plan_created",
      resourceType: "subscription_plan",
      resourceId: id,
      metadata: { name, slug },
    });
    return this.listPlans().find((p) => p.id === id);
  }

  updatePlan(adminUserId: string, planId: string, body: Record<string, unknown>) {
    const { db } = getDatabase();
    const existing = db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).get();
    if (!existing) throw new NotFoundException("Subscription plan not found");

    const now = new Date().toISOString();
    db.update(subscriptionPlans)
      .set({
        name: body.name !== undefined ? String(body.name).trim().slice(0, 60) || existing.name : existing.name,
        description:
          body.description !== undefined
            ? String(body.description).trim().slice(0, 240)
            : existing.description,
        monthlyPriceCents:
          body.monthly_price_cents !== undefined
            ? Math.max(0, Math.round(Number(body.monthly_price_cents) || 0))
            : existing.monthlyPriceCents,
        maxDevices:
          body.max_devices !== undefined
            ? Math.max(1, Math.round(Number(body.max_devices) || 1))
            : existing.maxDevices,
        maxGateways:
          body.max_gateways !== undefined
            ? Math.max(1, Math.round(Number(body.max_gateways) || 1))
            : existing.maxGateways,
        maxUpstreams:
          body.max_upstreams !== undefined
            ? Math.max(1, Math.round(Number(body.max_upstreams) || 1))
            : existing.maxUpstreams,
        maxCallsPerMin:
          body.max_calls_per_min !== undefined
            ? Math.max(10, Math.round(Number(body.max_calls_per_min) || 10))
            : existing.maxCallsPerMin,
        isActive: body.is_active !== undefined ? Boolean(body.is_active) : existing.isActive,
        updatedAt: now,
      })
      .where(eq(subscriptionPlans.id, planId))
      .run();

    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.plan_updated",
      resourceType: "subscription_plan",
      resourceId: planId,
    });
    return this.listPlans().find((p) => p.id === planId);
  }

  deletePlan(adminUserId: string, planId: string) {
    const { db } = getDatabase();
    const existing = db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).get();
    if (!existing) throw new NotFoundException("Subscription plan not found");

    const subs = db.select({ userId: userSubscriptions.userId }).from(userSubscriptions).where(eq(userSubscriptions.planId, planId)).all();
    if (subs.length > 0) {
      throw new ConflictException(`Cannot delete plan with ${subs.length} assigned user(s); reassign them first`);
    }
    db.delete(subscriptionPlans).where(eq(subscriptionPlans.id, planId)).run();
    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.plan_deleted",
      resourceType: "subscription_plan",
      resourceId: planId,
    });
    return { deleted: true, id: planId };
  }

  listMarketplaceApps() {
    const { db } = getDatabase();
    const rows = db
      .select()
      .from(appMarketplaceItems)
      .orderBy(desc(appMarketplaceItems.createdAt))
      .all();
    return rows.map((item) => ({
      id: item.id,
      name: item.name,
      slug: item.slug,
      category: item.category,
      app_type: item.appType || "mcp",
      description: item.description,
      endpoint_url: item.endpointUrl,
      auth_type: item.authType,
      auth_header_name: item.authHeaderName,
      tool_count: Array.isArray(item.discoveredTools) ? item.discoveredTools.length : 0,
      verified: item.verified,
      is_public: item.isPublic,
      downloads_count: item.downloadsCount,
      created_at: item.createdAt,
      updated_at: item.updatedAt,
    }));
  }

  createMarketplaceApp(adminUserId: string, body: Record<string, unknown>) {
    const appType = normalizeMarketplaceAppType(body.app_type);
    const authType = normalizeMarketplaceAuthType(body.auth_type ?? "api_key");
    let name = String(body.name ?? "").trim().slice(0, 80);
    let description = String(body.description ?? "").trim().slice(0, 400);
    let endpointUrl = String(body.endpoint_url ?? "").trim();
    let discoveredTools = [] as Array<Record<string, unknown>>;
    let openapiSpecJson = "";

    if (appType === "openapi" && body.openapi_spec) {
      const parsed = parseOpenApiSpecToTools(body.openapi_spec, endpointUrl || undefined);
      if (!name) name = parsed.title;
      if (!description) description = parsed.description;
      endpointUrl = endpointUrl || parsed.baseUrl;
      discoveredTools = parsed.tools as unknown as Array<Record<string, unknown>>;
      openapiSpecJson = typeof body.openapi_spec === "string" ? body.openapi_spec : JSON.stringify(body.openapi_spec);
    }

    if (!name) throw new BadRequestException("App name is required");
    try {
      endpointUrl = validateUpstreamEndpointUrl(endpointUrl);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid endpoint URL");
    }

    const baseSlug = buildMarketplaceSlug(name, body.slug ? String(body.slug) : undefined);
    const { db } = getDatabase();
    const conflict = db.select({ id: appMarketplaceItems.id }).from(appMarketplaceItems).where(eq(appMarketplaceItems.slug, baseSlug)).get();
    const slug = conflict ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}` : baseSlug;

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.insert(appMarketplaceItems)
      .values({
        id,
        publisherId: adminUserId,
        name,
        slug,
        category: String(body.category ?? "developer_tools").trim().slice(0, 50) || "developer_tools",
        appType,
        description,
        manifestUrl: appType === "mcp" ? `${endpointUrl.replace(/\/+$/, "")}/.well-known/mcp.json` : "",
        endpointUrl,
        authType,
        authHeaderName: String(body.auth_header_name ?? "").trim().slice(0, 64),
        capabilities: appType === "openapi" ? ["tools", "openapi"] : ["tools", "resources"],
        discoveredTools: discoveredTools as never,
        openapiSpecJson,
        verified: body.verified !== false,
        isPublic: body.is_public !== false,
        downloadsCount: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.marketplace_created",
      resourceType: "app_marketplace_item",
      resourceId: id,
      metadata: { name, slug, app_type: appType, auth_type: authType },
    });

    return this.listMarketplaceApps().find((a) => a.id === id);
  }

  updateMarketplaceApp(adminUserId: string, appId: string, body: Record<string, unknown>) {
    const { db } = getDatabase();
    const existing = db.select().from(appMarketplaceItems).where(eq(appMarketplaceItems.id, appId)).get();
    if (!existing) throw new NotFoundException("Marketplace app not found");

    const now = new Date().toISOString();
    db.update(appMarketplaceItems)
      .set({
        name: body.name !== undefined ? String(body.name).trim().slice(0, 80) || existing.name : existing.name,
        description:
          body.description !== undefined ? String(body.description).trim().slice(0, 400) : existing.description,
        category:
          body.category !== undefined ? String(body.category).trim().slice(0, 50) || existing.category : existing.category,
        verified: body.verified !== undefined ? Boolean(body.verified) : existing.verified,
        isPublic: body.is_public !== undefined ? Boolean(body.is_public) : existing.isPublic,
        updatedAt: now,
      })
      .where(eq(appMarketplaceItems.id, appId))
      .run();

    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.marketplace_updated",
      resourceType: "app_marketplace_item",
      resourceId: appId,
      metadata: { verified: body.verified, is_public: body.is_public },
    });

    return this.listMarketplaceApps().find((a) => a.id === appId);
  }

  deleteMarketplaceApp(adminUserId: string, appId: string) {
    const { db } = getDatabase();
    const existing = db.select().from(appMarketplaceItems).where(eq(appMarketplaceItems.id, appId)).get();
    if (!existing) throw new NotFoundException("Marketplace app not found");
    db.delete(appMarketplaceItems).where(eq(appMarketplaceItems.id, appId)).run();
    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.marketplace_deleted",
      resourceType: "app_marketplace_item",
      resourceId: appId,
      metadata: { name: existing.name },
    });
    return { deleted: true, id: appId };
  }

  listGateways() {
    const { db } = getDatabase();
    const gwRows = db.select().from(mcpGateways).orderBy(desc(mcpGateways.createdAt)).all();
    const ownerRows = db.select({ id: users.id, email: users.email, name: users.name }).from(users).all();
    const ownerMap = new Map(ownerRows.map((o) => [o.id, o]));
    return gwRows.map((g) => ({
      id: g.id,
      name: g.name,
      slug: g.slug,
      owner_email: ownerMap.get(g.userId)?.email ?? g.userId,
      default_policy: g.defaultPolicy,
      rate_limit_per_min: g.rateLimitPerMin,
      enabled: g.enabled,
      firewall_enabled: g.firewallConfig?.enabled !== false,
      created_at: g.createdAt,
    }));
  }

  listAuditEvents() {
    const { db } = getDatabase();
    const events = db.select().from(auditEvents).orderBy(desc(auditEvents.id)).limit(80).all();
    const userRows = db.select({ id: users.id, email: users.email }).from(users).all();
    const userMap = new Map(userRows.map((u) => [u.id, u.email]));
    return events.map((ev) => ({
      id: ev.id,
      user_email: userMap.get(ev.userId) ?? ev.userId,
      actor_type: ev.actorType,
      action: ev.action,
      resource_type: ev.resourceType,
      resource_id: ev.resourceId,
      metadata: ev.metadata,
      created_at: ev.createdAt,
    }));
  }

  listOAuthProviders() {
    const { db } = getDatabase();
    const apps = db.select().from(appMarketplaceItems).all();
    const appMap = new Map(apps.map((a) => [a.id, a]));
    const providers = db.select().from(marketplaceOauthProviders).all();
    const conns = db
      .select({ appId: appConnections.appId, status: appConnections.status })
      .from(appConnections)
      .all();

    const activeCount = new Map<string, number>();
    const reauthCount = new Map<string, number>();
    for (const c of conns) {
      if (c.status === "active") activeCount.set(c.appId, (activeCount.get(c.appId) ?? 0) + 1);
      if (c.status === "needs_reauth") reauthCount.set(c.appId, (reauthCount.get(c.appId) ?? 0) + 1);
    }

    const callbackUrl = getMarketplaceOAuthRedirectUri();
    return providers.map((p) => {
      const app = appMap.get(p.appId);
      const resolved = resolveOAuthProviderCredentials(p);
      return {
        id: p.id,
        app_id: p.appId,
        app_name: app?.name ?? p.providerKey,
        app_slug: app?.slug ?? p.providerKey,
        provider_key: p.providerKey,
        provider_kind: p.providerKind,
        authorize_url: p.authorizeUrl,
        token_url: p.tokenUrl,
        revoke_url: p.revokeUrl,
        userinfo_url: p.userinfoUrl,
        client_id: resolved.source === "database" ? p.clientId : resolved.clientId,
        has_client_secret: Boolean(p.clientSecretCiphertext),
        env_prefix: p.envPrefix,
        configured: resolved.configured,
        source: resolved.source,
        default_scopes: Array.isArray(p.defaultScopes) ? p.defaultScopes : [],
        use_pkce: p.usePkce,
        enabled: p.enabled,
        callback_url: callbackUrl,
        active_connections: activeCount.get(p.appId) ?? 0,
        needs_reauth_connections: reauthCount.get(p.appId) ?? 0,
        updated_at: p.updatedAt,
      };
    });
  }

  upsertOAuthProvider(adminUserId: string, appId: string, body: Record<string, unknown>) {
    const { db } = getDatabase();
    const app = db.select().from(appMarketplaceItems).where(eq(appMarketplaceItems.id, appId)).get();
    if (!app) {
      throw new NotFoundException("Marketplace app not found");
    }

    const existing = db
      .select()
      .from(marketplaceOauthProviders)
      .where(eq(marketplaceOauthProviders.appId, appId))
      .get();

    const authorizeUrlRaw =
      body.authorize_url !== undefined ? String(body.authorize_url) : existing?.authorizeUrl ?? "";
    const tokenUrlRaw =
      body.token_url !== undefined ? String(body.token_url) : existing?.tokenUrl ?? "";

    let authorizeUrl = "";
    let tokenUrl = "";
    try {
      authorizeUrl = validateOAuthEndpointUrl(authorizeUrlRaw);
      tokenUrl = validateOAuthEndpointUrl(tokenUrlRaw);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid OAuth URL");
    }

    let revokeUrl = existing?.revokeUrl ?? "";
    if (body.revoke_url !== undefined) {
      const trimmed = String(body.revoke_url).trim();
      if (trimmed) {
        try {
          revokeUrl = validateOAuthEndpointUrl(trimmed);
        } catch (err) {
          throw new BadRequestException(err instanceof Error ? err.message : "Invalid revoke URL");
        }
      } else {
        revokeUrl = "";
      }
    }

    let userinfoUrl = existing?.userinfoUrl ?? "";
    if (body.userinfo_url !== undefined) {
      const trimmed = String(body.userinfo_url).trim();
      if (trimmed) {
        try {
          userinfoUrl = validateOAuthEndpointUrl(trimmed);
        } catch (err) {
          throw new BadRequestException(err instanceof Error ? err.message : "Invalid userinfo URL");
        }
      } else {
        userinfoUrl = "";
      }
    }

    const providerKey = String(body.provider_key ?? existing?.providerKey ?? app.slug)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "")
      .slice(0, 40) || "custom";
    const providerKind = normalizeProviderKind(body.provider_kind ?? existing?.providerKind ?? "oauth2");
    const envPrefix = String(body.env_prefix ?? existing?.envPrefix ?? "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, "")
      .slice(0, 32);
    const clientId =
      body.client_id !== undefined ? String(body.client_id).trim().slice(0, 200) : existing?.clientId ?? "";
    const rawSecret = typeof body.client_secret === "string" ? body.client_secret.trim() : "";
    const clientSecretCiphertext = rawSecret
      ? encryptSecret(getEncryptionKey(), rawSecret)
      : existing?.clientSecretCiphertext ?? "";
    const defaultScopes =
      body.default_scopes !== undefined
        ? normalizeScopes(body.default_scopes)
        : existing?.defaultScopes ?? [];
    const usePkce = body.use_pkce !== undefined ? Boolean(body.use_pkce) : existing?.usePkce ?? true;
    const enabled = body.enabled !== undefined ? Boolean(body.enabled) : existing?.enabled ?? true;
    const now = new Date().toISOString();

    if (existing) {
      db.update(marketplaceOauthProviders)
        .set({
          providerKey,
          providerKind,
          authorizeUrl,
          tokenUrl,
          revokeUrl,
          userinfoUrl,
          clientId,
          clientSecretCiphertext,
          envPrefix,
          defaultScopes,
          usePkce,
          enabled,
          updatedAt: now,
        })
        .where(eq(marketplaceOauthProviders.id, existing.id))
        .run();
    } else {
      db.insert(marketplaceOauthProviders)
        .values({
          id: `oauthp_${crypto.randomBytes(6).toString("hex")}`,
          appId,
          providerKey,
          providerKind,
          authorizeUrl,
          tokenUrl,
          revokeUrl,
          userinfoUrl,
          clientId,
          clientSecretCiphertext,
          envPrefix,
          defaultScopes,
          usePkce,
          enabled,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    // Ensure the Marketplace app reflects official managed_oauth mode
    db.update(appMarketplaceItems)
      .set({
        sourceType: "official",
        authMode: "managed_oauth",
        authType: "oauth2",
        requestedScopes: defaultScopes,
        updatedAt: now,
      })
      .where(eq(appMarketplaceItems.id, appId))
      .run();

    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.oauth_provider_updated",
      resourceType: "marketplace_oauth_provider",
      resourceId: appId,
      metadata: {
        provider_key: providerKey,
        provider_kind: providerKind,
        enabled,
        secret_updated: Boolean(rawSecret),
      },
    });

    return this.listOAuthProviders().find((p) => p.app_id === appId);
  }

  resetOAuthProviderSecret(adminUserId: string, appId: string) {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(marketplaceOauthProviders)
      .where(eq(marketplaceOauthProviders.appId, appId))
      .get();
    if (!existing) {
      throw new NotFoundException("OAuth provider not found");
    }
    const now = new Date().toISOString();
    db.update(marketplaceOauthProviders)
      .set({ clientSecretCiphertext: "", updatedAt: now })
      .where(eq(marketplaceOauthProviders.id, existing.id))
      .run();

    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.oauth_provider_secret_reset",
      resourceType: "marketplace_oauth_provider",
      resourceId: appId,
    });

    return this.listOAuthProviders().find((p) => p.app_id === appId);
  }

  listOAuthConnections() {
    const { db } = getDatabase();
    const conns = db.select().from(appConnections).orderBy(desc(appConnections.updatedAt)).all();
    const userRows = db.select({ id: users.id, email: users.email, name: users.name }).from(users).all();
    const appRows = db.select({ id: appMarketplaceItems.id, name: appMarketplaceItems.name }).from(appMarketplaceItems).all();
    const provRows = db.select({ appId: marketplaceOauthProviders.appId, providerKey: marketplaceOauthProviders.providerKey }).from(marketplaceOauthProviders).all();

    const userMap = new Map(userRows.map((u) => [u.id, u]));
    const appMap = new Map(appRows.map((a) => [a.id, a]));
    const provMap = new Map(provRows.map((p) => [p.appId, p]));

    return conns.map((c) => ({
      id: c.id,
      user_id: c.userId,
      user_email: userMap.get(c.userId)?.email ?? c.userId,
      user_name: userMap.get(c.userId)?.name ?? "",
      app_id: c.appId,
      app_name: appMap.get(c.appId)?.name ?? c.appId,
      provider_key: provMap.get(c.appId)?.providerKey ?? "oauth",
      external_account_label: c.externalAccountLabel,
      scopes: Array.isArray(c.grantedScopes) ? c.grantedScopes : [],
      status: c.status,
      expires_at: c.expiresAt,
      last_error: c.lastError || "",
      updated_at: c.updatedAt,
    }));
  }

  forceDisconnectOAuthConnection(adminUserId: string, connectionId: string) {
    const { db } = getDatabase();
    const conn = db
      .select()
      .from(appConnections)
      .where(eq(appConnections.id, connectionId))
      .get();
    if (!conn) {
      throw new NotFoundException("OAuth connection not found");
    }

    const now = new Date().toISOString();
    // Unbind any install referencing this connection so gateway stops injecting revoked tokens
    db.update(appMarketplaceInstalls)
      .set({ connectionId: null, status: "installed" })
      .where(eq(appMarketplaceInstalls.connectionId, connectionId))
      .run();

    db.delete(appConnections).where(eq(appConnections.id, connectionId)).run();

    recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.oauth_connection_revoked",
      resourceType: "app_connection",
      resourceId: connectionId,
      metadata: {
        target_user_id: conn.userId,
        app_id: conn.appId,
        account_label: conn.externalAccountLabel,
        revoked_at: now,
      },
    });
    return { deleted: true, id: connectionId };
  }
}
