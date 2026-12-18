import crypto from "node:crypto";
import { Injectable, BadRequestException, NotFoundException } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { getDatabase } from "../db";
import { hosts, webhookDeliveries, webhookEndpoints } from "../db/schema";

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

function validateWebhookUrl(urlStr: string): string {
  const trimmed = String(urlStr ?? "").trim();
  if (!trimmed) throw new BadRequestException("Webhook URL is required");
  if (trimmed.length > 2048) throw new BadRequestException("Webhook URL is too long");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException("Invalid Webhook URL format");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BadRequestException("Webhook URL must use HTTP or HTTPS protocol");
  }
  if (!parsed.hostname || parsed.hostname.includes(" ") || parsed.hostname.includes("\0")) {
    throw new BadRequestException("Invalid Webhook URL hostname");
  }
  return trimmed;
}

@Injectable()
export class WebhooksService {
  listWebhooks(userId: string) {
    const { db } = getDatabase();
    return db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.userId, userId))
      .orderBy(desc(webhookEndpoints.createdAt))
      .all();
  }

  getWebhook(userId: string, id: string) {
    const { db } = getDatabase();
    const row = db
      .select()
      .from(webhookEndpoints)
      .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.userId, userId)))
      .get();
    if (!row) throw new NotFoundException("Webhook endpoint not found");
    return row;
  }

  createWebhook(userId: string, dto: CreateWebhookDto) {
    const cleanUrl = validateWebhookUrl(dto.url);
    const secret =
      dto.secret && dto.secret.trim()
        ? dto.secret.trim()
        : `whsec_${crypto.randomBytes(24).toString("hex")}`;
    const description = String(dto.description ?? "").trim().slice(0, 255);
    const events = Array.isArray(dto.events) && dto.events.length > 0
      ? dto.events.map((e) => String(e).trim()).filter(Boolean)
      : ["alert.cpu", "alert.memory", "alert.disk", "alert.load"];
    const enabled = dto.enabled !== undefined ? Boolean(dto.enabled) : true;

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const { db } = getDatabase();
    db.insert(webhookEndpoints)
      .values({
        id,
        userId,
        url: cleanUrl,
        secret,
        description,
        events,
        enabled,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    return this.getWebhook(userId, id);
  }

  updateWebhook(userId: string, id: string, dto: UpdateWebhookDto) {
    const existing = this.getWebhook(userId, id);
    const updates: Partial<typeof webhookEndpoints.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };

    if (dto.url !== undefined) {
      updates.url = validateWebhookUrl(dto.url);
    }
    if (dto.secret !== undefined && dto.secret.trim()) {
      updates.secret = dto.secret.trim();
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

    const { db } = getDatabase();
    db.update(webhookEndpoints)
      .set(updates)
      .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.userId, userId)))
      .run();

    return this.getWebhook(userId, id);
  }

  deleteWebhook(userId: string, id: string) {
    this.getWebhook(userId, id);
    const { db } = getDatabase();
    db.delete(webhookEndpoints)
      .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.userId, userId)))
      .run();
    return { status: "deleted", id };
  }

  listDeliveries(userId: string, webhookId: string) {
    this.getWebhook(userId, webhookId);
    const { db } = getDatabase();
    return db
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.webhookId, webhookId),
          eq(webhookDeliveries.userId, userId),
        ),
      )
      .orderBy(desc(webhookDeliveries.deliveredAt))
      .limit(30)
      .all();
  }

  async sendTestWebhook(userId: string, id: string) {
    const webhook = this.getWebhook(userId, id);
    const syntheticAlert: AlertDispatchPayload = {
      metric: "cpu",
      value: 88.5,
      threshold: 85.0,
      message: "Test notification: CPU utilization reached 88.5% threshold on test probe.",
      severity: "warning",
      status: "active",
    };
    return await this.dispatchToEndpoint(webhook, "test-probe-01", "Test Device", syntheticAlert, true);
  }

  async dispatchAlert(
    userId: string,
    hostId: string,
    alert: AlertDispatchPayload,
  ) {
    const { db } = getDatabase();
    const endpoints = db
      .select()
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.userId, userId),
          eq(webhookEndpoints.enabled, true),
        ),
      )
      .all();

    if (endpoints.length === 0) return [];

    const hostRow = db
      .select({ name: hosts.name })
      .from(hosts)
      .where(and(eq(hosts.id, hostId), eq(hosts.userId, userId)))
      .get();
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

    const results = await Promise.allSettled(
      matched.map((ep) => this.dispatchToEndpoint(ep, hostId, hostName, alert, false)),
    );

    return results;
  }

  private async dispatchToEndpoint(
    webhook: typeof webhookEndpoints.$inferSelect,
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
    const signature = crypto
      .createHmac("sha256", webhook.secret)
      .update(`${now}.${payloadJson}`)
      .digest("hex");

    let statusCode: number | null = null;
    let responseBody = "";
    let errorMsg: string | null = null;
    let status = "pending";
    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);

      const res = await fetch(webhook.url, {
        method: "POST",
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

      clearTimeout(timer);
      statusCode = res.status;
      responseBody = (await res.text().catch(() => "")).slice(0, 4096);
      status = res.ok ? "success" : "failed";
      if (!res.ok) {
        errorMsg = `Endpoint returned HTTP ${res.status}`;
      }
    } catch (err) {
      status = "failed";
      errorMsg = err instanceof Error ? err.message : "Webhook dispatch failed";
    }

    const durationMs = Date.now() - startTime;

    const { db } = getDatabase();
    db.insert(webhookDeliveries)
      .values({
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
      })
      .run();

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
