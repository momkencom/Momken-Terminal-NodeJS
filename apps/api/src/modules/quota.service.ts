import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
} from "@nestjs/common";
import { and, desc, eq, gte, ne } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";

export type QuotaResource = "devices" | "gateways" | "upstreams" | "calls_per_min";

export interface PlanQuotaLimits {
  plan_id: string;
  plan_slug: string;
  plan_name: string;
  plan_description: string;
  monthly_price_cents: number;
  subscription_status: string;
  max_devices: number;
  max_gateways: number;
  max_upstreams: number;
  max_calls_per_min: number;
}

export interface QuotaUsageCounts {
  devices: number;
  gateways: number;
  upstreams: number;
  calls_per_min: number;
  calls_24h: number;
}

export interface QuotaEvaluation {
  allowed: boolean;
  resource: QuotaResource;
  current: number;
  limit: number;
  remaining: number;
  percent: number;
}

export const FALLBACK_FREE_LIMITS: PlanQuotaLimits = {
  plan_id: "plan_free",
  plan_slug: "free",
  plan_name: "Free",
  plan_description: "Starter workspace plan for personal evaluation.",
  monthly_price_cents: 0,
  subscription_status: "active",
  max_devices: 3,
  max_gateways: 1,
  max_upstreams: 3,
  max_calls_per_min: 30,
};

export function evaluateQuotaLimit(
  resource: QuotaResource,
  current: number,
  limit: number,
): QuotaEvaluation {
  const safeCurrent = Math.max(0, Math.floor(Number(current) || 0));
  const safeLimit = Math.max(1, Math.floor(Number(limit) || 1));
  const remaining = Math.max(0, safeLimit - safeCurrent);
  const percent = Math.min(100, Math.round((safeCurrent / safeLimit) * 100));
  return {
    allowed: safeCurrent < safeLimit,
    resource,
    current: safeCurrent,
    limit: safeLimit,
    remaining,
    percent,
  };
}

export function buildQuotaErrorPayload(
  evaluation: QuotaEvaluation,
  planName: string,
) {
  const labelMap: Record<QuotaResource, string> = {
    devices: "devices",
    gateways: "MCP gateways",
    upstreams: "upstream servers",
    calls_per_min: "MCP calls per minute",
  };
  const label = labelMap[evaluation.resource];
  return {
    code: evaluation.resource === "calls_per_min" ? "PLAN_RATE_LIMIT_EXCEEDED" : "PLAN_QUOTA_EXCEEDED",
    resource: evaluation.resource,
    current: evaluation.current,
    limit: evaluation.limit,
    plan_name: planName,
    upgrade_url: "/settings/billing",
    message:
      evaluation.resource === "calls_per_min"
        ? `Rate limit reached for ${planName} plan (${evaluation.current}/${evaluation.limit} ${label}). Upgrade your plan at /settings/billing for higher throughput.`
        : `Plan limit reached for ${label} on ${planName} (${evaluation.current}/${evaluation.limit}). Upgrade your plan at /settings/billing to add more.`,
  };
}

export function buildDailyUsageSeries(
  timestamps: string[],
  verdicts: string[],
  days = 7,
  nowMs = Date.now(),
): Array<{ date: string; label: string; calls: number; blocked: number }> {
  const buckets = new Map<string, { label: string; calls: number; blocked: number }>();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(nowMs - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    buckets.set(key, { label, calls: 0, blocked: 0 });
  }
  for (let i = 0; i < timestamps.length; i += 1) {
    const key = String(timestamps[i] ?? "").slice(0, 10);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    bucket.calls += 1;
    const verdict = verdicts[i] ?? "";
    if (
      verdict === "blocked_firewall" ||
      verdict === "denied_policy" ||
      verdict === "rate_limited" ||
      verdict === "error"
    ) {
      bucket.blocked += 1;
    }
  }
  return Array.from(buckets.entries()).map(([date, val]) => ({
    date,
    label: val.label,
    calls: val.calls,
    blocked: val.blocked,
  }));
}

@Injectable()
export class QuotaService {
  async getUserPlan(userId: string): Promise<PlanQuotaLimits> {
    const { db, tables } = getAsyncDb();
    const sub = firstRow(
      await db
        .select()
        .from(tables.userSubscriptions)
        .where(eq(tables.userSubscriptions.userId, userId))
        .limit(1),
    );

    if (sub) {
      const plan = firstRow(
        await db
          .select()
          .from(tables.subscriptionPlans)
          .where(eq(tables.subscriptionPlans.id, sub.planId))
          .limit(1),
      );
      if (plan) {
        return {
          plan_id: plan.id,
          plan_slug: plan.slug,
          plan_name: plan.name,
          plan_description: plan.description,
          monthly_price_cents: plan.monthlyPriceCents,
          subscription_status: sub.status,
          max_devices: plan.maxDevices,
          max_gateways: plan.maxGateways,
          max_upstreams: plan.maxUpstreams,
          max_calls_per_min: plan.maxCallsPerMin,
        };
      }
    }

    const freePlan = firstRow(
      await db
        .select()
        .from(tables.subscriptionPlans)
        .where(eq(tables.subscriptionPlans.id, "plan_free"))
        .limit(1),
    );
    if (freePlan) {
      return {
        plan_id: freePlan.id,
        plan_slug: freePlan.slug,
        plan_name: freePlan.name,
        plan_description: freePlan.description,
        monthly_price_cents: freePlan.monthlyPriceCents,
        subscription_status: sub?.status ?? "active",
        max_devices: freePlan.maxDevices,
        max_gateways: freePlan.maxGateways,
        max_upstreams: freePlan.maxUpstreams,
        max_calls_per_min: freePlan.maxCallsPerMin,
      };
    }

    return FALLBACK_FREE_LIMITS;
  }

  async getUserUsage(userId: string): Promise<QuotaUsageCounts> {
    const { db, tables } = getAsyncDb();
    const lastMinuteIso = new Date(Date.now() - 60_000).toISOString();
    const last24hIso = new Date(Date.now() - 86_400_000).toISOString();

    const [deviceRows, gatewayRows, upstreamRows, callsPerMinRows, calls24hRows] =
      await Promise.all([
        db
          .select({ id: tables.hosts.id })
          .from(tables.hosts)
          .where(eq(tables.hosts.userId, userId)),
        db
          .select({ id: tables.mcpGateways.id })
          .from(tables.mcpGateways)
          .where(eq(tables.mcpGateways.userId, userId)),
        // Exclude the built-in Momken upstream from billable external upstream quota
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
              gte(tables.mcpGatewayAuditLogs.createdAt, lastMinuteIso),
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

    return {
      devices: deviceRows.length,
      gateways: gatewayRows.length,
      upstreams: upstreamRows.length,
      calls_per_min: callsPerMinRows.length,
      calls_24h: calls24hRows.length,
    };
  }

  async assertCanAddDevice(userId: string): Promise<void> {
    const [plan, usage] = await Promise.all([this.getUserPlan(userId), this.getUserUsage(userId)]);
    const evalRes = evaluateQuotaLimit("devices", usage.devices, plan.max_devices);
    if (!evalRes.allowed) {
      throw new ForbiddenException(buildQuotaErrorPayload(evalRes, plan.plan_name));
    }
  }

  async assertCanAddGateway(userId: string): Promise<void> {
    const [plan, usage] = await Promise.all([this.getUserPlan(userId), this.getUserUsage(userId)]);
    const evalRes = evaluateQuotaLimit("gateways", usage.gateways, plan.max_gateways);
    if (!evalRes.allowed) {
      throw new ForbiddenException(buildQuotaErrorPayload(evalRes, plan.plan_name));
    }
  }

  async assertCanAddUpstream(userId: string): Promise<void> {
    const [plan, usage] = await Promise.all([this.getUserPlan(userId), this.getUserUsage(userId)]);
    const evalRes = evaluateQuotaLimit("upstreams", usage.upstreams, plan.max_upstreams);
    if (!evalRes.allowed) {
      throw new ForbiddenException(buildQuotaErrorPayload(evalRes, plan.plan_name));
    }
  }

  async assertCanInvokeMcpCall(userId: string): Promise<PlanQuotaLimits> {
    const [plan, usage] = await Promise.all([this.getUserPlan(userId), this.getUserUsage(userId)]);
    const evalRes = evaluateQuotaLimit(
      "calls_per_min",
      usage.calls_per_min,
      plan.max_calls_per_min,
    );
    if (!evalRes.allowed) {
      throw new HttpException(
        buildQuotaErrorPayload(evalRes, plan.plan_name),
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return plan;
  }

  async getBillingSummary(userId: string) {
    const { db, tables } = getAsyncDb();
    const sevenDaysAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const [plan, usage, recentLogs] = await Promise.all([
      this.getUserPlan(userId),
      this.getUserUsage(userId),
      db
        .select({
          createdAt: tables.mcpGatewayAuditLogs.createdAt,
          verdict: tables.mcpGatewayAuditLogs.verdict,
        })
        .from(tables.mcpGatewayAuditLogs)
        .where(
          and(
            eq(tables.mcpGatewayAuditLogs.userId, userId),
            gte(tables.mcpGatewayAuditLogs.createdAt, sevenDaysAgoIso),
          ),
        ),
    ]);

    const quotas = {
      devices: evaluateQuotaLimit("devices", usage.devices, plan.max_devices),
      gateways: evaluateQuotaLimit("gateways", usage.gateways, plan.max_gateways),
      upstreams: evaluateQuotaLimit("upstreams", usage.upstreams, plan.max_upstreams),
      calls_per_min: evaluateQuotaLimit("calls_per_min", usage.calls_per_min, plan.max_calls_per_min),
    };

    const usageSeries = buildDailyUsageSeries(
      recentLogs.map((l) => l.createdAt),
      recentLogs.map((l) => l.verdict),
      7,
    );

    const needsUpgrade = Object.values(quotas).some((q) => q.percent >= 80);
    return {
      plan,
      usage,
      quotas,
      usage_series: usageSeries,
      needs_upgrade: needsUpgrade,
    };
  }

  async listAvailablePlans() {
    const { db, tables } = getAsyncDb();
    const plans = await db
      .select()
      .from(tables.subscriptionPlans)
      .where(eq(tables.subscriptionPlans.isActive, true));

    return plans
      .sort((a, b) => a.monthlyPriceCents - b.monthlyPriceCents)
      .map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        description: p.description,
        monthly_price_cents: p.monthlyPriceCents,
        max_devices: p.maxDevices,
        max_gateways: p.maxGateways,
        max_upstreams: p.maxUpstreams,
        max_calls_per_min: p.maxCallsPerMin,
      }));
  }

  async listConnectedAccounts(userId: string) {
    const { db, tables } = getAsyncDb();
    const [conns, apps, providers, installs, gateways] = await Promise.all([
      db
        .select()
        .from(tables.appConnections)
        .where(eq(tables.appConnections.userId, userId))
        .orderBy(desc(tables.appConnections.createdAt)),
      db.select().from(tables.appMarketplaceItems),
      db.select().from(tables.marketplaceOauthProviders),
      db
        .select()
        .from(tables.appMarketplaceInstalls)
        .where(eq(tables.appMarketplaceInstalls.userId, userId)),
      db
        .select({
          id: tables.mcpGateways.id,
          name: tables.mcpGateways.name,
          slug: tables.mcpGateways.slug,
        })
        .from(tables.mcpGateways)
        .where(eq(tables.mcpGateways.userId, userId)),
    ]);

    const appMap = new Map(apps.map((a) => [a.id, a]));
    const providerMap = new Map(providers.map((p) => [p.appId, p]));
    const installByApp = new Map(installs.map((i) => [i.appId, i]));
    const gatewayMap = new Map(gateways.map((g) => [g.id, g]));

    return conns.map((c) => {
      const app = appMap.get(c.appId);
      const prov = providerMap.get(c.appId);
      const install = installByApp.get(c.appId);
      const boundGw = install?.gatewayId ? gatewayMap.get(install.gatewayId) : null;
      return {
        id: c.id,
        app_id: c.appId,
        app_name: app?.name ?? c.appId,
        app_slug: app?.slug ?? c.appId,
        provider_key: prov?.providerKey ?? "oauth",
        provider_kind: prov?.providerKind ?? "oauth2",
        external_account_label: c.externalAccountLabel,
        external_account_id: c.externalAccountId,
        scopes: Array.isArray(c.grantedScopes) ? c.grantedScopes : [],
        status: c.status,
        expires_at: c.expiresAt,
        last_error: c.lastError || "",
        is_bound: install?.connectionId === c.id,
        bound_gateway_name: boundGw?.name ?? null,
        bound_gateway_slug: boundGw?.slug ?? null,
        created_at: c.createdAt,
        updated_at: c.updatedAt,
      };
    });
  }
}
