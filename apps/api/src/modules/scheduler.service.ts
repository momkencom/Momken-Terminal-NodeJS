import crypto from "node:crypto";
import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { getDatabase } from "../db";
import { jobSchedules, remoteJobs, users } from "../db/schema";
import { loadOwnedHostConfig, recordAuditEvent, selectDeviceChannel } from "../terminal-engine/host-loader";
import { getSshManager } from "../terminal-engine/ssh-manager";
import { AgentsService, shouldFallbackToSSH } from "./agents.service";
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
    // Allow CLI scripts / test runners to exit cleanly without waiting on the interval.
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
      const { db } = getDatabase();
      const allUsers = db.select({ id: users.id }).from(users).all();
      const nowMs = now.getTime();

      for (const user of allUsers) {
        const settings = getMonitoringSettings(user.id);
        if (!settings.scheduler_enabled || settings.offline_check_interval_sec === 0) continue;
        const intervalMs = settings.offline_check_interval_sec * 1000;
        const lastCheck = this.lastOfflineCheckByUser.get(user.id) ?? 0;
        if (nowMs - lastCheck >= intervalMs) {
          this.lastOfflineCheckByUser.set(user.id, nowMs);
          try {
            this.monitoring.checkOfflineAgentsAndDispatch(user.id);
            offlineChecks += 1;
          } catch {
            // Keep scheduler resilient across individual user check failures.
          }
        }
      }

      const nowIso = now.toISOString();
      const schedules = db
        .select()
        .from(jobSchedules)
        .where(eq(jobSchedules.enabled, true))
        .all();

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
    schedule: typeof jobSchedules.$inferSelect,
    trigger: "scheduler" | "manual",
  ) {
    const { db } = getDatabase();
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
        host = loadOwnedHostConfig(schedule.userId, hostId);
      } catch {
        continue;
      }

      const jobId = crypto.randomUUID();
      db.insert(remoteJobs)
        .values({
          id: jobId,
          userId: schedule.userId,
          tokenId,
          hostId: host.id,
          command: schedule.command,
          status: "running",
          startedAt: nowIso,
        })
        .run();

      launched.push({ id: jobId, host_id: host.id });

      void (async () => {
        try {
          const channel = selectDeviceChannel(host);
          let output = "";
          let exitCode = 0;

          if (channel === "agent") {
            try {
              const res = await this.agents.runAgentCommand(
                host.id,
                schedule.userId,
                schedule.command,
                schedule.timeoutSeconds * 1000,
              );
              output = res.output;
              exitCode = res.exitCode;
            } catch (err) {
              if (shouldFallbackToSSH(err) && host.connectionType === "hybrid") {
                const sshRes = await getSshManager().runCommand(
                  host,
                  schedule.command,
                  schedule.timeoutSeconds * 1000,
                );
                output = sshRes.output;
                exitCode = sshRes.exitCode;
              } else {
                throw err;
              }
            }
          } else {
            const sshRes = await getSshManager().runCommand(
              host,
              schedule.command,
              schedule.timeoutSeconds * 1000,
            );
            output = sshRes.output;
            exitCode = sshRes.exitCode;
          }

          db.update(remoteJobs)
            .set({
              status: "finished",
              output: output.slice(0, 65536),
              exitCode,
              finishedAt: new Date().toISOString(),
            })
            .where(eq(remoteJobs.id, jobId))
            .run();
        } catch (err) {
          db.update(remoteJobs)
            .set({
              status: "failed",
              error: err instanceof Error ? err.message : "Scheduled execution failed",
              finishedAt: new Date().toISOString(),
            })
            .where(eq(remoteJobs.id, jobId))
            .run();
        }
      })();
    }

    const lastStatus = launched.length > 0 ? "ok" : "failed";
    db.update(jobSchedules)
      .set({
        lastRunAt: nowIso,
        nextRunAt: trigger === "scheduler" ? nextRunAt : (schedule.nextRunAt ?? nextRunAt),
        lastStatus,
        lastBatchId: batchId,
        updatedAt: nowIso,
      })
      .where(eq(jobSchedules.id, schedule.id))
      .run();

    recordAuditEvent({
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
