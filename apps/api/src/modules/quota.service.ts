import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
} from "@nestjs/common";
import { and, desc, eq, gte, ne } from "drizzle-orm";
import { getDatabase } from "../db";
import {
  appConnections,
  appMarketplaceInstalls,
  appMarketplaceItems,
  hosts,
  marketplaceOauthProviders,
  mcpGatewayAuditLogs,
  mcpGateways,
  mcpGatewayUpstreams,
  subscriptionPlans,
  userSubscriptions,
} from "../db/schema";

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
  getUserPlan(userId: string): PlanQuotaLimits {
    const { db } = getDatabase();
    const sub = db
      .select()
      .from(userSubscriptions)
      .where(eq(userSubscriptions.userId, userId))
      .get();

    if (sub) {
      const plan = db
        .select()
        .from(subscriptionPlans)
        .where(eq(subscriptionPlans.id, sub.planId))
        .get();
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

    const freePlan = db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.id, "plan_free"))
      .get();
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

  getUserUsage(userId: string): QuotaUsageCounts {
    const { db } = getDatabase();
    const deviceCount = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(eq(hosts.userId, userId))
      .all().length;

    const gatewayCount = db
      .select({ id: mcpGateways.id })
      .from(mcpGateways)
      .where(eq(mcpGateways.userId, userId))
      .all().length;

    // Exclude the built-in Momken upstream from billable external upstream quota
    const upstreamCount = db
      .select({ id: mcpGatewayUpstreams.id })
      .from(mcpGatewayUpstreams)
      .where(
        and(
          eq(mcpGatewayUpstreams.userId, userId),
          ne(mcpGatewayUpstreams.transport, "builtin"),
        ),
      )
      .all().length;

    const lastMinuteIso = new Date(Date.now() - 60_000).toISOString();
    const last24hIso = new Date(Date.now() - 86_400_000).toISOString();

    const callsPerMin = db
      .select({ id: mcpGatewayAuditLogs.id })
      .from(mcpGatewayAuditLogs)
      .where(
        and(
          eq(mcpGatewayAuditLogs.userId, userId),
          gte(mcpGatewayAuditLogs.createdAt, lastMinuteIso),
        ),
      )
      .all().length;

    const calls24h = db
      .select({ id: mcpGatewayAuditLogs.id })
      .from(mcpGatewayAuditLogs)
      .where(
        and(
          eq(mcpGatewayAuditLogs.userId, userId),
          gte(mcpGatewayAuditLogs.createdAt, last24hIso),
        ),
      )
      .all().length;

    return {
      devices: deviceCount,
      gateways: gatewayCount,
      upstreams: upstreamCount,
      calls_per_min: callsPerMin,
      calls_24h: calls24h,
    };
  }

  assertCanAddDevice(userId: string): void {
    const plan = this.getUserPlan(userId);
    const usage = this.getUserUsage(userId);
    const evalRes = evaluateQuotaLimit("devices", usage.devices, plan.max_devices);
    if (!evalRes.allowed) {
      throw new ForbiddenException(buildQuotaErrorPayload(evalRes, plan.plan_name));
    }
  }

  assertCanAddGateway(userId: string): void {
    const plan = this.getUserPlan(userId);
    const usage = this.getUserUsage(userId);
    const evalRes = evaluateQuotaLimit("gateways", usage.gateways, plan.max_gateways);
    if (!evalRes.allowed) {
      throw new ForbiddenException(buildQuotaErrorPayload(evalRes, plan.plan_name));
    }
  }

  assertCanAddUpstream(userId: string): void {
    const plan = this.getUserPlan(userId);
    const usage = this.getUserUsage(userId);
    const evalRes = evaluateQuotaLimit("upstreams", usage.upstreams, plan.max_upstreams);
    if (!evalRes.allowed) {
      throw new ForbiddenException(buildQuotaErrorPayload(evalRes, plan.plan_name));
    }
  }

  assertCanInvokeMcpCall(userId: string): PlanQuotaLimits {
    const plan = this.getUserPlan(userId);
    const usage = this.getUserUsage(userId);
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

  getBillingSummary(userId: string) {
    const { db } = getDatabase();
    const plan = this.getUserPlan(userId);
    const usage = this.getUserUsage(userId);

    const quotas = {
      devices: evaluateQuotaLimit("devices", usage.devices, plan.max_devices),
      gateways: evaluateQuotaLimit("gateways", usage.gateways, plan.max_gateways),
      upstreams: evaluateQuotaLimit("upstreams", usage.upstreams, plan.max_upstreams),
      calls_per_min: evaluateQuotaLimit("calls_per_min", usage.calls_per_min, plan.max_calls_per_min),
    };

    const sevenDaysAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const recentLogs = db
      .select({
        createdAt: mcpGatewayAuditLogs.createdAt,
        verdict: mcpGatewayAuditLogs.verdict,
      })
      .from(mcpGatewayAuditLogs)
      .where(
        and(
          eq(mcpGatewayAuditLogs.userId, userId),
          gte(mcpGatewayAuditLogs.createdAt, sevenDaysAgoIso),
        ),
      )
      .all();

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

  listAvailablePlans() {
    const { db } = getDatabase();
    return db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.isActive, true))
      .all()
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

  listConnectedAccounts(userId: string) {
    const { db } = getDatabase();
    const conns = db
      .select()
      .from(appConnections)
      .where(eq(appConnections.userId, userId))
      .orderBy(desc(appConnections.createdAt))
      .all();
    const apps = db.select().from(appMarketplaceItems).all();
    const appMap = new Map(apps.map((a) => [a.id, a]));
    const providers = db.select().from(marketplaceOauthProviders).all();
    const providerMap = new Map(providers.map((p) => [p.appId, p]));
    const installs = db
      .select()
      .from(appMarketplaceInstalls)
      .where(eq(appMarketplaceInstalls.userId, userId))
      .all();
    const installByApp = new Map(installs.map((i) => [i.appId, i]));
    const gateways = db
      .select({ id: mcpGateways.id, name: mcpGateways.name, slug: mcpGateways.slug })
      .from(mcpGateways)
      .where(eq(mcpGateways.userId, userId))
      .all();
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
