import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import { Injectable, BadRequestException, NotFoundException } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { decryptSecret, encryptSecret, getEncryptionKey } from "../common/secretbox";
import { firstRow, getAsyncDb } from "../db";
import type { webhookEndpoints as webhookEndpointsTable } from "../db/schema";
import { emitAuditLoggedEvent } from "./live-events.service";

export interface CreateWebhookDto {
  url: string;
  secret?: string;
  description?: string;
  events?: string[];
  enabled?: boolean;
}

export interface UpdateWebhookDto {
  url?: string;
  secret?: string;
  description?: string;
  events?: string[];
  enabled?: boolean;
}

export interface AlertDispatchPayload {
  metric: string;
  value: number;
  threshold: number;
  message: string;
  severity?: string;
  status?: string;
}

export interface WebhookEndpointView {
  id: string;
  userId: string;
  url: string;
  description: string;
  events: string[];
  enabled: boolean;
  secret_configured: boolean;
  secret_preview: string;
  createdAt: string;
  updatedAt: string;
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && parts[2] === 2) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  if (!ip) return true;
  if (ip === "::" || ip === "::1" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0") {
    return true;
  }
  const v4Mapped = ip.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Mapped?.[1]) {
    return isBlockedIpv4(v4Mapped[1]);
  }
  const firstHex = Number.parseInt(ip.split(":")[0] || "0", 16);
  if (Number.isNaN(firstHex)) return true;
  if ((firstHex & 0xfe00) === 0xfc00) return true;
  if ((firstHex & 0xffc0) === 0xfe80) return true;
  if ((firstHex & 0xff00) === 0xff00) return true;
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.replace(/^\[|\]$/g, "");
  const version = net.isIP(normalized);
  if (version === 4) return isBlockedIpv4(normalized);
  if (version === 6) return isBlockedIpv6(normalized);
  return false;
}

export function validateWebhookUrl(urlStr: string): string {
  const trimmed = String(urlStr ?? "").trim();
  if (!trimmed) throw new BadRequestException("Webhook URL is required");
  if (trimmed.length > 2048) throw new BadRequestException("Webhook URL is too long");
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new BadRequestException("Webhook URL contains invalid control characters");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException("Invalid Webhook URL format");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BadRequestException("Webhook URL must use HTTP or HTTPS protocol");
  }
  if (parsed.username || parsed.password) {
    throw new BadRequestException("Webhook URL must not contain embedded credentials");
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || hostname.includes(" ") || hostname.includes("\0")) {
    throw new BadRequestException("Invalid Webhook URL hostname");
  }
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname === "metadata.google.internal"
  ) {
    throw new BadRequestException("Private, loopback, or internal webhook hosts are not allowed");
  }
  if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
    throw new BadRequestException(
      "Private, loopback, or reserved IP addresses are not allowed for webhooks",
    );
  }
  return trimmed;
}

async function assertPublicWebhookTarget(urlStr: string): Promise<void> {
  const parsed = new URL(urlStr);
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new BadRequestException("Private, loopback, or reserved IP addresses are blocked");
    }
    return;
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records.length) {
    throw new BadRequestException("Webhook hostname could not be resolved");
  }
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new BadRequestException(
        "Webhook hostname resolves to a blocked private or internal IP",
      );
    }
  }
}

function storeSecret(plainSecret: string): string {
  return `enc:${encryptSecret(getEncryptionKey(), plainSecret)}`;
}

function readSecret(storedSecret: string): string {
  if (storedSecret.startsWith("enc:")) {
    return decryptSecret(getEncryptionKey(), storedSecret.slice(4));
  }
  return storedSecret;
}

function maskSecretPreview(storedSecret: string): string {
  try {
    const plain = readSecret(storedSecret);
    const tail = plain.length >= 4 ? plain.slice(-4) : "";
    const prefix = plain.startsWith("whsec_") ? "whsec_" : "";
    return `${prefix}••••${tail}`;
  } catch {
    return "••••";
  }
}

function toPublicView(row: typeof webhookEndpointsTable.$inferSelect): WebhookEndpointView {
  return {
    id: row.id,
    userId: row.userId,
    url: row.url,
    description: row.description,
    events: Array.isArray(row.events) ? row.events : [],
    enabled: row.enabled,
    secret_configured: Boolean(row.secret),
    secret_preview: maskSecretPreview(row.secret),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class WebhooksService {
  async listWebhooks(userId: string): Promise<WebhookEndpointView[]> {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.webhookEndpoints)
      .where(eq(tables.webhookEndpoints.userId, userId))
      .orderBy(desc(tables.webhookEndpoints.createdAt));
    return rows.map(toPublicView);
  }

  private async getWebhookRow(userId: string, id: string) {
    const { db, tables } = getAsyncDb();
    const row = firstRow(
      await db
        .select()
        .from(tables.webhookEndpoints)
        .where(
          and(eq(tables.webhookEndpoints.id, id), eq(tables.webhookEndpoints.userId, userId)),
        )
        .limit(1),
    );
    if (!row) throw new NotFoundException("Webhook endpoint not found");
    return row;
  }

  async getWebhook(userId: string, id: string): Promise<WebhookEndpointView> {
    return toPublicView(await this.getWebhookRow(userId, id));
  }

  async createWebhook(
    userId: string,
    dto: CreateWebhookDto,
  ): Promise<WebhookEndpointView & { secret: string }> {
    const cleanUrl = validateWebhookUrl(dto.url);
    const plainSecret =
      dto.secret && dto.secret.trim()
        ? dto.secret.trim()
        : `whsec_${crypto.randomBytes(24).toString("hex")}`;
    if (plainSecret.length < 16 || plainSecret.length > 256) {
      throw new BadRequestException(
        "Webhook signing secret must be between 16 and 256 characters",
      );
    }
    const description = String(dto.description ?? "").trim().slice(0, 255);
    const events =
      Array.isArray(dto.events) && dto.events.length > 0
        ? dto.events.map((e) => String(e).trim()).filter(Boolean)
        : ["alert.cpu", "alert.memory", "alert.disk", "alert.load", "alert.agent_offline"];
    const enabled = dto.enabled !== undefined ? Boolean(dto.enabled) : true;

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const { db, tables } = getAsyncDb();
    await db.insert(tables.webhookEndpoints).values({
      id,
      userId,
      url: cleanUrl,
      secret: storeSecret(plainSecret),
      description,
      events,
      enabled,
      createdAt: now,
      updatedAt: now,
    });

    return { ...(await this.getWebhook(userId, id)), secret: plainSecret };
  }

  async updateWebhook(
    userId: string,
    id: string,
    dto: UpdateWebhookDto,
  ): Promise<WebhookEndpointView> {
    const existing = await this.getWebhookRow(userId, id);
    const updates: Partial<typeof webhookEndpointsTable.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };

    if (dto.url !== undefined) {
      updates.url = validateWebhookUrl(dto.url);
    }
    if (dto.secret !== undefined && dto.secret.trim()) {
      const nextSecret = dto.secret.trim();
      if (nextSecret.length < 16 || nextSecret.length > 256) {
        throw new BadRequestException(
          "Webhook signing secret must be between 16 and 256 characters",
        );
      }
      updates.secret = storeSecret(nextSecret);
    }
    if (dto.description !== undefined) {
      updates.description = String(dto.description).trim().slice(0, 255);
    }
    if (dto.events !== undefined) {
      updates.events = Array.isArray(dto.events)
        ? dto.events.map((e) => String(e).trim()).filter(Boolean)
        : existing.events;
    }
    if (dto.enabled !== undefined) {
      updates.enabled = Boolean(dto.enabled);
    }

    const { db, tables } = getAsyncDb();
    await db
      .update(tables.webhookEndpoints)
      .set(updates)
      .where(
        and(eq(tables.webhookEndpoints.id, id), eq(tables.webhookEndpoints.userId, userId)),
      );

    return this.getWebhook(userId, id);
  }

  async deleteWebhook(userId: string, id: string) {
    await this.getWebhookRow(userId, id);
    const { db, tables } = getAsyncDb();
    await db
      .delete(tables.webhookEndpoints)
      .where(
        and(eq(tables.webhookEndpoints.id, id), eq(tables.webhookEndpoints.userId, userId)),
      );
    return { status: "deleted", id };
  }

  async listDeliveries(userId: string, webhookId: string) {
    await this.getWebhookRow(userId, webhookId);
    const { db, tables } = getAsyncDb();
    return db
      .select()
      .from(tables.webhookDeliveries)
      .where(
        and(
          eq(tables.webhookDeliveries.webhookId, webhookId),
          eq(tables.webhookDeliveries.userId, userId),
        ),
      )
      .orderBy(desc(tables.webhookDeliveries.deliveredAt))
      .limit(30);
  }

  async sendTestWebhook(userId: string, id: string) {
    const webhook = await this.getWebhookRow(userId, id);
    const syntheticAlert: AlertDispatchPayload = {
      metric: "cpu",
      value: 88.5,
      threshold: 85.0,
      message: "Test notification: CPU utilization reached 88.5% threshold on test probe.",
      severity: "warning",
      status: "active",
    };
    return this.dispatchToEndpoint(webhook, "test-probe-01", "Test Device", syntheticAlert, true);
  }

  async dispatchAlert(userId: string, hostId: string, alert: AlertDispatchPayload) {
    const { db, tables } = getAsyncDb();
    const endpoints = await db
      .select()
      .from(tables.webhookEndpoints)
      .where(
        and(
          eq(tables.webhookEndpoints.userId, userId),
          eq(tables.webhookEndpoints.enabled, true),
        ),
      );

    if (endpoints.length === 0) return [];

    const hostRow = firstRow(
      await db
        .select({ name: tables.hosts.name })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, userId)))
        .limit(1),
    );
    const hostName = hostRow?.name ?? hostId;

    const eventName = `alert.${alert.metric}`;
    const matched = endpoints.filter((ep) => {
      if (!Array.isArray(ep.events) || ep.events.length === 0) return true;
      return (
        ep.events.includes("*") ||
        ep.events.includes("alert.*") ||
        ep.events.includes(eventName) ||
        ep.events.includes(alert.metric)
      );
    });

    return Promise.allSettled(
      matched.map((ep) => this.dispatchToEndpoint(ep, hostId, hostName, alert, false)),
    );
  }

  private async dispatchToEndpoint(
    webhook: typeof webhookEndpointsTable.$inferSelect,
    hostId: string,
    hostName: string,
    alert: AlertDispatchPayload,
    isTest = false,
  ) {
    const deliveryId = crypto.randomUUID();
    const now = new Date().toISOString();
    const event = isTest ? "alert.test" : `alert.${alert.metric}`;

    const payloadObj = {
      event,
      timestamp: now,
      delivery_id: deliveryId,
      alert: {
        host_id: hostId,
        host_name: hostName,
        metric: alert.metric,
        value: alert.value,
        threshold: alert.threshold,
        message: alert.message,
        severity: alert.severity ?? "warning",
        status: alert.status ?? "active",
      },
    };

    const payloadJson = JSON.stringify(payloadObj);
    let statusCode: number | null = null;
    let responseBody = "";
    let errorMsg: string | null = null;
    let status = "pending";
    const startTime = Date.now();

    try {
      const cleanUrl = validateWebhookUrl(webhook.url);
      await assertPublicWebhookTarget(cleanUrl);

      const signingSecret = readSecret(webhook.secret);
      const signature = crypto
        .createHmac("sha256", signingSecret)
        .update(`${now}.${payloadJson}`)
        .digest("hex");

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);

      try {
        const res = await fetch(cleanUrl, {
          method: "POST",
          redirect: "error",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": "Momken-Terminal-Webhook/1.0",
            "X-Momken-Signature": `sha256=${signature}`,
            "X-Momken-Timestamp": now,
            "X-Momken-Event": event,
            "X-Momken-Delivery": deliveryId,
          },
          body: payloadJson,
          signal: controller.signal,
        });

        statusCode = res.status;
        responseBody = (await res.text().catch(() => "")).slice(0, 4096);
        status = res.ok ? "success" : "failed";
        if (!res.ok) {
          errorMsg = `Endpoint returned HTTP ${res.status}`;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      status = "failed";
      errorMsg = err instanceof Error ? err.message : "Webhook dispatch failed";
    }

    const durationMs = Date.now() - startTime;

    const { db, tables } = getAsyncDb();
    await db.insert(tables.webhookDeliveries).values({
      id: deliveryId,
      webhookId: webhook.id,
      userId: webhook.userId,
      event,
      payload: payloadJson,
      statusCode,
      responseBody,
      durationMs,
      error: errorMsg,
      deliveredAt: now,
      status,
    });

    emitAuditLoggedEvent(webhook.userId, {
      source: "webhook",
      category: "webhooks",
      action: `webhook.${event}`.slice(0, 120),
      status: status === "success" ? "ok" : "error",
      actor: "webhook",
      resourceType: "webhook",
      resourceId: webhook.id,
      createdAt: now,
    });

    return {
      delivery_id: deliveryId,
      status,
      status_code: statusCode,
      duration_ms: durationMs,
      response_body: responseBody,
      error: errorMsg,
    };
  }
}
