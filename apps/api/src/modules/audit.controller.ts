import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { desc, eq } from "drizzle-orm";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { getDatabase } from "../db";
import {
  auditEvents,
  hosts,
  resourceAlertEvents,
  webhookDeliveries,
} from "../db/schema";

export type AuditCategory =
  | "operations"
  | "security"
  | "alerts"
  | "webhooks"
  | "mcp"
  | "proxy_hub"
  | "settings";

export interface UnifiedAuditItem {
  id: string;
  source: "audit" | "alert" | "webhook";
  category: AuditCategory;
  action: string;
  summary: string;
  status: "ok" | "warning" | "error" | "active" | "resolved";
  actor: string;
  host_id: string | null;
  host_name: string | null;
  resource_type: string;
  resource_id: string | null;
  created_at: string;
  details: Record<string, unknown>;
}

function classifyAuditAction(action: string, resourceType: string): AuditCategory {
  const lower = action.toLowerCase();
  if (lower.startsWith("proxy_hub.")) return "proxy_hub";
  if (lower.startsWith("alert_thresholds.") || lower.startsWith("settings.")) return "settings";
  if (lower.startsWith("webhook.")) return "webhooks";
  if (lower.includes("mcp") || lower.includes("oauth") || lower.includes("agent")) return "mcp";
  if (
    lower.includes("key") ||
    lower.includes("secret") ||
    lower.includes("auth") ||
    lower.includes("privileged") ||
    resourceType === "secret" ||
    resourceType === "ssh_key"
  ) {
    return "security";
  }
  return "operations";
}

function classifyAuditStatus(action: string, metadata: Record<string, unknown>): UnifiedAuditItem["status"] {
  const lower = action.toLowerCase();
  if (lower.includes("rolled_back") || lower.includes("denied")) return "warning";
  if (lower.includes("failed") || lower.includes("error")) return "error";
  if (typeof metadata.exit_code === "number" && metadata.exit_code !== 0) return "error";
  return "ok";
}

function sanitizeMetadata(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const blocked = /secret|password|token|private|authorization|cookie|key_material|payload/i;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (blocked.test(k)) continue;
    if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = typeof v === "string" ? v.slice(0, 200) : v;
    } else if (Array.isArray(v)) {
      out[k] = v.slice(0, 12).map((entry) => (typeof entry === "string" ? entry.slice(0, 80) : entry));
    } else if (typeof v === "object") {
      out[k] = sanitizeMetadata(v);
    }
  }
  return out;
}

function formatAuditSummary(action: string, metadata: Record<string, unknown>): string {
  const pairs = Object.entries(metadata)
    .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${String(v)}`);
  return pairs.length ? `${action} (${pairs.join(" · ")})` : action;
}

@Controller("api/v1/audit")
@UseGuards(SessionAuthGuard)
export class AuditController {
  @Get()
  listUnifiedAudit(
    @CurrentUser() user: AuthenticatedUser,
    @Query("q") q = "",
    @Query("category") category = "all",
    @Query("host_id") hostId = "all",
    @Query("status") status = "all",
    @Query("limit") limitStr = "150",
  ) {
    const { db } = getDatabase();
    const limit = Math.min(Math.max(Number.parseInt(limitStr, 10) || 150, 10), 500);

    const userHosts = db
      .select({ id: hosts.id, name: hosts.name })
      .from(hosts)
      .where(eq(hosts.userId, user.id))
      .all();
    const hostMap = new Map(userHosts.map((h) => [h.id, h.name]));

    const auditRows = db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.userId, user.id))
      .orderBy(desc(auditEvents.createdAt))
      .limit(300)
      .all();

    const alertRows = db
      .select()
      .from(resourceAlertEvents)
      .where(eq(resourceAlertEvents.userId, user.id))
      .orderBy(desc(resourceAlertEvents.lastSeenAt))
      .limit(150)
      .all();

    const deliveryRows = db
      .select({
        id: webhookDeliveries.id,
        webhookId: webhookDeliveries.webhookId,
        event: webhookDeliveries.event,
        statusCode: webhookDeliveries.statusCode,
        durationMs: webhookDeliveries.durationMs,
        error: webhookDeliveries.error,
        deliveredAt: webhookDeliveries.deliveredAt,
        status: webhookDeliveries.status,
      })
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.userId, user.id))
      .orderBy(desc(webhookDeliveries.deliveredAt))
      .limit(150)
      .all();

    const unified: UnifiedAuditItem[] = [];

    for (const row of auditRows) {
      const safeMeta = sanitizeMetadata(row.metadata);
      const itemHostId =
        row.resourceType === "host" && row.resourceId ? row.resourceId : null;
      unified.push({
        id: `audit-${row.id}`,
        source: "audit",
        category: classifyAuditAction(row.action, row.resourceType),
        action: row.action,
        summary: formatAuditSummary(row.action, safeMeta),
        status: classifyAuditStatus(row.action, safeMeta),
        actor: row.actorType || "user",
        host_id: itemHostId,
        host_name: itemHostId ? (hostMap.get(itemHostId) ?? null) : null,
        resource_type: row.resourceType,
        resource_id: row.resourceId ?? null,
        created_at: row.createdAt,
        details: safeMeta,
      });
    }

    for (const row of alertRows) {
      unified.push({
        id: `alert-${row.id}`,
        source: "alert",
        category: "alerts",
        action: `alert.${row.alertKey}.${row.status}`,
        summary: row.message,
        status: row.status === "resolved" ? "resolved" : "active",
        actor: "monitoring",
        host_id: row.hostId,
        host_name: hostMap.get(row.hostId) ?? null,
        resource_type: "host",
        resource_id: row.hostId,
        created_at: row.lastSeenAt,
        details: {
          metric: row.metric,
          value: row.value,
          threshold: row.threshold,
          severity: row.severity,
        },
      });
    }

    for (const row of deliveryRows) {
      const isOk = row.status === "delivered" || (row.statusCode !== null && row.statusCode >= 200 && row.statusCode < 300);
      unified.push({
        id: `webhook-${row.id}`,
        source: "webhook",
        category: "webhooks",
        action: `webhook.${row.event}`,
        summary: isOk
          ? `Delivered ${row.event} (HTTP ${row.statusCode ?? "ok"} · ${row.durationMs}ms)`
          : `Failed ${row.event}${row.error ? ` — ${row.error.slice(0, 120)}` : ""}`,
        status: isOk ? "ok" : "error",
        actor: "webhook",
        host_id: null,
        host_name: null,
        resource_type: "webhook",
        resource_id: row.webhookId,
        created_at: row.deliveredAt,
        details: {
          status_code: row.statusCode,
          duration_ms: row.durationMs,
          delivery_status: row.status,
        },
      });
    }

    unified.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));

    const queryLower = q.trim().toLowerCase();
    const filtered = unified.filter((item) => {
      if (category && category !== "all" && item.category !== category) return false;
      if (hostId && hostId !== "all" && item.host_id !== hostId) return false;
      if (status && status !== "all" && item.status !== status) return false;
      if (queryLower) {
        const haystack = [
          item.action,
          item.summary,
          item.host_name ?? "",
          item.resource_id ?? "",
          item.category,
          item.actor,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(queryLower)) return false;
      }
      return true;
    });

    return {
      items: filtered.slice(0, limit),
      total: filtered.length,
      hosts: userHosts,
      categories: [
        "operations",
        "proxy_hub",
        "alerts",
        "webhooks",
        "security",
        "mcp",
        "settings",
      ],
    };
  }
}
