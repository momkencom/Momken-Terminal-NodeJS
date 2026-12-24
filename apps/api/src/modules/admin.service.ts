import crypto from "node:crypto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { desc, eq, gt, gte, inArray } from "drizzle-orm";
import { firstRow, getAsyncDb, pingActiveDatabase } from "../db";
import { invalidateSessionCache, invalidateUserSessionsCache } from "../common/auth.guard";
import { hashPassword } from "../common/crypto";
import { encryptSecret, getEncryptionKey } from "../common/secretbox";
import { isAgentOnline, recordAuditEvent } from "../terminal-engine/host-loader";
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
import { collectSystemStatus } from "./system-status";

const VALID_ROLES = new Set(["user", "auditor", "admin", "super_admin"]);

@Injectable()
export class AdminService {
  async getOverview() {
    const { db, tables } = getAsyncDb();
    const last24hIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const sevenDaysAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();

    const [
      allUsers,
      allPlans,
      allSubs,
      allApps,
      allInstalls,
      allGateways,
      allUpstreams,
      allHosts,
      recentGatewayLogs,
      pendingApprovals,
      weekGatewayLogs,
      allProviders,
      allConnections,
      activeAlertRows,
      runningJobRows,
    ] = await Promise.all([
      db
        .select({
          id: tables.users.id,
          isActive: tables.users.isActive,
          role: tables.users.role,
        })
        .from(tables.users),
      db.select().from(tables.subscriptionPlans),
      db.select().from(tables.userSubscriptions),
      db
        .select({
          id: tables.appMarketplaceItems.id,
          verified: tables.appMarketplaceItems.verified,
        })
        .from(tables.appMarketplaceItems),
      db.select({ id: tables.appMarketplaceInstalls.id }).from(tables.appMarketplaceInstalls),
      db.select().from(tables.mcpGateways),
      db
        .select({
          id: tables.mcpGatewayUpstreams.id,
          circuitState: tables.mcpGatewayUpstreams.circuitState,
        })
        .from(tables.mcpGatewayUpstreams),
      db
        .select({
          id: tables.hosts.id,
          agentLastSeenAt: tables.hosts.agentLastSeenAt,
        })
        .from(tables.hosts),
      db
        .select({
          status: tables.mcpGatewayAuditLogs.status,
          verdict: tables.mcpGatewayAuditLogs.verdict,
        })
        .from(tables.mcpGatewayAuditLogs)
        .where(gte(tables.mcpGatewayAuditLogs.createdAt, last24hIso)),
      db
        .select({ id: tables.mcpGatewayApprovals.id })
        .from(tables.mcpGatewayApprovals)
        .where(eq(tables.mcpGatewayApprovals.status, "pending")),
      db
        .select({
          createdAt: tables.mcpGatewayAuditLogs.createdAt,
          verdict: tables.mcpGatewayAuditLogs.verdict,
        })
        .from(tables.mcpGatewayAuditLogs)
        .where(gte(tables.mcpGatewayAuditLogs.createdAt, sevenDaysAgoIso)),
      db.select().from(tables.marketplaceOauthProviders),
      db.select({ status: tables.appConnections.status }).from(tables.appConnections),
      db
        .select({ id: tables.resourceAlertEvents.id })
        .from(tables.resourceAlertEvents)
        .where(eq(tables.resourceAlertEvents.status, "active")),
      db
        .select({ id: tables.remoteJobs.id })
        .from(tables.remoteJobs)
        .where(inArray(tables.remoteJobs.status, ["running", "stopping"])),
    ]);

    const planPriceMap = new Map(allPlans.map((p) => [p.id, p.monthlyPriceCents]));
    const estimatedMrrCents = allSubs
      .filter((s) => s.status === "active")
      .reduce((acc, s) => acc + (planPriceMap.get(s.planId) ?? 0), 0);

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
      oauth_providers_configured: allProviders.filter(
        (p) => resolveOAuthProviderCredentials(p).configured,
      ).length,
      connections_active: allConnections.filter((c) => c.status === "active").length,
      connections_needs_reauth: allConnections.filter((c) => c.status === "needs_reauth").length,
      gateways_total: allGateways.length,
      upstreams_total: allUpstreams.length,
      circuits_open: allUpstreams.filter((u) => u.circuitState === "open").length,
      devices_total: allHosts.length,
      agents_online: allHosts.filter((h) => isAgentOnline(h)).length,
      active_alerts: activeAlertRows.length,
      running_jobs: runningJobRows.length,
      gateway_calls_24h: recentGatewayLogs.length,
      firewall_blocks_24h: recentGatewayLogs.filter((l) => l.verdict === "blocked_firewall").length,
      pending_approvals: pendingApprovals.length,
      usage_series: usageSeries,
      plan_distribution: planDistribution,
      updated_at: new Date().toISOString(),
    };
  }

  async listUsers() {
    const { db, tables } = getAsyncDb();
    const [userRows, subRows, planRows, hostRows, gwRows] = await Promise.all([
      db.select().from(tables.users).orderBy(desc(tables.users.createdAt)),
      db.select().from(tables.userSubscriptions),
      db.select().from(tables.subscriptionPlans),
      db.select({ userId: tables.hosts.userId }).from(tables.hosts),
      db.select({ userId: tables.mcpGateways.userId }).from(tables.mcpGateways),
    ]);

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

  async createUser(adminUserId: string, body: Record<string, unknown>) {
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

    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select({ id: tables.users.id })
        .from(tables.users)
        .where(eq(tables.users.email, email))
        .limit(1),
    );
    if (existing) {
      throw new ConflictException(`A user with email "${email}" already exists`);
    }

    const planId = String(body.plan_id ?? "plan_free").trim() || "plan_free";
    const plan = firstRow(
      await db
        .select({ id: tables.subscriptionPlans.id })
        .from(tables.subscriptionPlans)
        .where(eq(tables.subscriptionPlans.id, planId))
        .limit(1),
    );
    if (!plan) {
      throw new BadRequestException("Selected subscription plan not found");
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);

    await db.transaction(async (tx) => {
      await tx.insert(tables.users).values({
        id,
        email,
        name,
        passwordHash,
        isActive: body.is_active !== false,
        role,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(tables.userSubscriptions).values({
        userId: id,
        planId,
        status: "active",
        updatedAt: now,
      });
    });

    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.user_created",
      resourceType: "user",
      resourceId: id,
      metadata: { email, role, plan_id: planId },
    });
    const usersList = await this.listUsers();
    return usersList.find((u) => u.id === id);
  }

  async updateUser(adminUserId: string, targetUserId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const target = firstRow(
      await db.select().from(tables.users).where(eq(tables.users.id, targetUserId)).limit(1),
    );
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
    const nextName =
      body.name !== undefined ? String(body.name).trim().slice(0, 80) || target.name : target.name;
    if (targetUserId === adminUserId && !nextActive) {
      throw new BadRequestException("Cannot suspend your own administrator account");
    }
    if (
      targetUserId === adminUserId &&
      nextRole !== "admin" &&
      nextRole !== "super_admin"
    ) {
      throw new BadRequestException("Cannot remove administrator privileges from your own account");
    }

    await db
      .update(tables.users)
      .set({ name: nextName, role: nextRole, isActive: nextActive, updatedAt: now })
      .where(eq(tables.users.id, targetUserId));

    if (body.plan_id !== undefined && body.plan_id !== null && String(body.plan_id).trim()) {
      const planId = String(body.plan_id).trim();
      const plan = firstRow(
        await db
          .select({ id: tables.subscriptionPlans.id })
          .from(tables.subscriptionPlans)
          .where(eq(tables.subscriptionPlans.id, planId))
          .limit(1),
      );
      if (!plan) throw new NotFoundException("Subscription plan not found");
      const status = body.subscription_status ? String(body.subscription_status).trim() : "active";
      await db
        .insert(tables.userSubscriptions)
        .values({ userId: targetUserId, planId, status, updatedAt: now })
        .onConflictDoUpdate({
          target: tables.userSubscriptions.userId,
          set: { planId, status, updatedAt: now },
        });
    }

    if (body.role !== undefined || body.is_active !== undefined) {
      await invalidateUserSessionsCache(targetUserId);
    }

    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.user_updated",
      resourceType: "user",
      resourceId: targetUserId,
      metadata: { role: nextRole, is_active: nextActive, plan_id: body.plan_id ?? null },
    });

    const usersList = await this.listUsers();
    return usersList.find((u) => u.id === targetUserId);
  }

  async listPlans() {
    const { db, tables } = getAsyncDb();
    const [plans, subs] = await Promise.all([
      db.select().from(tables.subscriptionPlans),
      db.select().from(tables.userSubscriptions),
    ]);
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

  async createPlan(adminUserId: string, body: Record<string, unknown>) {
    const name = String(body.name ?? "").trim().slice(0, 60);
    if (!name) throw new BadRequestException("Plan name is required");
    const slug = buildMarketplaceSlug(name, body.slug ? String(body.slug) : undefined);

    const { db, tables } = getAsyncDb();
    const conflict = firstRow(
      await db
        .select({ id: tables.subscriptionPlans.id })
        .from(tables.subscriptionPlans)
        .where(eq(tables.subscriptionPlans.slug, slug))
        .limit(1),
    );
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

    await db.insert(tables.subscriptionPlans).values(record);
    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.plan_created",
      resourceType: "subscription_plan",
      resourceId: id,
      metadata: { name, slug },
    });
    const plans = await this.listPlans();
    return plans.find((p) => p.id === id);
  }

  async updatePlan(adminUserId: string, planId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.subscriptionPlans)
        .where(eq(tables.subscriptionPlans.id, planId))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Subscription plan not found");

    const now = new Date().toISOString();
    await db
      .update(tables.subscriptionPlans)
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
      .where(eq(tables.subscriptionPlans.id, planId));

    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.plan_updated",
      resourceType: "subscription_plan",
      resourceId: planId,
    });
    const plans = await this.listPlans();
    return plans.find((p) => p.id === planId);
  }

  async deletePlan(adminUserId: string, planId: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.subscriptionPlans)
        .where(eq(tables.subscriptionPlans.id, planId))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Subscription plan not found");

    const subs = await db
      .select({ userId: tables.userSubscriptions.userId })
      .from(tables.userSubscriptions)
      .where(eq(tables.userSubscriptions.planId, planId));
    if (subs.length > 0) {
      throw new ConflictException(`Cannot delete plan with ${subs.length} assigned user(s); reassign them first`);
    }
    await db.delete(tables.subscriptionPlans).where(eq(tables.subscriptionPlans.id, planId));
    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.plan_deleted",
      resourceType: "subscription_plan",
      resourceId: planId,
    });
    return { deleted: true, id: planId };
  }

  async listMarketplaceApps() {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.appMarketplaceItems)
      .orderBy(desc(tables.appMarketplaceItems.createdAt));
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

  async createMarketplaceApp(adminUserId: string, body: Record<string, unknown>) {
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
    const { db, tables } = getAsyncDb();
    const conflict = firstRow(
      await db
        .select({ id: tables.appMarketplaceItems.id })
        .from(tables.appMarketplaceItems)
        .where(eq(tables.appMarketplaceItems.slug, baseSlug))
        .limit(1),
    );
    const slug = conflict ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}` : baseSlug;

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.insert(tables.appMarketplaceItems).values({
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
    });

    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.marketplace_created",
      resourceType: "app_marketplace_item",
      resourceId: id,
      metadata: { name, slug, app_type: appType, auth_type: authType },
    });

    const apps = await this.listMarketplaceApps();
    return apps.find((a) => a.id === id);
  }

  async updateMarketplaceApp(adminUserId: string, appId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.appMarketplaceItems)
        .where(eq(tables.appMarketplaceItems.id, appId))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Marketplace app not found");

    const now = new Date().toISOString();
    await db
      .update(tables.appMarketplaceItems)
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
      .where(eq(tables.appMarketplaceItems.id, appId));

    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.marketplace_updated",
      resourceType: "app_marketplace_item",
      resourceId: appId,
      metadata: { verified: body.verified, is_public: body.is_public },
    });

    const apps = await this.listMarketplaceApps();
    return apps.find((a) => a.id === appId);
  }

  async deleteMarketplaceApp(adminUserId: string, appId: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.appMarketplaceItems)
        .where(eq(tables.appMarketplaceItems.id, appId))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Marketplace app not found");
    await db.delete(tables.appMarketplaceItems).where(eq(tables.appMarketplaceItems.id, appId));
    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.marketplace_deleted",
      resourceType: "app_marketplace_item",
      resourceId: appId,
      metadata: { name: existing.name },
    });
    return { deleted: true, id: appId };
  }

  async listGateways() {
    const { db, tables } = getAsyncDb();
    const [gwRows, ownerRows, bindingRows] = await Promise.all([
      db.select().from(tables.mcpGateways).orderBy(desc(tables.mcpGateways.createdAt)),
      db
        .select({
          id: tables.users.id,
          email: tables.users.email,
          name: tables.users.name,
        })
        .from(tables.users),
      db
        .select({ gatewayId: tables.mcpGatewayBindings.gatewayId })
        .from(tables.mcpGatewayBindings),
    ]);
    const ownerMap = new Map(ownerRows.map((o) => [o.id, o]));
    const upstreamCountMap = new Map<string, number>();
    for (const b of bindingRows) {
      upstreamCountMap.set(b.gatewayId, (upstreamCountMap.get(b.gatewayId) ?? 0) + 1);
    }
    return gwRows.map((g) => ({
      id: g.id,
      name: g.name,
      slug: g.slug,
      owner_email: ownerMap.get(g.userId)?.email ?? g.userId,
      default_policy: g.defaultPolicy,
      rate_limit_per_min: g.rateLimitPerMin,
      enabled: g.enabled,
      firewall_enabled: g.firewallConfig?.enabled !== false,
      upstreams_count: upstreamCountMap.get(g.id) ?? 0,
      created_at: g.createdAt,
      updated_at: g.updatedAt,
    }));
  }

  async updateGateway(adminUserId: string, gatewayId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.mcpGateways)
        .where(eq(tables.mcpGateways.id, gatewayId))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Gateway not found");

    const allowedPolicies = new Set(["allow", "deny", "require_approval"]);
    const nextPolicy =
      body.default_policy !== undefined
        ? String(body.default_policy).trim().toLowerCase()
        : existing.defaultPolicy;
    if (!allowedPolicies.has(nextPolicy)) {
      throw new BadRequestException("default_policy must be allow, deny, or require_approval");
    }

    const nextRateLimit =
      body.rate_limit_per_min !== undefined
        ? Math.min(10_000, Math.max(1, Math.round(Number(body.rate_limit_per_min) || existing.rateLimitPerMin)))
        : existing.rateLimitPerMin;
    const nextEnabled = body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled;
    const prevFirewall = existing.firewallConfig ?? {
      enabled: true,
      blockCredentialPatterns: true,
      blockPrivateNetworkArgs: true,
      redactSecretsInResponses: true,
      redactSecretsInAudit: true,
      blockedKeywords: [],
    };
    const nextFirewall = {
      ...prevFirewall,
      enabled:
        body.firewall_enabled !== undefined
          ? Boolean(body.firewall_enabled)
          : prevFirewall.enabled !== false,
    };
    const now = new Date().toISOString();

    await db
      .update(tables.mcpGateways)
      .set({
        defaultPolicy: nextPolicy,
        rateLimitPerMin: nextRateLimit,
        enabled: nextEnabled,
        firewallConfig: nextFirewall,
        updatedAt: now,
      })
      .where(eq(tables.mcpGateways.id, gatewayId));

    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.gateway_updated",
      resourceType: "mcp_gateway",
      resourceId: gatewayId,
      metadata: {
        enabled: nextEnabled,
        firewall_enabled: nextFirewall.enabled,
        default_policy: nextPolicy,
        rate_limit_per_min: nextRateLimit,
      },
    });

    const list = await this.listGateways();
    return list.find((g) => g.id === gatewayId);
  }

  async listGatewayUpstreams(circuitState?: string) {
    const { db, tables } = getAsyncDb();
    const [upstreamRows, bindingRows, gatewayRows, ownerRows] = await Promise.all([
      db.select({
        id: tables.mcpGatewayUpstreams.id,
        userId: tables.mcpGatewayUpstreams.userId,
        name: tables.mcpGatewayUpstreams.name,
        slug: tables.mcpGatewayUpstreams.slug,
        transport: tables.mcpGatewayUpstreams.transport,
        enabled: tables.mcpGatewayUpstreams.enabled,
        healthStatus: tables.mcpGatewayUpstreams.healthStatus,
        lastError: tables.mcpGatewayUpstreams.lastError,
        lastSyncedAt: tables.mcpGatewayUpstreams.lastSyncedAt,
        rateLimitPerMin: tables.mcpGatewayUpstreams.rateLimitPerMin,
        circuitBreakerThreshold: tables.mcpGatewayUpstreams.circuitBreakerThreshold,
        consecutiveFailures: tables.mcpGatewayUpstreams.consecutiveFailures,
        circuitState: tables.mcpGatewayUpstreams.circuitState,
        circuitOpenedAt: tables.mcpGatewayUpstreams.circuitOpenedAt,
        updatedAt: tables.mcpGatewayUpstreams.updatedAt,
      }).from(tables.mcpGatewayUpstreams),
      db.select({
        gatewayId: tables.mcpGatewayBindings.gatewayId,
        upstreamId: tables.mcpGatewayBindings.upstreamId,
      }).from(tables.mcpGatewayBindings),
      db.select({
        id: tables.mcpGateways.id,
        name: tables.mcpGateways.name,
        slug: tables.mcpGateways.slug,
      }).from(tables.mcpGateways),
      db.select({
        id: tables.users.id,
        email: tables.users.email,
      }).from(tables.users),
    ]);

    const ownerMap = new Map(ownerRows.map((o) => [o.id, o.email]));
    const gatewayMap = new Map(gatewayRows.map((g) => [g.id, g]));
    const bindingsByUpstream = new Map<string, Array<{ id: string; name: string; slug: string }>>();
    for (const b of bindingRows) {
      const gw = gatewayMap.get(b.gatewayId);
      if (!gw) continue;
      const list = bindingsByUpstream.get(b.upstreamId) ?? [];
      list.push(gw);
      bindingsByUpstream.set(b.upstreamId, list);
    }

    const filterState = (circuitState ?? "").trim().toLowerCase();
    const mapped = upstreamRows
      .map((u) => ({
        id: u.id,
        name: u.name,
        slug: u.slug,
        transport: u.transport,
        enabled: u.enabled,
        health_status: u.healthStatus,
        circuit_state: u.circuitState,
        consecutive_failures: u.consecutiveFailures,
        circuit_breaker_threshold: u.circuitBreakerThreshold,
        circuit_opened_at: u.circuitOpenedAt,
        last_error: u.lastError || "",
        last_synced_at: u.lastSyncedAt,
        rate_limit_per_min: u.rateLimitPerMin,
        owner_email: ownerMap.get(u.userId) ?? u.userId,
        gateways: bindingsByUpstream.get(u.id) ?? [],
        updated_at: u.updatedAt,
      }))
      .filter((u) => {
        if (!filterState || filterState === "all") return true;
        return u.circuit_state.toLowerCase() === filterState;
      });

    mapped.sort((a, b) => {
      const aOpen = a.circuit_state === "open" ? 0 : 1;
      const bOpen = b.circuit_state === "open" ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      if (b.consecutive_failures !== a.consecutive_failures) {
        return b.consecutive_failures - a.consecutive_failures;
      }
      return b.updated_at.localeCompare(a.updated_at);
    });

    return mapped;
  }

  async resetUpstreamCircuit(adminUserId: string, upstreamId: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select({
          id: tables.mcpGatewayUpstreams.id,
          userId: tables.mcpGatewayUpstreams.userId,
          slug: tables.mcpGatewayUpstreams.slug,
          name: tables.mcpGatewayUpstreams.name,
          circuitState: tables.mcpGatewayUpstreams.circuitState,
          consecutiveFailures: tables.mcpGatewayUpstreams.consecutiveFailures,
        })
        .from(tables.mcpGatewayUpstreams)
        .where(eq(tables.mcpGatewayUpstreams.id, upstreamId))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Upstream server not found");

    const now = new Date().toISOString();
    await db
      .update(tables.mcpGatewayUpstreams)
      .set({
        circuitState: "closed",
        consecutiveFailures: 0,
        circuitOpenedAt: null,
        healthStatus: "healthy",
        lastError: "",
        updatedAt: now,
      })
      .where(eq(tables.mcpGatewayUpstreams.id, upstreamId));

    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.upstream_circuit_reset",
      resourceType: "mcp_gateway_upstream",
      resourceId: upstreamId,
      metadata: {
        upstream_slug: existing.slug,
        upstream_name: existing.name,
        owner_user_id: existing.userId,
        previous_state: existing.circuitState,
        previous_failures: existing.consecutiveFailures,
      },
    });

    const list = await this.listGatewayUpstreams();
    return list.find((u) => u.id === upstreamId);
  }

  async listSessions(currentSessionHash: string) {
    const { db, tables } = getAsyncDb();
    const nowIso = new Date().toISOString();
    const [sessionRows, userRows] = await Promise.all([
      db
        .select({
          idHash: tables.webSessions.idHash,
          userId: tables.webSessions.userId,
          createdAt: tables.webSessions.createdAt,
          expiresAt: tables.webSessions.expiresAt,
          lastSeenAt: tables.webSessions.lastSeenAt,
          userAgent: tables.webSessions.userAgent,
          ipAddress: tables.webSessions.ipAddress,
        })
        .from(tables.webSessions)
        .where(gt(tables.webSessions.expiresAt, nowIso))
        .orderBy(desc(tables.webSessions.lastSeenAt))
        .limit(200),
      db
        .select({
          id: tables.users.id,
          email: tables.users.email,
          name: tables.users.name,
          role: tables.users.role,
        })
        .from(tables.users),
    ]);
    const userMap = new Map(userRows.map((u) => [u.id, u]));
    return sessionRows.map((s) => {
      const user = userMap.get(s.userId);
      return {
        id_prefix: s.idHash.slice(0, 16),
        user_id: s.userId,
        user_email: user?.email ?? s.userId,
        user_name: user?.name ?? "",
        user_role: user?.role ?? "user",
        user_agent: s.userAgent || "",
        ip_address: s.ipAddress || "",
        created_at: s.createdAt,
        last_seen_at: s.lastSeenAt,
        expires_at: s.expiresAt,
        is_current: s.idHash === currentSessionHash,
      };
    });
  }

  async revokeSessionByPrefix(
    adminUserId: string,
    currentSessionHash: string,
    prefixRaw: string,
  ) {
    const prefix = prefixRaw.trim().toLowerCase();
    if (!/^[a-f0-9]{12,64}$/.test(prefix)) {
      throw new BadRequestException("Invalid session identifier");
    }
    const { db, tables } = getAsyncDb();
    const nowIso = new Date().toISOString();
    const candidates = await db
      .select({
        idHash: tables.webSessions.idHash,
        userId: tables.webSessions.userId,
      })
      .from(tables.webSessions)
      .where(gt(tables.webSessions.expiresAt, nowIso));

    const matched = candidates.filter((c) => c.idHash.startsWith(prefix));
    if (matched.length === 0) {
      throw new NotFoundException("Session not found");
    }
    if (matched.length > 1) {
      throw new ConflictException("Ambiguous session identifier");
    }
    const target = matched[0];
    if (target.idHash === currentSessionHash) {
      throw new BadRequestException("Cannot revoke your current active session");
    }
    await db.delete(tables.webSessions).where(eq(tables.webSessions.idHash, target.idHash));
    await invalidateSessionCache(target.idHash);
    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.session_revoked",
      resourceType: "web_session",
      resourceId: target.idHash.slice(0, 12),
      metadata: { target_user_id: target.userId },
    });
    return { revoked: true, id_prefix: target.idHash.slice(0, 16) };
  }

  async revokeUserSessions(adminUserId: string, targetUserId: string) {
    if (targetUserId === adminUserId) {
      throw new BadRequestException("Cannot revoke all sessions for your own account");
    }
    const { db, tables } = getAsyncDb();
    const target = firstRow(
      await db
        .select({ id: tables.users.id, email: tables.users.email })
        .from(tables.users)
        .where(eq(tables.users.id, targetUserId))
        .limit(1),
    );
    if (!target) throw new NotFoundException("User not found");

    const existingSessions = await db
      .select({ idHash: tables.webSessions.idHash })
      .from(tables.webSessions)
      .where(eq(tables.webSessions.userId, targetUserId));

    await invalidateUserSessionsCache(targetUserId);
    await db.delete(tables.webSessions).where(eq(tables.webSessions.userId, targetUserId));

    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.user_sessions_revoked",
      resourceType: "user",
      resourceId: targetUserId,
      metadata: { target_email: target.email, revoked_count: existingSessions.length },
    });
    return { revoked_count: existingSessions.length, user_id: targetUserId };
  }

  async listHosts() {
    const { db, tables } = getAsyncDb();
    const [hostRows, userRows] = await Promise.all([
      db
        .select({
          id: tables.hosts.id,
          userId: tables.hosts.userId,
          name: tables.hosts.name,
          hostname: tables.hosts.hostname,
          port: tables.hosts.port,
          connectionType: tables.hosts.connectionType,
          agentLastSeenAt: tables.hosts.agentLastSeenAt,
          agentVersion: tables.hosts.agentVersion,
          trustedHostKeyFingerprint: tables.hosts.trustedHostKeyFingerprint,
          createdAt: tables.hosts.createdAt,
          updatedAt: tables.hosts.updatedAt,
        })
        .from(tables.hosts)
        .orderBy(desc(tables.hosts.updatedAt))
        .limit(200),
      db
        .select({
          id: tables.users.id,
          email: tables.users.email,
          name: tables.users.name,
        })
        .from(tables.users),
    ]);
    const userMap = new Map(userRows.map((u) => [u.id, u]));
    return hostRows.map((h) => ({
      id: h.id,
      name: h.name,
      hostname: h.hostname,
      port: h.port,
      connection_type: h.connectionType,
      owner_email: userMap.get(h.userId)?.email ?? h.userId,
      owner_name: userMap.get(h.userId)?.name ?? "",
      agent_online: isAgentOnline(h),
      agent_version: h.agentVersion || null,
      agent_last_seen_at: h.agentLastSeenAt || null,
      host_key_trusted: Boolean(h.trustedHostKeyFingerprint),
      created_at: h.createdAt,
    }));
  }

  async getOperationsOverview() {
    const { db, tables } = getAsyncDb();
    const [alertRows, jobRows, approvalRows, hostRows, userRows] = await Promise.all([
      db
        .select({
          id: tables.resourceAlertEvents.id,
          userId: tables.resourceAlertEvents.userId,
          hostId: tables.resourceAlertEvents.hostId,
          metric: tables.resourceAlertEvents.metric,
          severity: tables.resourceAlertEvents.severity,
          value: tables.resourceAlertEvents.value,
          threshold: tables.resourceAlertEvents.threshold,
          message: tables.resourceAlertEvents.message,
          status: tables.resourceAlertEvents.status,
          lastSeenAt: tables.resourceAlertEvents.lastSeenAt,
        })
        .from(tables.resourceAlertEvents)
        .orderBy(desc(tables.resourceAlertEvents.lastSeenAt))
        .limit(50),
      db
        .select({
          id: tables.remoteJobs.id,
          userId: tables.remoteJobs.userId,
          hostId: tables.remoteJobs.hostId,
          status: tables.remoteJobs.status,
          exitCode: tables.remoteJobs.exitCode,
          startedAt: tables.remoteJobs.startedAt,
          finishedAt: tables.remoteJobs.finishedAt,
        })
        .from(tables.remoteJobs)
        .orderBy(desc(tables.remoteJobs.startedAt))
        .limit(50),
      db
        .select({
          id: tables.mcpGatewayApprovals.id,
          userId: tables.mcpGatewayApprovals.userId,
          namespacedTool: tables.mcpGatewayApprovals.namespacedTool,
          status: tables.mcpGatewayApprovals.status,
          requestedAt: tables.mcpGatewayApprovals.requestedAt,
          expiresAt: tables.mcpGatewayApprovals.expiresAt,
        })
        .from(tables.mcpGatewayApprovals)
        .orderBy(desc(tables.mcpGatewayApprovals.requestedAt))
        .limit(50),
      db.select({ id: tables.hosts.id, name: tables.hosts.name }).from(tables.hosts),
      db.select({ id: tables.users.id, email: tables.users.email }).from(tables.users),
    ]);

    const hostMap = new Map(hostRows.map((h) => [h.id, h.name]));
    const userMap = new Map(userRows.map((u) => [u.id, u.email]));

    return {
      alerts: alertRows.map((a) => ({
        id: a.id,
        host_name: hostMap.get(a.hostId) ?? a.hostId,
        owner_email: userMap.get(a.userId) ?? a.userId,
        metric: a.metric,
        severity: a.severity,
        value: a.value,
        threshold: a.threshold,
        message: a.message,
        status: a.status,
        last_seen_at: a.lastSeenAt,
      })),
      jobs: jobRows.map((j) => ({
        id: j.id,
        host_name: hostMap.get(j.hostId) ?? j.hostId,
        owner_email: userMap.get(j.userId) ?? j.userId,
        status: j.status,
        exit_code: j.exitCode,
        started_at: j.startedAt,
        finished_at: j.finishedAt,
      })),
      approvals: approvalRows.map((ap) => ({
        id: ap.id,
        owner_email: userMap.get(ap.userId) ?? ap.userId,
        namespaced_tool: ap.namespacedTool,
        status: ap.status,
        requested_at: ap.requestedAt,
        expires_at: ap.expiresAt,
      })),
    };
  }

  private sanitizeAuditMeta(input: unknown): Record<string, unknown> {
    if (!input || typeof input !== "object" || Array.isArray(input)) return {};
    const blocked = /secret|password|token|private|authorization|cookie|key_material|payload|ciphertext/i;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (blocked.test(k)) continue;
      if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        out[k] = typeof v === "string" ? v.slice(0, 160) : v;
      }
    }
    return out;
  }

  async listAuditEvents(sinceId?: number) {
    const { db, tables } = getAsyncDb();
    const auditQuery =
      typeof sinceId === "number" && Number.isFinite(sinceId) && sinceId > 0
        ? db
            .select()
            .from(tables.auditEvents)
            .where(gt(tables.auditEvents.id, Math.floor(sinceId)))
            .orderBy(desc(tables.auditEvents.id))
            .limit(40)
        : db.select().from(tables.auditEvents).orderBy(desc(tables.auditEvents.id)).limit(120);

    const [events, userRows] = await Promise.all([
      auditQuery,
      db.select({ id: tables.users.id, email: tables.users.email }).from(tables.users),
    ]);
    const userMap = new Map(userRows.map((u) => [u.id, u.email]));
    return events.map((ev) => ({
      id: ev.id,
      user_email: userMap.get(ev.userId) ?? ev.userId,
      actor_type: ev.actorType,
      action: ev.action,
      resource_type: ev.resourceType,
      resource_id: ev.resourceId,
      metadata: this.sanitizeAuditMeta(ev.metadata),
      created_at: ev.createdAt,
    }));
  }

  async listOAuthProviders() {
    const { db, tables } = getAsyncDb();
    const [apps, providers, conns] = await Promise.all([
      db.select().from(tables.appMarketplaceItems),
      db.select().from(tables.marketplaceOauthProviders),
      db
        .select({
          appId: tables.appConnections.appId,
          status: tables.appConnections.status,
        })
        .from(tables.appConnections),
    ]);
    const appMap = new Map(apps.map((a) => [a.id, a]));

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

  async upsertOAuthProvider(adminUserId: string, appId: string, body: Record<string, unknown>) {
    const { db, tables } = getAsyncDb();
    const app = firstRow(
      await db
        .select()
        .from(tables.appMarketplaceItems)
        .where(eq(tables.appMarketplaceItems.id, appId))
        .limit(1),
    );
    if (!app) {
      throw new NotFoundException("Marketplace app not found");
    }

    const existing = firstRow(
      await db
        .select()
        .from(tables.marketplaceOauthProviders)
        .where(eq(tables.marketplaceOauthProviders.appId, appId))
        .limit(1),
    );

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

    const providerKey =
      String(body.provider_key ?? existing?.providerKey ?? app.slug)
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

    await db.transaction(async (tx) => {
      if (existing) {
        await tx
          .update(tables.marketplaceOauthProviders)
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
          .where(eq(tables.marketplaceOauthProviders.id, existing.id));
      } else {
        await tx.insert(tables.marketplaceOauthProviders).values({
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
        });
      }

      // Ensure the Marketplace app reflects official managed_oauth mode
      await tx
        .update(tables.appMarketplaceItems)
        .set({
          sourceType: "official",
          authMode: "managed_oauth",
          authType: "oauth2",
          requestedScopes: defaultScopes,
          updatedAt: now,
        })
        .where(eq(tables.appMarketplaceItems.id, appId));
    });

    await recordAuditEvent({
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

    const providers = await this.listOAuthProviders();
    return providers.find((p) => p.app_id === appId);
  }

  async resetOAuthProviderSecret(adminUserId: string, appId: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.marketplaceOauthProviders)
        .where(eq(tables.marketplaceOauthProviders.appId, appId))
        .limit(1),
    );
    if (!existing) {
      throw new NotFoundException("OAuth provider not found");
    }
    const now = new Date().toISOString();
    await db
      .update(tables.marketplaceOauthProviders)
      .set({ clientSecretCiphertext: "", updatedAt: now })
      .where(eq(tables.marketplaceOauthProviders.id, existing.id));

    await recordAuditEvent({
      userId: adminUserId,
      actorType: "user",
      action: "admin.oauth_provider_secret_reset",
      resourceType: "marketplace_oauth_provider",
      resourceId: appId,
    });

    const providers = await this.listOAuthProviders();
    return providers.find((p) => p.app_id === appId);
  }

  async listOAuthConnections() {
    const { db, tables } = getAsyncDb();
    const [conns, userRows, appRows, provRows] = await Promise.all([
      db.select().from(tables.appConnections).orderBy(desc(tables.appConnections.updatedAt)),
      db
        .select({
          id: tables.users.id,
          email: tables.users.email,
          name: tables.users.name,
        })
        .from(tables.users),
      db
        .select({
          id: tables.appMarketplaceItems.id,
          name: tables.appMarketplaceItems.name,
        })
        .from(tables.appMarketplaceItems),
      db
        .select({
          appId: tables.marketplaceOauthProviders.appId,
          providerKey: tables.marketplaceOauthProviders.providerKey,
        })
        .from(tables.marketplaceOauthProviders),
    ]);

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

  async forceDisconnectOAuthConnection(adminUserId: string, connectionId: string) {
    const { db, tables } = getAsyncDb();
    const conn = firstRow(
      await db
        .select()
        .from(tables.appConnections)
        .where(eq(tables.appConnections.id, connectionId))
        .limit(1),
    );
    if (!conn) {
      throw new NotFoundException("OAuth connection not found");
    }

    const now = new Date().toISOString();
    await db.transaction(async (tx) => {
      // Unbind any install referencing this connection so gateway stops injecting revoked tokens
      await tx
        .update(tables.appMarketplaceInstalls)
        .set({ connectionId: null, status: "installed" })
        .where(eq(tables.appMarketplaceInstalls.connectionId, connectionId));

      await tx.delete(tables.appConnections).where(eq(tables.appConnections.id, connectionId));
    });

    await recordAuditEvent({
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

  async getSystemStatus() {
    const databaseHealth = await pingActiveDatabase();
    return collectSystemStatus({
      databaseHealth,
      redisUrl: process.env.REDIS_URL,
    });
  }
}
