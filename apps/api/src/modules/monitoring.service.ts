import { Injectable } from "@nestjs/common";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";
import {
  isAgentOnline,
  type RuntimeHostConfig,
} from "../terminal-engine/host-loader";
import { AgentsService } from "./agents.service";
import { getEffectiveThresholds } from "./alert-thresholds";
import { emitAlertUpdatedEvent } from "./live-events.service";
import { getMonitoringSettings } from "./scheduler";
import { WebhooksService } from "./webhooks.service";

export interface SystemMetrics {
  hostname: string;
  os: string;
  kernel: string;
  uptime_seconds: number;
  load_1m: number;
  load_5m: number;
  load_15m: number;
  memory_total_bytes: number;
  memory_available_bytes: number;
  disk_total_bytes: number;
  disk_used_bytes: number;
  disk_available_bytes: number;
  cpu_percent?: number;
}

export interface MonitoringSnapshot {
  collected_at: string;
  metrics: SystemMetrics;
  processes: Array<Record<string, unknown>>;
  containers: Array<Record<string, unknown>>;
  services: Array<Record<string, unknown>>;
  warnings: string[];
}

export const METRICS_COMMAND = `. /etc/os-release 2>/dev/null || true; printf 'hostname=%s\n' "$(hostname)"; printf 'os=%s\n' "\${PRETTY_NAME:-Linux}"; printf 'kernel=%s\n' "$(uname -r)"; awk '{printf "uptime_seconds=%.0f\n", $1}' /proc/uptime; awk '{printf "load_1m=%s\nload_5m=%s\nload_15m=%s\n", $1, $2, $3}' /proc/loadavg; awk '/^MemTotal:/ {printf "memory_total_bytes=%.0f\n", $2*1024} /^MemAvailable:/ {printf "memory_available_bytes=%.0f\n", $2*1024}' /proc/meminfo; df -B1 --output=size,used,avail / | tail -n 1 | awk '{printf "disk_total_bytes=%s\ndisk_used_bytes=%s\ndisk_available_bytes=%s\n", $1, $2, $3}'; c1=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat 2>/dev/null || true); if [ -n "$c1" ]; then sleep 0.2; c2=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat 2>/dev/null || true); awk -v c1="$c1" -v c2="$c2" 'BEGIN{split(c1,a," ");split(c2,b," ");dt=b[1]-a[1];di=b[2]-a[2];if(dt>0){pct=(dt-di)*100/dt;if(pct<0)pct=0;if(pct>100)pct=100;printf "cpu_percent=%.1f\n",pct}}'; fi`;

export function parseSystemMetrics(raw: string): SystemMetrics {
  const map = new Map<string, string>();
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) throw new Error("invalid system metrics line");
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (map.has(key)) throw new Error(`duplicate system metrics field "${key}"`);
    map.set(key, val);
  }
  const str = (k: string) => {
    const v = map.get(k);
    if (!v) throw new Error(`missing system metrics field "${k}"`);
    return v;
  };
  const int = (k: string) => {
    const n = Number.parseInt(str(k), 10);
    if (!Number.isFinite(n) || n < 0) throw new Error(`invalid system metrics field "${k}"`);
    return n;
  };
  const num = (k: string) => {
    const n = Number.parseFloat(str(k));
    if (!Number.isFinite(n) || n < 0) throw new Error(`invalid system metrics field "${k}"`);
    return n;
  };

  const out: SystemMetrics = {
    hostname: str("hostname"),
    os: str("os"),
    kernel: str("kernel"),
    uptime_seconds: int("uptime_seconds"),
    load_1m: num("load_1m"),
    load_5m: num("load_5m"),
    load_15m: num("load_15m"),
    memory_total_bytes: int("memory_total_bytes"),
    memory_available_bytes: int("memory_available_bytes"),
    disk_total_bytes: int("disk_total_bytes"),
    disk_used_bytes: int("disk_used_bytes"),
    disk_available_bytes: int("disk_available_bytes"),
  };
  if (
    out.memory_available_bytes > out.memory_total_bytes ||
    out.disk_used_bytes > out.disk_total_bytes
  ) {
    throw new Error("inconsistent system metrics totals");
  }
  if (map.has("cpu_percent")) {
    const cpu = Number.parseFloat(map.get("cpu_percent") ?? "");
    if (!Number.isFinite(cpu) || cpu < 0 || cpu > 100) {
      throw new Error('invalid system metrics field "cpu_percent"');
    }
    out.cpu_percent = cpu;
  }
  return out;
}

export function devicePowerCommand(action: string): string {
  if (action !== "reboot") {
    throw new Error("unsupported power action");
  }
  return "systemctl reboot --no-wall || reboot";
}

@Injectable()
export class MonitoringService {
  private agents = new AgentsService();
  private webhooks = new WebhooksService();

  async runMonitoringCommand(
    host: RuntimeHostConfig,
    command: string,
    timeoutMs = 10_000,
  ): Promise<{ output: string; exitCode: number; truncated: boolean }> {
    const res = await this.agents.runAgentCommand(host.id, host.userId, command, timeoutMs);
    return { output: res.output, exitCode: res.exitCode, truncated: false };
  }

  async collectSnapshot(host: RuntimeHostConfig): Promise<MonitoringSnapshot> {
    const metricsRes = await this.runMonitoringCommand(host, METRICS_COMMAND, 10_000);
    if (metricsRes.exitCode !== 0 || metricsRes.truncated) {
      throw new Error(`system metrics command failed (exit ${metricsRes.exitCode})`);
    }
    const metrics = parseSystemMetrics(metricsRes.output);

    return {
      collected_at: new Date().toISOString(),
      metrics,
      processes: [],
      containers: [],
      services: [],
      warnings: [],
    };
  }

  async persistSnapshot(
    userId: string,
    hostId: string,
    snapshot: MonitoringSnapshot,
  ): Promise<void> {
    const { db, tables } = getAsyncDb();
    await db.insert(tables.hostMonitoringSamples).values({
      userId,
      hostId,
      collectedAt: snapshot.collected_at,
      metrics: snapshot.metrics as unknown as Record<string, unknown>,
      processes: snapshot.processes as unknown as Array<Record<string, unknown>>,
      containers: snapshot.containers as unknown as Array<Record<string, unknown>>,
      services: snapshot.services as unknown as Array<Record<string, unknown>>,
      warnings: snapshot.warnings,
    });

    await this.evaluateAndPersistAlerts(userId, hostId, snapshot);
  }

  private async evaluateAndPersistAlerts(
    userId: string,
    hostId: string,
    snapshot: MonitoringSnapshot,
  ): Promise<void> {
    const { db, tables } = getAsyncDb();
    const now = snapshot.collected_at;
    const m = snapshot.metrics;
    const effective = await getEffectiveThresholds(userId, hostId);
    const memThresh = effective.memory_percent;
    const diskThresh = effective.disk_percent;
    const loadThresh = effective.load_1m;
    const cpuThresh = effective.cpu_percent;

    const active = new Map<
      string,
      { metric: string; value: number; threshold: number; message: string }
    >();

    if (m.cpu_percent !== undefined && Number.isFinite(m.cpu_percent)) {
      if (m.cpu_percent >= cpuThresh) {
        active.set("cpu", {
          metric: "cpu",
          value: m.cpu_percent,
          threshold: cpuThresh,
          message: `CPU usage ${m.cpu_percent.toFixed(1)}% reached the ${cpuThresh.toFixed(1)}% threshold`,
        });
      }
    }
    if (m.memory_total_bytes > 0) {
      const usedPct =
        ((m.memory_total_bytes - m.memory_available_bytes) / m.memory_total_bytes) * 100;
      if (usedPct >= memThresh) {
        active.set("memory", {
          metric: "memory",
          value: usedPct,
          threshold: memThresh,
          message: `Memory usage ${usedPct.toFixed(1)}% reached the ${memThresh.toFixed(1)}% threshold`,
        });
      }
    }
    if (m.disk_total_bytes > 0) {
      const usedPct = (m.disk_used_bytes / m.disk_total_bytes) * 100;
      if (usedPct >= diskThresh) {
        active.set("disk", {
          metric: "disk",
          value: usedPct,
          threshold: diskThresh,
          message: `Disk usage ${usedPct.toFixed(1)}% reached the ${diskThresh.toFixed(1)}% threshold`,
        });
      }
    }
    if (m.load_1m >= loadThresh) {
      active.set("load", {
        metric: "load_1m",
        value: m.load_1m,
        threshold: loadThresh,
        message: `1-minute load ${m.load_1m.toFixed(2)} reached the ${loadThresh.toFixed(2)} threshold`,
      });
    }

    const existingActive = await db
      .select()
      .from(tables.resourceAlertEvents)
      .where(
        and(
          eq(tables.resourceAlertEvents.userId, userId),
          eq(tables.resourceAlertEvents.hostId, hostId),
          eq(tables.resourceAlertEvents.status, "active"),
        ),
      );

    for (const row of existingActive) {
      const current = active.get(row.alertKey);
      if (current) {
        await db
          .update(tables.resourceAlertEvents)
          .set({
            value: current.value,
            threshold: current.threshold,
            message: current.message,
            lastSeenAt: now,
          })
          .where(eq(tables.resourceAlertEvents.id, row.id));
        active.delete(row.alertKey);
      } else {
        await db
          .update(tables.resourceAlertEvents)
          .set({ status: "resolved", lastSeenAt: now, resolvedAt: now })
          .where(eq(tables.resourceAlertEvents.id, row.id));
        emitAlertUpdatedEvent(userId, {
          hostId,
          alertId: row.id,
          alertKey: row.alertKey,
          metric: row.metric,
          severity: row.severity,
          status: "resolved",
          updatedAt: now,
        });
      }
    }

    for (const [key, item] of active.entries()) {
      const inserted = await db
        .insert(tables.resourceAlertEvents)
        .values({
          userId,
          hostId,
          alertKey: key,
          metric: item.metric,
          severity: "warning",
          value: item.value,
          threshold: item.threshold,
          message: item.message,
          status: "active",
          firstSeenAt: now,
          lastSeenAt: now,
        })
        .returning({ id: tables.resourceAlertEvents.id });

      emitAlertUpdatedEvent(userId, {
        hostId,
        alertId: inserted[0]?.id,
        alertKey: key,
        metric: item.metric,
        severity: "warning",
        status: "active",
        updatedAt: now,
      });

      void this.webhooks.dispatchAlert(userId, hostId, item).catch(() => {});
    }
  }

  async getMonitoringHistory(userId: string, hostId: string, hours = 24) {
    const cleanHours = Math.min(Math.max(Number.isInteger(hours) ? hours : 24, 1), 168);
    const cutoff = new Date(Date.now() - cleanHours * 3600 * 1000).toISOString();
    const { db, tables } = getAsyncDb();
    return db
      .select({
        collected_at: tables.hostMonitoringSamples.collectedAt,
        metrics: tables.hostMonitoringSamples.metrics,
      })
      .from(tables.hostMonitoringSamples)
      .where(
        and(
          eq(tables.hostMonitoringSamples.userId, userId),
          eq(tables.hostMonitoringSamples.hostId, hostId),
          gt(tables.hostMonitoringSamples.collectedAt, cutoff),
        ),
      )
      .orderBy(asc(tables.hostMonitoringSamples.collectedAt))
      .limit(1000);
  }

  async checkOfflineAgentsAndDispatch(
    userId: string,
  ): Promise<{ alerted: number; resolved: number }> {
    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    const settings = await getMonitoringSettings(userId);
    const thresholdSec = settings.offline_threshold_sec || 90;
    const thresholdMs = thresholdSec * 1000;

    const userHosts = await db
      .select()
      .from(tables.hosts)
      .where(eq(tables.hosts.userId, userId));

    let alerted = 0;
    let resolved = 0;

    for (const host of userHosts) {
      if (host.connectionType !== "agent") continue;

      const existingAlert = firstRow(
        await db
          .select()
          .from(tables.resourceAlertEvents)
          .where(
            and(
              eq(tables.resourceAlertEvents.userId, userId),
              eq(tables.resourceAlertEvents.hostId, host.id),
              eq(tables.resourceAlertEvents.alertKey, "agent.offline"),
              inArray(tables.resourceAlertEvents.status, ["active", "acknowledged"]),
            ),
          )
          .limit(1),
      );

      const lastSeenMs = host.agentLastSeenAt ? Date.parse(host.agentLastSeenAt) : NaN;
      const previouslySeen = Number.isFinite(lastSeenMs);
      const online = previouslySeen && Date.now() - lastSeenMs <= thresholdMs;

      if (previouslySeen && !online) {
        const elapsedSec = Math.max(
          thresholdSec,
          Math.floor((Date.now() - lastSeenMs) / 1000),
        );
        const message = `Connector Agent on ${host.name} has been offline for ${elapsedSec}s (threshold: ${thresholdSec}s).`;
        if (existingAlert) {
          await db
            .update(tables.resourceAlertEvents)
            .set({
              value: elapsedSec,
              threshold: thresholdSec,
              message,
              lastSeenAt: now,
            })
            .where(eq(tables.resourceAlertEvents.id, existingAlert.id));
        } else {
          const inserted = await db
            .insert(tables.resourceAlertEvents)
            .values({
              userId,
              hostId: host.id,
              alertKey: "agent.offline",
              metric: "agent_offline",
              severity: "critical",
              value: elapsedSec,
              threshold: thresholdSec,
              message,
              status: "active",
              firstSeenAt: now,
              lastSeenAt: now,
            })
            .returning({ id: tables.resourceAlertEvents.id });
          alerted += 1;
          emitAlertUpdatedEvent(userId, {
            hostId: host.id,
            alertId: inserted[0]?.id,
            alertKey: "agent.offline",
            metric: "agent_offline",
            severity: "critical",
            status: "active",
            updatedAt: now,
          });
          void this.webhooks
            .dispatchAlert(userId, host.id, {
              metric: "agent_offline",
              value: elapsedSec,
              threshold: thresholdSec,
              severity: "critical",
              status: "active",
              message,
            })
            .catch(() => {});
        }
      } else if (online && existingAlert) {
        await db
          .update(tables.resourceAlertEvents)
          .set({ status: "resolved", lastSeenAt: now, resolvedAt: now })
          .where(eq(tables.resourceAlertEvents.id, existingAlert.id));
        resolved += 1;
        emitAlertUpdatedEvent(userId, {
          hostId: host.id,
          alertId: existingAlert.id,
          alertKey: existingAlert.alertKey,
          metric: existingAlert.metric,
          severity: existingAlert.severity,
          status: "resolved",
          updatedAt: now,
        });
      }
    }

    return { alerted, resolved };
  }

  async listAllAlerts(
    userId: string,
    filters: {
      status?: string;
      severity?: string;
      metric?: string;
      hostId?: string;
      q?: string;
      limit?: number;
    } = {},
  ) {
    const { db, tables } = getAsyncDb();
    const [userHosts, rows] = await Promise.all([
      db
        .select({ id: tables.hosts.id, name: tables.hosts.name })
        .from(tables.hosts)
        .where(eq(tables.hosts.userId, userId)),
      db
        .select()
        .from(tables.resourceAlertEvents)
        .where(eq(tables.resourceAlertEvents.userId, userId))
        .orderBy(desc(tables.resourceAlertEvents.lastSeenAt))
        .limit(500),
    ]);
    const hostNameMap = new Map(userHosts.map((h) => [h.id, h.name]));

    let activeCount = 0;
    let acknowledgedCount = 0;
    let resolvedCount = 0;
    const metricsSet = new Set<string>();

    for (const row of rows) {
      metricsSet.add(row.metric);
      if (row.status === "active") activeCount += 1;
      else if (row.status === "acknowledged") acknowledgedCount += 1;
      else resolvedCount += 1;
    }

    const qLower = (filters.q ?? "").trim().toLowerCase();
    const limit = Math.min(Math.max(filters.limit ?? 200, 10), 500);

    const items = rows
      .map((row) => ({
        id: row.id,
        host_id: row.hostId,
        host_name: hostNameMap.get(row.hostId) ?? row.hostId,
        key: row.alertKey,
        metric: row.metric,
        severity: row.severity,
        value: row.value,
        threshold: row.threshold,
        message: row.message,
        status: row.status as "active" | "acknowledged" | "resolved",
        first_seen_at: row.firstSeenAt,
        last_seen_at: row.lastSeenAt,
        acknowledged_at: row.acknowledgedAt ?? null,
        acknowledged_by: row.acknowledgedBy ?? null,
        resolved_at: row.resolvedAt ?? null,
      }))
      .filter((item) => {
        if (filters.status && filters.status !== "all" && item.status !== filters.status)
          return false;
        if (filters.severity && filters.severity !== "all" && item.severity !== filters.severity)
          return false;
        if (filters.metric && filters.metric !== "all" && item.metric !== filters.metric)
          return false;
        if (filters.hostId && filters.hostId !== "all" && item.host_id !== filters.hostId)
          return false;
        if (qLower) {
          const hay = [item.host_name, item.metric, item.key, item.message, item.severity]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        return true;
      })
      .slice(0, limit);

    return {
      summary: {
        total: rows.length,
        active: activeCount,
        acknowledged: acknowledgedCount,
        resolved: resolvedCount,
      },
      metrics: Array.from(metricsSet).sort((a, b) => a.localeCompare(b)),
      hosts: userHosts,
      items,
    };
  }

  async acknowledgeAlert(userId: string, alertId: number, actorEmail: string) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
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

    const now = new Date().toISOString();
    const nextStatus =
      existing.status === "resolved" ? ("resolved" as const) : ("acknowledged" as const);
    await db
      .update(tables.resourceAlertEvents)
      .set({
        status: nextStatus,
        acknowledgedAt: now,
        acknowledgedBy: actorEmail,
        lastSeenAt: now,
      })
      .where(eq(tables.resourceAlertEvents.id, alertId));

    emitAlertUpdatedEvent(userId, {
      hostId: existing.hostId,
      alertId,
      alertKey: existing.alertKey,
      metric: existing.metric,
      severity: existing.severity,
      status: nextStatus,
      updatedAt: now,
    });

    return {
      id: alertId,
      host_id: existing.hostId,
      status: nextStatus,
      acknowledged_at: now,
      acknowledged_by: actorEmail,
    };
  }

  async resolveAlert(userId: string, alertId: number) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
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

    const now = new Date().toISOString();
    await db
      .update(tables.resourceAlertEvents)
      .set({
        status: "resolved",
        resolvedAt: now,
        lastSeenAt: now,
      })
      .where(eq(tables.resourceAlertEvents.id, alertId));

    emitAlertUpdatedEvent(userId, {
      hostId: existing.hostId,
      alertId,
      alertKey: existing.alertKey,
      metric: existing.metric,
      severity: existing.severity,
      status: "resolved",
      updatedAt: now,
    });

    return {
      id: alertId,
      host_id: existing.hostId,
      status: "resolved",
      resolved_at: now,
    };
  }

  async buildFleetOverview(userId: string) {
    await this.checkOfflineAgentsAndDispatch(userId);
    const { db, tables } = getAsyncDb();
    const [rawHosts, activeAlerts] = await Promise.all([
      db.select().from(tables.hosts).where(eq(tables.hosts.userId, userId)),
      db
        .select({
          hostId: tables.resourceAlertEvents.hostId,
          severity: tables.resourceAlertEvents.severity,
        })
        .from(tables.resourceAlertEvents)
        .where(
          and(
            eq(tables.resourceAlertEvents.userId, userId),
            eq(tables.resourceAlertEvents.status, "active"),
          ),
        ),
    ]);

    const userHosts = rawHosts.slice().sort((a, b) => a.name.localeCompare(b.name));
    const alertCountByHost = new Map<string, number>();
    for (const row of activeAlerts) {
      alertCountByHost.set(row.hostId, (alertCountByHost.get(row.hostId) ?? 0) + 1);
    }

    const cpuValues: number[] = [];
    const memoryValues: number[] = [];
    const diskValues: number[] = [];
    let onlineCount = 0;

    const devices = await Promise.all(
      userHosts.map(async (host) => {
        const online = isAgentOnline(host.agentLastSeenAt);
        if (online) onlineCount += 1;

        const latest = firstRow(
          await db
            .select({
              collectedAt: tables.hostMonitoringSamples.collectedAt,
              metrics: tables.hostMonitoringSamples.metrics,
            })
            .from(tables.hostMonitoringSamples)
            .where(
              and(
                eq(tables.hostMonitoringSamples.userId, userId),
                eq(tables.hostMonitoringSamples.hostId, host.id),
              ),
            )
            .orderBy(desc(tables.hostMonitoringSamples.collectedAt))
            .limit(1),
        );

        const raw = (latest?.metrics ?? null) as Record<string, unknown> | null;
        let cpuPercent: number | null = null;
        let memoryPercent: number | null = null;
        let diskPercent: number | null = null;
        let load1m: number | null = null;

        if (raw) {
          if (typeof raw.cpu_percent === "number" && Number.isFinite(raw.cpu_percent)) {
            cpuPercent = Math.round(raw.cpu_percent * 10) / 10;
            cpuValues.push(cpuPercent);
          }
          const memTotal = Number(raw.memory_total_bytes);
          const memAvail = Number(raw.memory_available_bytes);
          if (Number.isFinite(memTotal) && memTotal > 0 && Number.isFinite(memAvail)) {
            memoryPercent = Math.round(((memTotal - memAvail) / memTotal) * 1000) / 10;
            memoryValues.push(memoryPercent);
          }
          const diskTotal = Number(raw.disk_total_bytes);
          const diskUsed = Number(raw.disk_used_bytes);
          if (Number.isFinite(diskTotal) && diskTotal > 0 && Number.isFinite(diskUsed)) {
            diskPercent = Math.round((diskUsed / diskTotal) * 1000) / 10;
            diskValues.push(diskPercent);
          }
          if (typeof raw.load_1m === "number" && Number.isFinite(raw.load_1m)) {
            load1m = Math.round(raw.load_1m * 100) / 100;
          }
        }

        return {
          id: host.id,
          name: host.name,
          hostname: host.hostname,
          connection_type: host.connectionType,
          folder_id: host.folderId ?? null,
          tags: Array.isArray(host.tags) ? host.tags : [],
          agent_online: online,
          agent_last_seen_at: host.agentLastSeenAt ?? null,
          agent_version: host.agentVersion ?? null,
          active_alerts: alertCountByHost.get(host.id) ?? 0,
          collected_at: latest?.collectedAt ?? null,
          metrics: raw
            ? {
                cpu_percent: cpuPercent,
                memory_percent: memoryPercent,
                disk_percent: diskPercent,
                load_1m: load1m,
                os: typeof raw.os === "string" ? raw.os : null,
                uptime_seconds:
                  typeof raw.uptime_seconds === "number" && Number.isFinite(raw.uptime_seconds)
                    ? raw.uptime_seconds
                    : null,
              }
            : null,
        };
      }),
    );

    const avg = (arr: number[]) =>
      arr.length > 0
        ? Math.round((arr.reduce((sum, n) => sum + n, 0) / arr.length) * 10) / 10
        : null;

    return {
      summary: {
        total: devices.length,
        online: onlineCount,
        offline: devices.length - onlineCount,
        active_alerts: activeAlerts.length,
        avg_cpu: avg(cpuValues),
        avg_memory: avg(memoryValues),
        avg_disk: avg(diskValues),
      },
      devices,
    };
  }

  async buildDashboardUpdatePayload(userId: string) {
    await this.checkOfflineAgentsAndDispatch(userId);
    const { db, tables } = getAsyncDb();
    const [jobs, alerts] = await Promise.all([
      db
        .select({ id: tables.remoteJobs.id, status: tables.remoteJobs.status })
        .from(tables.remoteJobs)
        .where(eq(tables.remoteJobs.userId, userId))
        .orderBy(desc(tables.remoteJobs.startedAt))
        .limit(25),
      db
        .select({
          id: tables.resourceAlertEvents.id,
          host_id: tables.resourceAlertEvents.hostId,
          key: tables.resourceAlertEvents.alertKey,
          message: tables.resourceAlertEvents.message,
          status: tables.resourceAlertEvents.status,
        })
        .from(tables.resourceAlertEvents)
        .where(eq(tables.resourceAlertEvents.userId, userId))
        .orderBy(desc(tables.resourceAlertEvents.lastSeenAt))
        .limit(50),
    ]);

    return { jobs, alerts, services: [] };
  }
}
