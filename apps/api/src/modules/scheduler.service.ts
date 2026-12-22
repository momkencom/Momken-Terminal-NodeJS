import crypto from "node:crypto";
import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { getAsyncDb } from "../db";
import type { jobSchedules as jobSchedulesTable } from "../db/schema";
import { loadOwnedHostConfig, recordAuditEvent } from "../terminal-engine/host-loader";
import { AgentsService } from "./agents.service";
import { emitJobUpdatedEvent } from "./live-events.service";
import { MonitoringService } from "./monitoring.service";
import { computeNextRunAt, getMonitoringSettings, type CadenceType } from "./scheduler";

@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private lastOfflineCheckByUser = new Map<string, number>();

  constructor(
    private readonly monitoring: MonitoringService,
    private readonly agents: AgentsService,
  ) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_SCHEDULER === "true") return;
    this.timer = setInterval(() => {
      void this.tick();
    }, 15_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now = new Date()): Promise<{ offlineChecks: number; schedulesRun: number }> {
    if (this.ticking) return { offlineChecks: 0, schedulesRun: 0 };
    this.ticking = true;
    let offlineChecks = 0;
    let schedulesRun = 0;

    try {
      const { db, tables } = getAsyncDb();
      const allUsers = await db.select({ id: tables.users.id }).from(tables.users);
      const nowMs = now.getTime();

      for (const user of allUsers) {
        const settings = await getMonitoringSettings(user.id);
        if (!settings.scheduler_enabled || settings.offline_check_interval_sec === 0) continue;
        const intervalMs = settings.offline_check_interval_sec * 1000;
        const lastCheck = this.lastOfflineCheckByUser.get(user.id) ?? 0;
        if (nowMs - lastCheck >= intervalMs) {
          this.lastOfflineCheckByUser.set(user.id, nowMs);
          try {
            await this.monitoring.checkOfflineAgentsAndDispatch(user.id);
            offlineChecks += 1;
          } catch {
            // Keep scheduler resilient across individual user check failures.
          }
        }
      }

      const nowIso = now.toISOString();
      const schedules = await db
        .select()
        .from(tables.jobSchedules)
        .where(eq(tables.jobSchedules.enabled, true));

      for (const schedule of schedules) {
        if (schedule.nextRunAt && schedule.nextRunAt > nowIso) continue;
        try {
          await this.executeSchedule(schedule, "scheduler");
          schedulesRun += 1;
        } catch {
          // Ensure one failing schedule does not halt remaining schedules.
        }
      }
    } finally {
      this.ticking = false;
    }

    return { offlineChecks, schedulesRun };
  }

  async executeSchedule(
    schedule: typeof jobSchedulesTable.$inferSelect,
    trigger: "scheduler" | "manual",
  ) {
    const { db, tables } = getAsyncDb();
    const now = new Date();
    const nowIso = now.toISOString();
    const batchId = crypto.randomUUID();
    const tokenId = `schedule:${schedule.id}`;
    const hostIds = Array.isArray(schedule.hostIds) ? schedule.hostIds : [];

    const nextRunAt = computeNextRunAt(
      {
        cadenceType: schedule.cadenceType as CadenceType,
        intervalMinutes: schedule.intervalMinutes ?? null,
        timeOfDay: schedule.timeOfDay ?? null,
        dayOfWeek: schedule.dayOfWeek ?? null,
      },
      now,
    );

    const launched: Array<{ id: string; host_id: string }> = [];
    for (const hostId of hostIds) {
      let host;
      try {
        host = await loadOwnedHostConfig(schedule.userId, hostId);
      } catch {
        continue;
      }

      const jobId = crypto.randomUUID();
      await db.insert(tables.remoteJobs).values({
        id: jobId,
        userId: schedule.userId,
        tokenId,
        hostId: host.id,
        command: schedule.command,
        status: "running",
        startedAt: nowIso,
      });

      emitJobUpdatedEvent(schedule.userId, {
        source: "schedule",
        hostId: host.id,
        jobId,
        status: "running",
        updatedAt: nowIso,
      });

      launched.push({ id: jobId, host_id: host.id });

      void (async () => {
        try {
          const res = await this.agents.runAgentCommand(
            host.id,
            schedule.userId,
            schedule.command,
            schedule.timeoutSeconds * 1000,
          );
          const finishedAt = new Date().toISOString();
          await db
            .update(tables.remoteJobs)
            .set({
              status: "finished",
              output: res.output.slice(0, 65536),
              exitCode: res.exitCode,
              finishedAt,
            })
            .where(eq(tables.remoteJobs.id, jobId));
          emitJobUpdatedEvent(schedule.userId, {
            source: "schedule",
            hostId: host.id,
            jobId,
            status: "finished",
            updatedAt: finishedAt,
          });
        } catch (err) {
          const finishedAt = new Date().toISOString();
          await db
            .update(tables.remoteJobs)
            .set({
              status: "failed",
              error: err instanceof Error ? err.message : "Scheduled execution failed",
              finishedAt,
            })
            .where(eq(tables.remoteJobs.id, jobId));
          emitJobUpdatedEvent(schedule.userId, {
            source: "schedule",
            hostId: host.id,
            jobId,
            status: "failed",
            updatedAt: finishedAt,
          });
        }
      })();
    }

    const lastStatus = launched.length > 0 ? "ok" : "failed";
    await db
      .update(tables.jobSchedules)
      .set({
        lastRunAt: nowIso,
        nextRunAt: trigger === "scheduler" ? nextRunAt : (schedule.nextRunAt ?? nextRunAt),
        lastStatus,
        lastBatchId: batchId,
        updatedAt: nowIso,
      })
      .where(eq(tables.jobSchedules.id, schedule.id));

    await recordAuditEvent({
      userId: schedule.userId,
      actorType: trigger === "scheduler" ? "system" : "user",
      action: trigger === "scheduler" ? "job_schedule.triggered" : "job_schedule.run_now",
      resourceType: "job_schedule",
      resourceId: schedule.id,
      metadata: {
        name: schedule.name,
        batch_id: batchId,
        host_count: launched.length,
        next_run_at: nextRunAt,
      },
    });

    return {
      batch_id: batchId,
      schedule_id: schedule.id,
      count: launched.length,
      jobs: launched,
      last_run_at: nowIso,
      next_run_at: nextRunAt,
    };
  }
}
