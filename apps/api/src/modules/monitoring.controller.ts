import crypto from "node:crypto";
import type { Response } from "express";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";
import type { jobSchedules as jobSchedulesTable } from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { encryptSecret, getEncryptionKey } from "../common/secretbox";
import {
  normalizeTags,
  redactSecretValues,
  SUPPORTED_SECRET_ENVIRONMENTS,
} from "../common/validation";
import {
  loadOwnedHostConfig,
  recordAuditEvent,
  type RuntimeHostConfig,
} from "../terminal-engine/host-loader";
import { AgentsService } from "./agents.service";
import { emitJobUpdatedEvent } from "./live-events.service";
import { devicePowerCommand, MonitoringService } from "./monitoring.service";
import { resolveJobSecretBindings } from "./secrets.controller";
import {
  clearHostThresholdOverride,
  getBuiltInDefaultThresholds,
  getEffectiveGlobalThresholds,
  getEffectiveThresholds,
  getGlobalThresholdRecord,
  getHostThresholdOverride,
  upsertThresholds,
  validateThresholdPatch,
} from "./alert-thresholds";
import {
  computeNextRunAt,
  getMonitoringSettings,
  upsertMonitoringSettings,
  validateMonitoringSettingsPatch,
  validateScheduleBody,
} from "./scheduler";
import { SchedulerService } from "./scheduler.service";

interface ActiveJobRuntime {
  controller: AbortController;
}

const activeWebJobs = new Map<string, ActiveJobRuntime>();

@Controller("api/v1")
@UseGuards(SessionAuthGuard)
export class MonitoringController {
  private monitoring = new MonitoringService();
  private agents = new AgentsService();
  private scheduler = new SchedulerService(this.monitoring, this.agents);

  @Get("fleet/overview")
  async getFleetOverview(@CurrentUser() user: AuthenticatedUser) {
    return this.monitoring.buildFleetOverview(user.id);
  }

  @Get("alerts")
  async listFleetAlerts(
    @CurrentUser() user: AuthenticatedUser,
    @Query("status") status = "all",
    @Query("severity") severity = "all",
    @Query("metric") metric = "all",
    @Query("host_id") hostId = "all",
    @Query("q") q = "",
    @Query("limit") limitStr = "200",
  ) {
    const limit = Number.parseInt(limitStr, 10);
    return this.monitoring.listAllAlerts(user.id, {
      status,
      severity,
      metric,
      hostId,
      q,
      limit: Number.isFinite(limit) ? limit : 200,
    });
  }

  @Post("alerts/:id/acknowledge")
  @HttpCode(200)
  async acknowledgeFleetAlert(
    @Param("id") idStr: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const alertId = Number.parseInt(idStr, 10);
    if (!Number.isInteger(alertId) || alertId <= 0) {
      throw new BadRequestException("Invalid alert id");
    }
    const result = await this.monitoring.acknowledgeAlert(user.id, alertId, user.email);
    if (!result) throw new NotFoundException("Alert not found");
    await recordAuditEvent({
      userId: user.id,
      action: "alert.acknowledged",
      resourceType: "host",
      resourceId: result.host_id,
      metadata: { alert_id: alertId, by: user.email },
    });
    return result;
  }

  @Post("alerts/:id/resolve")
  @HttpCode(200)
  async resolveFleetAlert(
    @Param("id") idStr: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const alertId = Number.parseInt(idStr, 10);
    if (!Number.isInteger(alertId) || alertId <= 0) {
      throw new BadRequestException("Invalid alert id");
    }
    const result = await this.monitoring.resolveAlert(user.id, alertId);
    if (!result) throw new NotFoundException("Alert not found");
    await recordAuditEvent({
      userId: user.id,
      action: "alert.resolved",
      resourceType: "host",
      resourceId: result.host_id,
      metadata: { alert_id: alertId },
    });
    return result;
  }

  @Get("settings/monitoring")
  async getMonitoringConfig(@CurrentUser() user: AuthenticatedUser) {
    return getMonitoringSettings(user.id);
  }

  @Put("settings/monitoring")
  async updateMonitoringConfig(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const patch = validateMonitoringSettingsPatch(body ?? {});
    const saved = await upsertMonitoringSettings(user.id, patch);
    await recordAuditEvent({
      userId: user.id,
      action: "settings.monitoring_updated",
      resourceType: "settings",
      resourceId: "monitoring",
      metadata: {
        scheduler_enabled: saved.scheduler_enabled,
        offline_check_interval_sec: saved.offline_check_interval_sec,
        offline_threshold_sec: saved.offline_threshold_sec,
      },
    });
    return saved;
  }

  @Get("hosts/:id/monitoring")
  async getHostMonitoring(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = await loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }

    try {
      const snapshot = await this.monitoring.collectSnapshot(host);
      await this.monitoring.persistSnapshot(user.id, id, snapshot);
      return snapshot;
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Could not collect device telemetry",
      );
    }
  }

  @Get("hosts/:id/monitoring/history")
  async getHistory(
    @Param("id") id: string,
    @Query("hours") hoursStr = "24",
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const exists = firstRow(
      await db
        .select({ id: tables.hosts.id })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!exists) throw new NotFoundException("Device not found");
    const hours = Number.parseInt(hoursStr, 10);
    return this.monitoring.getMonitoringHistory(user.id, id, Number.isFinite(hours) ? hours : 24);
  }

  @Get("hosts/:id/alerts")
  async getAlerts(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const exists = firstRow(
      await db
        .select({ id: tables.hosts.id })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!exists) throw new NotFoundException("Device not found");

    return db
      .select({
        id: tables.resourceAlertEvents.id,
        key: tables.resourceAlertEvents.alertKey,
        metric: tables.resourceAlertEvents.metric,
        severity: tables.resourceAlertEvents.severity,
        value: tables.resourceAlertEvents.value,
        threshold: tables.resourceAlertEvents.threshold,
        message: tables.resourceAlertEvents.message,
        status: tables.resourceAlertEvents.status,
        first_seen_at: tables.resourceAlertEvents.firstSeenAt,
        last_seen_at: tables.resourceAlertEvents.lastSeenAt,
        resolved_at: tables.resourceAlertEvents.resolvedAt,
      })
      .from(tables.resourceAlertEvents)
      .where(
        and(
          eq(tables.resourceAlertEvents.userId, user.id),
          eq(tables.resourceAlertEvents.hostId, id),
        ),
      )
      .orderBy(desc(tables.resourceAlertEvents.lastSeenAt))
      .limit(100);
  }

  @Get("settings/alert-thresholds")
  async getGlobalAlertThresholds(@CurrentUser() user: AuthenticatedUser) {
    const [saved, effective] = await Promise.all([
      getGlobalThresholdRecord(user.id),
      getEffectiveGlobalThresholds(user.id),
    ]);
    return {
      saved,
      effective,
      defaults: getBuiltInDefaultThresholds(),
    };
  }

  @Put("settings/alert-thresholds")
  async updateGlobalAlertThresholds(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const patch = validateThresholdPatch(body ?? {});
    const saved = await upsertThresholds(user.id, null, patch);
    const effective = await getEffectiveGlobalThresholds(user.id);
    await recordAuditEvent({
      userId: user.id,
      action: "alert_thresholds.global_updated",
      resourceType: "settings",
      resourceId: "alert-thresholds",
      metadata: { effective },
    });
    return {
      saved,
      effective,
      defaults: getBuiltInDefaultThresholds(),
    };
  }

  @Get("hosts/:id/alert-thresholds")
  async getHostAlertThresholds(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const exists = firstRow(
      await db
        .select({ id: tables.hosts.id })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!exists) throw new NotFoundException("Device not found");

    const [override, effective, global] = await Promise.all([
      getHostThresholdOverride(user.id, id),
      getEffectiveThresholds(user.id, id),
      getEffectiveGlobalThresholds(user.id),
    ]);
    return {
      override,
      effective,
      global,
      defaults: getBuiltInDefaultThresholds(),
    };
  }

  @Put("hosts/:id/alert-thresholds")
  async updateHostAlertThresholds(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const exists = firstRow(
      await db
        .select({ id: tables.hosts.id })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!exists) throw new NotFoundException("Device not found");

    const patch = validateThresholdPatch(body ?? {});
    const override = await upsertThresholds(user.id, id, patch);
    const [effective, global] = await Promise.all([
      getEffectiveThresholds(user.id, id),
      getEffectiveGlobalThresholds(user.id),
    ]);
    await recordAuditEvent({
      userId: user.id,
      action: "alert_thresholds.host_updated",
      resourceType: "host",
      resourceId: id,
      metadata: { override, effective },
    });
    return {
      override,
      effective,
      global,
      defaults: getBuiltInDefaultThresholds(),
    };
  }

  @Delete("hosts/:id/alert-thresholds")
  async resetHostAlertThresholds(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const exists = firstRow(
      await db
        .select({ id: tables.hosts.id })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!exists) throw new NotFoundException("Device not found");

    await clearHostThresholdOverride(user.id, id);
    const [override, effective, global] = await Promise.all([
      getHostThresholdOverride(user.id, id),
      getEffectiveThresholds(user.id, id),
      getEffectiveGlobalThresholds(user.id),
    ]);
    await recordAuditEvent({
      userId: user.id,
      action: "alert_thresholds.host_reset",
      resourceType: "host",
      resourceId: id,
      metadata: { effective },
    });
    return {
      override,
      effective,
      global,
      defaults: getBuiltInDefaultThresholds(),
    };
  }

  @Post("hosts/:id/control/power")
  @HttpCode(200)
  async devicePowerControl(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = await loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const action = String(body?.action ?? "").trim();
    let cmd: string;
    try {
      cmd = devicePowerCommand(action);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid power action");
    }
    const res = await this.monitoring.runMonitoringCommand(host, cmd, 10_000).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "Power command failed");
    });
    await recordAuditEvent({
      userId: user.id,
      action: `device.power.${action}`,
      resourceType: "host",
      resourceId: id,
      metadata: { action, exit_code: res.exitCode },
    });
    return { ok: true, action, output: res.output };
  }

  @Get("jobs")
  async listJobs(@CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    return db
      .select({
        id: tables.remoteJobs.id,
        host_id: tables.remoteJobs.hostId,
        command: tables.remoteJobs.command,
        status: tables.remoteJobs.status,
        output: tables.remoteJobs.output,
        exit_code: tables.remoteJobs.exitCode,
        error: tables.remoteJobs.error,
        started_at: tables.remoteJobs.startedAt,
        finished_at: tables.remoteJobs.finishedAt,
      })
      .from(tables.remoteJobs)
      .where(
        and(eq(tables.remoteJobs.userId, user.id), eq(tables.remoteJobs.tokenId, "web-console")),
      )
      .orderBy(desc(tables.remoteJobs.startedAt))
      .limit(50);
  }

  @Get("job-templates")
  async listJobTemplates(@CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.jobTemplates)
      .where(eq(tables.jobTemplates.userId, user.id));
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      command: row.command,
      tags: Array.isArray(row.tags) ? row.tags : [],
      default_environment: row.defaultEnvironment,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    }));
  }

  private validateJobTemplateBody(body: Record<string, unknown>) {
    const name = String(body?.name ?? "").trim();
    const description = String(body?.description ?? "").trim();
    const command = String(body?.command ?? "");
    const rawEnv = String(body?.default_environment ?? "development").trim();
    const defaultEnvironment = rawEnv || "development";
    if (name.length < 1 || name.length > 80) {
      throw new BadRequestException("Template name must be between 1 and 80 characters");
    }
    if (description.length > 300) {
      throw new BadRequestException("Template description must be at most 300 characters");
    }
    if (!command.trim() || Buffer.byteLength(command, "utf8") > 16384 || command.includes("\0")) {
      throw new BadRequestException("command must be non-empty and at most 16 KiB");
    }
    if (!SUPPORTED_SECRET_ENVIRONMENTS.has(defaultEnvironment) || defaultEnvironment === "") {
      throw new BadRequestException(
        "default_environment must be development, staging, or production",
      );
    }
    return {
      name,
      description,
      command,
      tags: normalizeTags(body?.tags),
      defaultEnvironment,
    };
  }

  @Post("job-templates")
  async createJobTemplate(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const validated = this.validateJobTemplateBody(body ?? {});
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const { db, tables } = getAsyncDb();
    await db.insert(tables.jobTemplates).values({
      id,
      userId: user.id,
      name: validated.name,
      description: validated.description,
      command: validated.command,
      tags: validated.tags,
      defaultEnvironment: validated.defaultEnvironment,
      createdAt: now,
      updatedAt: now,
    });
    await recordAuditEvent({
      userId: user.id,
      action: "job_template.created",
      resourceType: "job_template",
      resourceId: id,
      metadata: { name: validated.name, tags: validated.tags },
    });
    return {
      id,
      name: validated.name,
      description: validated.description,
      command: validated.command,
      tags: validated.tags,
      default_environment: validated.defaultEnvironment,
      created_at: now,
      updated_at: now,
    };
  }

  @Put("job-templates/:id")
  async updateJobTemplate(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.jobTemplates)
        .where(and(eq(tables.jobTemplates.id, id), eq(tables.jobTemplates.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Job template not found");

    const validated = this.validateJobTemplateBody(body ?? {});
    const now = new Date().toISOString();
    await db
      .update(tables.jobTemplates)
      .set({
        name: validated.name,
        description: validated.description,
        command: validated.command,
        tags: validated.tags,
        defaultEnvironment: validated.defaultEnvironment,
        updatedAt: now,
      })
      .where(and(eq(tables.jobTemplates.id, id), eq(tables.jobTemplates.userId, user.id)));
    await recordAuditEvent({
      userId: user.id,
      action: "job_template.updated",
      resourceType: "job_template",
      resourceId: id,
      metadata: { name: validated.name, tags: validated.tags },
    });
    return {
      id,
      name: validated.name,
      description: validated.description,
      command: validated.command,
      tags: validated.tags,
      default_environment: validated.defaultEnvironment,
      created_at: existing.createdAt,
      updated_at: now,
    };
  }

  @Delete("job-templates/:id")
  @HttpCode(200)
  async deleteJobTemplate(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select({ id: tables.jobTemplates.id, name: tables.jobTemplates.name })
        .from(tables.jobTemplates)
        .where(and(eq(tables.jobTemplates.id, id), eq(tables.jobTemplates.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Job template not found");

    await db
      .delete(tables.jobTemplates)
      .where(and(eq(tables.jobTemplates.id, id), eq(tables.jobTemplates.userId, user.id)));
    await recordAuditEvent({
      userId: user.id,
      action: "job_template.deleted",
      resourceType: "job_template",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted" };
  }

  private async launchJobForHost(input: {
    user: AuthenticatedUser;
    host: RuntimeHostConfig;
    command: string;
    timeoutSec: number;
    environment: string;
    secretRefs?: Record<string, string>;
    batchId?: string;
  }) {
    const { user, host, command, timeoutSec, environment, secretRefs, batchId } = input;
    let resolvedEnv: Record<string, string> = {};
    let secretIds: string[] = [];
    try {
      const bound = await resolveJobSecretBindings(user.id, host.id, environment, secretRefs);
      resolvedEnv = bound.env;
      secretIds = bound.secretIds;
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid secret bindings");
    }

    const jobId = crypto.randomUUID();
    const now = new Date().toISOString();
    const { db, tables } = getAsyncDb();
    await db.insert(tables.remoteJobs).values({
      id: jobId,
      userId: user.id,
      tokenId: "web-console",
      hostId: host.id,
      command,
      status: "running",
      startedAt: now,
    });

    const controller = new AbortController();
    activeWebJobs.set(jobId, { controller });

    emitJobUpdatedEvent(user.id, {
      source: "remote_job",
      hostId: host.id,
      jobId,
      status: "running",
      updatedAt: now,
    });

    await recordAuditEvent({
      userId: user.id,
      action: "job.started",
      resourceType: "host",
      resourceId: host.id,
      metadata: {
        job_id: jobId,
        timeout_seconds: timeoutSec,
        environment,
        secret_ids: secretIds,
        ...(batchId ? { batch_id: batchId } : {}),
      },
    });

    void (async () => {
      try {
        const encKey = getEncryptionKey();
        const encryptedEnv: Record<string, string> = {};
        for (const [k, v] of Object.entries(resolvedEnv)) {
          encryptedEnv[k] = encryptSecret(encKey, v);
        }
        const res = await this.agents.runAgentTask(
          host.id,
          user.id,
          "job_exec",
          { command, encrypted_environment: encryptedEnv },
          timeoutSec * 1000,
        );
        const output = res.output;
        const exitCode = res.exitCode;

        const currentRow = firstRow(
          await db
            .select({ status: tables.remoteJobs.status })
            .from(tables.remoteJobs)
            .where(eq(tables.remoteJobs.id, jobId))
            .limit(1),
        );
        const finalStatus =
          currentRow?.status === "stopping" || controller.signal.aborted
            ? "stopped"
            : "finished";
        const finishedAt = new Date().toISOString();
        await db
          .update(tables.remoteJobs)
          .set({
            status: finalStatus,
            output: redactSecretValues(output, resolvedEnv).slice(0, 65536),
            exitCode,
            finishedAt,
          })
          .where(eq(tables.remoteJobs.id, jobId));
        emitJobUpdatedEvent(user.id, {
          source: "remote_job",
          hostId: host.id,
          jobId,
          status: finalStatus,
          updatedAt: finishedAt,
        });
      } catch (err) {
        const msg = redactSecretValues(
          err instanceof Error ? err.message : "Job execution failed",
          resolvedEnv,
        );
        const finalStatus = controller.signal.aborted ? "stopped" : "failed";
        const finishedAt = new Date().toISOString();
        await db
          .update(tables.remoteJobs)
          .set({
            status: finalStatus,
            error: msg,
            finishedAt,
          })
          .where(eq(tables.remoteJobs.id, jobId));
        emitJobUpdatedEvent(user.id, {
          source: "remote_job",
          hostId: host.id,
          jobId,
          status: finalStatus,
          updatedAt: finishedAt,
        });
      } finally {
        activeWebJobs.delete(jobId);
      }
    })();

    return {
      id: jobId,
      host_id: host.id,
      command,
      status: "running",
      exit_code: 0,
      started_at: now,
    };
  }

  @Post("jobs")
  async startJob(@Body() body: Record<string, unknown>, @CurrentUser() user: AuthenticatedUser) {
    const hostId = String(body?.host_id ?? "").trim();
    const command = String(body?.command ?? "");
    const timeoutSec = body?.timeout_seconds ? Number(body.timeout_seconds) : 60;
    const environment = String(body?.environment ?? "development").trim();
    const secretRefs =
      body?.secret_refs && typeof body.secret_refs === "object"
        ? (body.secret_refs as Record<string, string>)
        : undefined;

    if (!hostId) throw new BadRequestException("host_id is required");
    if (!command || Buffer.byteLength(command, "utf8") > 16384 || command.includes("\0")) {
      throw new BadRequestException("command must be non-empty and at most 16 KiB");
    }
    if (!Number.isFinite(timeoutSec) || timeoutSec < 1 || timeoutSec > 60) {
      throw new BadRequestException("timeout_seconds must be between 1 and 60");
    }

    let host;
    try {
      host = await loadOwnedHostConfig(user.id, hostId);
    } catch {
      throw new NotFoundException("Device not found");
    }

    return this.launchJobForHost({
      user,
      host,
      command,
      timeoutSec,
      environment,
      secretRefs,
    });
  }

  @Post("jobs/batch")
  async startBatchJobs(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const rawHostIds = Array.isArray(body?.host_ids) ? body.host_ids : [];
    const hostIds = Array.from(
      new Set(rawHostIds.map((item) => String(item ?? "").trim()).filter(Boolean)),
    );
    const command = String(body?.command ?? "");
    const timeoutSec = body?.timeout_seconds ? Number(body.timeout_seconds) : 60;
    const environment = String(body?.environment ?? "development").trim();

    if (hostIds.length === 0) {
      throw new BadRequestException("Select at least one device in host_ids");
    }
    if (hostIds.length > 20) {
      throw new BadRequestException("At most 20 devices can be targeted per batch run");
    }
    if (!command || Buffer.byteLength(command, "utf8") > 16384 || command.includes("\0")) {
      throw new BadRequestException("command must be non-empty and at most 16 KiB");
    }
    if (!Number.isFinite(timeoutSec) || timeoutSec < 1 || timeoutSec > 60) {
      throw new BadRequestException("timeout_seconds must be between 1 and 60");
    }

    const resolvedHosts = await Promise.all(
      hostIds.map(async (hostId) => {
        try {
          return await loadOwnedHostConfig(user.id, hostId);
        } catch {
          throw new NotFoundException(`Device not found: ${hostId}`);
        }
      }),
    );

    const batchId = crypto.randomUUID();
    const launched = [];
    for (const host of resolvedHosts) {
      launched.push(
        await this.launchJobForHost({
          user,
          host,
          command,
          timeoutSec,
          environment,
          batchId,
        }),
      );
    }

    await recordAuditEvent({
      userId: user.id,
      action: "job.batch_started",
      resourceType: "job_batch",
      resourceId: batchId,
      metadata: { host_count: launched.length, host_ids: hostIds, environment },
    });

    return { batch_id: batchId, count: launched.length, jobs: launched };
  }

  @Get("jobs/:id")
  async getJob(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const row = firstRow(
      await db
        .select()
        .from(tables.remoteJobs)
        .where(and(eq(tables.remoteJobs.id, id), eq(tables.remoteJobs.userId, user.id)))
        .limit(1),
    );
    if (!row) throw new NotFoundException("Job not found");
    return {
      id: row.id,
      host_id: row.hostId,
      command: row.command,
      status: row.status,
      output: row.output,
      exit_code: row.exitCode,
      error: row.error,
      started_at: row.startedAt,
      finished_at: row.finishedAt,
    };
  }

  @Post("jobs/:id/stop")
  @HttpCode(200)
  async stopJob(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const row = firstRow(
      await db
        .select()
        .from(tables.remoteJobs)
        .where(and(eq(tables.remoteJobs.id, id), eq(tables.remoteJobs.userId, user.id)))
        .limit(1),
    );
    if (!row) throw new NotFoundException("Job not found");
    if (row.status !== "running") {
      throw new BadRequestException("Job is not running");
    }
    activeWebJobs.get(id)?.controller.abort();
    await db
      .update(tables.remoteJobs)
      .set({ status: "stopping" })
      .where(and(eq(tables.remoteJobs.id, id), eq(tables.remoteJobs.userId, user.id)));
    emitJobUpdatedEvent(user.id, {
      source: "remote_job",
      hostId: row.hostId,
      jobId: id,
      status: "stopping",
      updatedAt: new Date().toISOString(),
    });
    return { id, status: "stopping" };
  }

  private serializeSchedule(row: typeof jobSchedulesTable.$inferSelect) {
    return {
      id: row.id,
      name: row.name,
      template_id: row.templateId ?? null,
      command: row.command,
      host_ids: Array.isArray(row.hostIds) ? row.hostIds : [],
      cadence_type: row.cadenceType,
      interval_minutes: row.intervalMinutes ?? null,
      time_of_day: row.timeOfDay ?? null,
      day_of_week: row.dayOfWeek ?? null,
      environment: row.environment,
      timeout_seconds: row.timeoutSeconds,
      enabled: Boolean(row.enabled),
      last_run_at: row.lastRunAt ?? null,
      next_run_at: row.nextRunAt ?? null,
      last_status: row.lastStatus ?? null,
      last_batch_id: row.lastBatchId ?? null,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    };
  }

  @Get("job-schedules")
  async listJobSchedules(@CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.jobSchedules)
      .where(eq(tables.jobSchedules.userId, user.id));
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows.map((row) => this.serializeSchedule(row));
  }

  @Post("job-schedules")
  async createJobSchedule(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const validated = validateScheduleBody(body ?? {});
    const { db, tables } = getAsyncDb();

    if (validated.templateId) {
      const tpl = firstRow(
        await db
          .select({ id: tables.jobTemplates.id })
          .from(tables.jobTemplates)
          .where(
            and(
              eq(tables.jobTemplates.id, validated.templateId),
              eq(tables.jobTemplates.userId, user.id),
            ),
          )
          .limit(1),
      );
      if (!tpl) throw new BadRequestException("Selected job template not found");
    }

    for (const hostId of validated.hostIds) {
      const exists = firstRow(
        await db
          .select({ id: tables.hosts.id })
          .from(tables.hosts)
          .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, user.id)))
          .limit(1),
      );
      if (!exists) throw new NotFoundException(`Device not found: ${hostId}`);
    }

    const id = crypto.randomUUID();
    const now = new Date();
    const nowIso = now.toISOString();
    const nextRunAt = validated.enabled
      ? computeNextRunAt(
          {
            cadenceType: validated.cadenceType,
            intervalMinutes: validated.intervalMinutes,
            timeOfDay: validated.timeOfDay,
            dayOfWeek: validated.dayOfWeek,
          },
          now,
        )
      : null;

    const insertedRows = await db
      .insert(tables.jobSchedules)
      .values({
        id,
        userId: user.id,
        name: validated.name,
        templateId: validated.templateId,
        command: validated.command,
        hostIds: validated.hostIds,
        cadenceType: validated.cadenceType,
        intervalMinutes: validated.intervalMinutes,
        timeOfDay: validated.timeOfDay,
        dayOfWeek: validated.dayOfWeek,
        environment: validated.environment,
        timeoutSeconds: validated.timeoutSeconds,
        enabled: validated.enabled,
        nextRunAt,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning();

    const created =
      insertedRows[0] ??
      firstRow(await db.select().from(tables.jobSchedules).where(eq(tables.jobSchedules.id, id)).limit(1))!;
    await recordAuditEvent({
      userId: user.id,
      action: "job_schedule.created",
      resourceType: "job_schedule",
      resourceId: id,
      metadata: {
        name: validated.name,
        cadence_type: validated.cadenceType,
        host_count: validated.hostIds.length,
        enabled: validated.enabled,
      },
    });
    return this.serializeSchedule(created);
  }

  @Put("job-schedules/:id")
  async updateJobSchedule(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.jobSchedules)
        .where(and(eq(tables.jobSchedules.id, id), eq(tables.jobSchedules.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Job schedule not found");

    const merged = {
      name: body?.name ?? existing.name,
      template_id: "template_id" in (body ?? {}) ? body.template_id : existing.templateId,
      command: body?.command ?? existing.command,
      host_ids: body?.host_ids ?? existing.hostIds,
      cadence_type: body?.cadence_type ?? existing.cadenceType,
      interval_minutes: body?.interval_minutes ?? existing.intervalMinutes,
      time_of_day: body?.time_of_day ?? existing.timeOfDay,
      day_of_week: body?.day_of_week ?? existing.dayOfWeek,
      environment: body?.environment ?? existing.environment,
      timeout_seconds: body?.timeout_seconds ?? existing.timeoutSeconds,
      enabled: body?.enabled ?? existing.enabled,
    };
    const validated = validateScheduleBody(merged);

    if (validated.templateId) {
      const tpl = firstRow(
        await db
          .select({ id: tables.jobTemplates.id })
          .from(tables.jobTemplates)
          .where(
            and(
              eq(tables.jobTemplates.id, validated.templateId),
              eq(tables.jobTemplates.userId, user.id),
            ),
          )
          .limit(1),
      );
      if (!tpl) throw new BadRequestException("Selected job template not found");
    }

    for (const hostId of validated.hostIds) {
      const exists = firstRow(
        await db
          .select({ id: tables.hosts.id })
          .from(tables.hosts)
          .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, user.id)))
          .limit(1),
      );
      if (!exists) throw new NotFoundException(`Device not found: ${hostId}`);
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const nextRunAt = validated.enabled
      ? computeNextRunAt(
          {
            cadenceType: validated.cadenceType,
            intervalMinutes: validated.intervalMinutes,
            timeOfDay: validated.timeOfDay,
            dayOfWeek: validated.dayOfWeek,
          },
          now,
        )
      : null;

    const updatedRows = await db
      .update(tables.jobSchedules)
      .set({
        name: validated.name,
        templateId: validated.templateId,
        command: validated.command,
        hostIds: validated.hostIds,
        cadenceType: validated.cadenceType,
        intervalMinutes: validated.intervalMinutes,
        timeOfDay: validated.timeOfDay,
        dayOfWeek: validated.dayOfWeek,
        environment: validated.environment,
        timeoutSeconds: validated.timeoutSeconds,
        enabled: validated.enabled,
        nextRunAt,
        updatedAt: nowIso,
      })
      .where(and(eq(tables.jobSchedules.id, id), eq(tables.jobSchedules.userId, user.id)))
      .returning();

    const updated =
      updatedRows[0] ??
      firstRow(await db.select().from(tables.jobSchedules).where(eq(tables.jobSchedules.id, id)).limit(1))!;
    await recordAuditEvent({
      userId: user.id,
      action: "job_schedule.updated",
      resourceType: "job_schedule",
      resourceId: id,
      metadata: {
        name: validated.name,
        cadence_type: validated.cadenceType,
        enabled: validated.enabled,
      },
    });
    return this.serializeSchedule(updated);
  }

  @Delete("job-schedules/:id")
  @HttpCode(200)
  async deleteJobSchedule(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select({ id: tables.jobSchedules.id, name: tables.jobSchedules.name })
        .from(tables.jobSchedules)
        .where(and(eq(tables.jobSchedules.id, id), eq(tables.jobSchedules.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Job schedule not found");

    await db
      .delete(tables.jobSchedules)
      .where(and(eq(tables.jobSchedules.id, id), eq(tables.jobSchedules.userId, user.id)));
    await recordAuditEvent({
      userId: user.id,
      action: "job_schedule.deleted",
      resourceType: "job_schedule",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted", id };
  }

  @Post("job-schedules/:id/run")
  @HttpCode(200)
  async runJobScheduleNow(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const schedule = firstRow(
      await db
        .select()
        .from(tables.jobSchedules)
        .where(and(eq(tables.jobSchedules.id, id), eq(tables.jobSchedules.userId, user.id)))
        .limit(1),
    );
    if (!schedule) throw new NotFoundException("Job schedule not found");

    return this.scheduler.executeSchedule(schedule, "manual");
  }

  @Get("job-schedules/:id/runs")
  async getJobScheduleRuns(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const schedule = firstRow(
      await db
        .select({ id: tables.jobSchedules.id })
        .from(tables.jobSchedules)
        .where(and(eq(tables.jobSchedules.id, id), eq(tables.jobSchedules.userId, user.id)))
        .limit(1),
    );
    if (!schedule) throw new NotFoundException("Job schedule not found");

    const tokenId = `schedule:${id}`;
    return db
      .select({
        id: tables.remoteJobs.id,
        host_id: tables.remoteJobs.hostId,
        command: tables.remoteJobs.command,
        status: tables.remoteJobs.status,
        output: tables.remoteJobs.output,
        exit_code: tables.remoteJobs.exitCode,
        error: tables.remoteJobs.error,
        started_at: tables.remoteJobs.startedAt,
        finished_at: tables.remoteJobs.finishedAt,
      })
      .from(tables.remoteJobs)
      .where(
        and(eq(tables.remoteJobs.userId, user.id), eq(tables.remoteJobs.tokenId, tokenId)),
      )
      .orderBy(desc(tables.remoteJobs.startedAt))
      .limit(50);
  }

  @Get("events")
  streamDashboardEvents(
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    res.write(": connected\n\n");

    let closed = false;
    const pushSnapshot = async () => {
      if (closed) return;
      try {
        const payload = await this.monitoring.buildDashboardUpdatePayload(user.id);
        if (!closed) {
          res.write(`event: dashboard.update\ndata: ${JSON.stringify(payload)}\n\n`);
        }
      } catch {
        // ignore transient write errors
      }
    };

    void pushSnapshot();
    const timer = setInterval(() => {
      void pushSnapshot();
    }, 10_000);
    timer.unref?.();
    res.on("close", () => {
      closed = true;
      clearInterval(timer);
    });
  }
}
