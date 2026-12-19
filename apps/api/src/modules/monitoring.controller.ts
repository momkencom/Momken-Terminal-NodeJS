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
import { getDatabase } from "../db";
import { hosts, jobSchedules, jobTemplates, remoteJobs, resourceAlertEvents } from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { encryptSecret, getEncryptionKey } from "../common/secretbox";
import { normalizeTags, redactSecretValues, SUPPORTED_SECRET_ENVIRONMENTS } from "../common/validation";
import {
  loadOwnedHostConfig,
  recordAuditEvent,
  selectDeviceChannel,
} from "../terminal-engine/host-loader";
import { getSshManager } from "../terminal-engine/ssh-manager";
import { AgentsService, shouldFallbackToSSH } from "./agents.service";
import {
  devicePowerCommand,
  dockerActionCommand,
  dockerInspectCommand,
  dockerLogsCommand,
  hostSystemdActionCommand,
  hostSystemdLogsCommand,
  hostSystemdShowCommand,
  MonitoringService,
  nginxActionCommand,
  processSignalCommand,
} from "./monitoring.service";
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
  getFleetOverview(@CurrentUser() user: AuthenticatedUser) {
    return this.monitoring.buildFleetOverview(user.id);
  }

  @Get("alerts")
  listFleetAlerts(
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
  acknowledgeFleetAlert(
    @Param("id") idStr: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const alertId = Number.parseInt(idStr, 10);
    if (!Number.isInteger(alertId) || alertId <= 0) {
      throw new BadRequestException("Invalid alert id");
    }
    const result = this.monitoring.acknowledgeAlert(user.id, alertId, user.email);
    if (!result) throw new NotFoundException("Alert not found");
    recordAuditEvent({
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
  resolveFleetAlert(
    @Param("id") idStr: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const alertId = Number.parseInt(idStr, 10);
    if (!Number.isInteger(alertId) || alertId <= 0) {
      throw new BadRequestException("Invalid alert id");
    }
    const result = this.monitoring.resolveAlert(user.id, alertId);
    if (!result) throw new NotFoundException("Alert not found");
    recordAuditEvent({
      userId: user.id,
      action: "alert.resolved",
      resourceType: "host",
      resourceId: result.host_id,
      metadata: { alert_id: alertId },
    });
    return result;
  }

  @Get("settings/monitoring")
  getMonitoringConfig(@CurrentUser() user: AuthenticatedUser) {
    return getMonitoringSettings(user.id);
  }

  @Put("settings/monitoring")
  updateMonitoringConfig(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const patch = validateMonitoringSettingsPatch(body ?? {});
    const saved = upsertMonitoringSettings(user.id, patch);
    recordAuditEvent({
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
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }

    try {
      const snapshot = await this.monitoring.collectSnapshot(host);
      this.monitoring.persistSnapshot(user.id, id, snapshot);
      return snapshot;
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Could not collect device telemetry",
      );
    }
  }

  @Get("hosts/:id/monitoring/history")
  getHistory(
    @Param("id") id: string,
    @Query("hours") hoursStr = "24",
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const exists = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!exists) throw new NotFoundException("Device not found");
    const hours = Number.parseInt(hoursStr, 10);
    return this.monitoring.getMonitoringHistory(user.id, id, Number.isFinite(hours) ? hours : 24);
  }

  @Get("hosts/:id/alerts")
  getAlerts(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const exists = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!exists) throw new NotFoundException("Device not found");

    return db
      .select({
        id: resourceAlertEvents.id,
        key: resourceAlertEvents.alertKey,
        metric: resourceAlertEvents.metric,
        severity: resourceAlertEvents.severity,
        value: resourceAlertEvents.value,
        threshold: resourceAlertEvents.threshold,
        message: resourceAlertEvents.message,
        status: resourceAlertEvents.status,
        first_seen_at: resourceAlertEvents.firstSeenAt,
        last_seen_at: resourceAlertEvents.lastSeenAt,
        resolved_at: resourceAlertEvents.resolvedAt,
      })
      .from(resourceAlertEvents)
      .where(and(eq(resourceAlertEvents.userId, user.id), eq(resourceAlertEvents.hostId, id)))
      .orderBy(desc(resourceAlertEvents.lastSeenAt))
      .limit(100)
      .all();
  }

  @Get("settings/alert-thresholds")
  getGlobalAlertThresholds(@CurrentUser() user: AuthenticatedUser) {
    return {
      saved: getGlobalThresholdRecord(user.id),
      effective: getEffectiveGlobalThresholds(user.id),
      defaults: getBuiltInDefaultThresholds(),
    };
  }

  @Put("settings/alert-thresholds")
  updateGlobalAlertThresholds(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const patch = validateThresholdPatch(body ?? {});
    const saved = upsertThresholds(user.id, null, patch);
    const effective = getEffectiveGlobalThresholds(user.id);
    recordAuditEvent({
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
  getHostAlertThresholds(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const exists = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!exists) throw new NotFoundException("Device not found");

    return {
      override: getHostThresholdOverride(user.id, id),
      effective: getEffectiveThresholds(user.id, id),
      global: getEffectiveGlobalThresholds(user.id),
      defaults: getBuiltInDefaultThresholds(),
    };
  }

  @Put("hosts/:id/alert-thresholds")
  updateHostAlertThresholds(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const exists = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!exists) throw new NotFoundException("Device not found");

    const patch = validateThresholdPatch(body ?? {});
    const override = upsertThresholds(user.id, id, patch);
    const effective = getEffectiveThresholds(user.id, id);
    recordAuditEvent({
      userId: user.id,
      action: "alert_thresholds.host_updated",
      resourceType: "host",
      resourceId: id,
      metadata: { override, effective },
    });
    return {
      override,
      effective,
      global: getEffectiveGlobalThresholds(user.id),
      defaults: getBuiltInDefaultThresholds(),
    };
  }

  @Delete("hosts/:id/alert-thresholds")
  resetHostAlertThresholds(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const exists = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!exists) throw new NotFoundException("Device not found");

    clearHostThresholdOverride(user.id, id);
    const effective = getEffectiveThresholds(user.id, id);
    recordAuditEvent({
      userId: user.id,
      action: "alert_thresholds.host_reset",
      resourceType: "host",
      resourceId: id,
      metadata: { effective },
    });
    return {
      override: getHostThresholdOverride(user.id, id),
      effective,
      global: getEffectiveGlobalThresholds(user.id),
      defaults: getBuiltInDefaultThresholds(),
    };
  }

  @Post("hosts/:id/docker/action")
  @HttpCode(200)
  async dockerAction(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const resource = String(body?.resource ?? "").trim();
    const action = String(body?.action ?? "").trim();

    let cmd: string;
    try {
      cmd = dockerActionCommand(resource, action);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid Docker request");
    }

    const res = await this.monitoring.runMonitoringCommand(host, cmd, 20_000).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "Docker action failed");
    });

    recordAuditEvent({
      userId: user.id,
      action: "docker.action",
      resourceType: "host",
      resourceId: id,
      metadata: { resource, action, exit_code: res.exitCode },
    });

    if (res.exitCode !== 0) {
      throw new BadRequestException(res.output || `Docker action exited with ${res.exitCode}`);
    }
    return { ok: true, output: res.output };
  }

  @Get("hosts/:id/docker/:resource/inspect")
  async dockerInspect(
    @Param("id") id: string,
    @Param("resource") resource: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    let cmd: string;
    try {
      cmd = dockerInspectCommand(resource);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid resource");
    }
    const res = await this.monitoring.runMonitoringCommand(host, cmd, 15_000).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "Docker inspect failed");
    });
    return { inspect: res.output };
  }

  @Get("hosts/:id/docker/:resource/logs")
  async dockerLogs(
    @Param("id") id: string,
    @Param("resource") resource: string,
    @Query("tail") tailStr = "100",
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    let cmd: string;
    try {
      cmd = dockerLogsCommand(resource, Number.parseInt(tailStr, 10) || 100);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid resource");
    }
    const res = await this.monitoring.runMonitoringCommand(host, cmd, 15_000).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "Docker logs failed");
    });
    return { logs: res.output };
  }

  @Get("hosts/:id/processes")
  async getHostProcesses(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    try {
      return await this.monitoring.collectExtendedProcesses(host);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Could not load running processes",
      );
    }
  }

  @Post("hosts/:id/processes/signal")
  @HttpCode(200)
  async signalProcess(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const pid = Number(body?.pid);
    const signal = String(body?.signal ?? "SIGTERM").trim().toUpperCase();
    let cmd: string;
    try {
      cmd = processSignalCommand(pid, signal);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid process signal");
    }
    const res = await this.monitoring.runMonitoringCommand(host, cmd, 10_000).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "Process signal failed");
    });
    recordAuditEvent({
      userId: user.id,
      action: "process.signal",
      resourceType: "host",
      resourceId: id,
      metadata: { pid, signal, exit_code: res.exitCode },
    });
    if (res.exitCode !== 0) {
      throw new BadRequestException(res.output || `Process signal exited with ${res.exitCode}`);
    }
    return { ok: true, pid, signal };
  }

  @Get("hosts/:id/systemd")
  async getSystemdUnits(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    try {
      return await this.monitoring.collectSystemdUnits(host);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Could not load systemd services",
      );
    }
  }

  @Get("hosts/:id/systemd/:unit/show")
  async systemdShow(
    @Param("id") id: string,
    @Param("unit") unit: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    let cmd: string;
    try {
      cmd = hostSystemdShowCommand(unit);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid unit");
    }
    const res = await this.monitoring.runMonitoringCommand(host, cmd, 12_000).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "systemd inspect failed");
    });
    return { details: res.output };
  }

  @Get("hosts/:id/systemd/:unit/logs")
  async systemdLogs(
    @Param("id") id: string,
    @Param("unit") unit: string,
    @Query("tail") tailStr = "120",
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    let cmd: string;
    try {
      cmd = hostSystemdLogsCommand(unit, Number.parseInt(tailStr, 10) || 120);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid unit");
    }
    const res = await this.monitoring.runMonitoringCommand(host, cmd, 15_000).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "systemd logs failed");
    });
    return { logs: res.output };
  }

  @Post("hosts/:id/systemd/action")
  @HttpCode(200)
  async systemdAction(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const unit = String(body?.unit ?? "").trim();
    const action = String(body?.action ?? "").trim();
    let cmd: string;
    try {
      cmd = hostSystemdActionCommand(unit, action);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid systemd request");
    }
    const res = await this.monitoring.runMonitoringCommand(host, cmd, 20_000).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "systemd action failed");
    });
    recordAuditEvent({
      userId: user.id,
      action: "systemd.action",
      resourceType: "host",
      resourceId: id,
      metadata: { unit, action, exit_code: res.exitCode },
    });
    if (res.exitCode !== 0) {
      throw new BadRequestException(res.output || `systemd action exited with ${res.exitCode}`);
    }
    return { ok: true, output: res.output };
  }

  @Get("hosts/:id/nginx")
  async getNginxInspection(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    try {
      return await this.monitoring.collectNginxInspection(host);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Could not inspect Nginx",
      );
    }
  }

  @Post("hosts/:id/nginx/action")
  @HttpCode(200)
  async nginxAction(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const action = String(body?.action ?? "").trim();
    let cmd: string;
    try {
      cmd = nginxActionCommand(action);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid Nginx action");
    }
    const res = await this.monitoring.runMonitoringCommand(host, cmd, 15_000).catch((err) => {
      throw new BadRequestException(err instanceof Error ? err.message : "Nginx action failed");
    });
    recordAuditEvent({
      userId: user.id,
      action: "nginx.action",
      resourceType: "host",
      resourceId: id,
      metadata: { action, exit_code: res.exitCode },
    });
    if (res.exitCode !== 0 && action !== "test") {
      throw new BadRequestException(res.output || `Nginx ${action} exited with ${res.exitCode}`);
    }
    return { ok: res.exitCode === 0, exit_code: res.exitCode, output: res.output };
  }

  @Get("hosts/:id/coolify")
  async getCoolifyInspection(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    try {
      return await this.monitoring.collectCoolifyInspection(host);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Could not inspect Coolify",
      );
    }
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
      host = loadOwnedHostConfig(user.id, id);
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
    recordAuditEvent({
      userId: user.id,
      action: `device.power.${action}`,
      resourceType: "host",
      resourceId: id,
      metadata: { action, exit_code: res.exitCode },
    });
    return { ok: true, action, output: res.output };
  }

  @Get("jobs")
  listJobs(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    return db
      .select({
        id: remoteJobs.id,
        host_id: remoteJobs.hostId,
        command: remoteJobs.command,
        status: remoteJobs.status,
        output: remoteJobs.output,
        exit_code: remoteJobs.exitCode,
        error: remoteJobs.error,
        started_at: remoteJobs.startedAt,
        finished_at: remoteJobs.finishedAt,
      })
      .from(remoteJobs)
      .where(and(eq(remoteJobs.userId, user.id), eq(remoteJobs.tokenId, "web-console")))
      .orderBy(desc(remoteJobs.startedAt))
      .limit(50)
      .all();
  }

  @Get("job-templates")
  listJobTemplates(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const rows = db
      .select()
      .from(jobTemplates)
      .where(eq(jobTemplates.userId, user.id))
      .all();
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
      throw new BadRequestException("default_environment must be development, staging, or production");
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
  createJobTemplate(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const validated = this.validateJobTemplateBody(body ?? {});
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const { db } = getDatabase();
    db.insert(jobTemplates)
      .values({
        id,
        userId: user.id,
        name: validated.name,
        description: validated.description,
        command: validated.command,
        tags: validated.tags,
        defaultEnvironment: validated.defaultEnvironment,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    recordAuditEvent({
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
  updateJobTemplate(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(jobTemplates)
      .where(and(eq(jobTemplates.id, id), eq(jobTemplates.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Job template not found");

    const validated = this.validateJobTemplateBody(body ?? {});
    const now = new Date().toISOString();
    db.update(jobTemplates)
      .set({
        name: validated.name,
        description: validated.description,
        command: validated.command,
        tags: validated.tags,
        defaultEnvironment: validated.defaultEnvironment,
        updatedAt: now,
      })
      .where(and(eq(jobTemplates.id, id), eq(jobTemplates.userId, user.id)))
      .run();
    recordAuditEvent({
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
  deleteJobTemplate(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const existing = db
      .select({ id: jobTemplates.id, name: jobTemplates.name })
      .from(jobTemplates)
      .where(and(eq(jobTemplates.id, id), eq(jobTemplates.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Job template not found");

    db.delete(jobTemplates)
      .where(and(eq(jobTemplates.id, id), eq(jobTemplates.userId, user.id)))
      .run();
    recordAuditEvent({
      userId: user.id,
      action: "job_template.deleted",
      resourceType: "job_template",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted" };
  }

  private launchJobForHost(input: {
    user: AuthenticatedUser;
    host: ReturnType<typeof loadOwnedHostConfig>;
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
      const bound = resolveJobSecretBindings(user.id, host.id, environment, secretRefs);
      resolvedEnv = bound.env;
      secretIds = bound.secretIds;
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid secret bindings");
    }

    const jobId = crypto.randomUUID();
    const now = new Date().toISOString();
    const { db } = getDatabase();
    db.insert(remoteJobs)
      .values({
        id: jobId,
        userId: user.id,
        tokenId: "web-console",
        hostId: host.id,
        command,
        status: "running",
        startedAt: now,
      })
      .run();

    const controller = new AbortController();
    activeWebJobs.set(jobId, { controller });

    recordAuditEvent({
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
        const channel = selectDeviceChannel(host);
        let output = "";
        let exitCode = 0;

        if (channel === "agent") {
          const encKey = getEncryptionKey();
          const encryptedEnv: Record<string, string> = {};
          for (const [k, v] of Object.entries(resolvedEnv)) {
            encryptedEnv[k] = encryptSecret(encKey, v);
          }
          try {
            const res = await this.agents.runAgentTask(
              host.id,
              user.id,
              "job_exec",
              { command, encrypted_environment: encryptedEnv },
              timeoutSec * 1000,
            );
            output = res.output;
            exitCode = res.exitCode;
          } catch (err) {
            if (shouldFallbackToSSH(err) && host.connectionType === "hybrid") {
              const sshRes = await getSshManager().runCommand(
                host,
                command,
                timeoutSec * 1000,
                resolvedEnv,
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
            command,
            timeoutSec * 1000,
            resolvedEnv,
          );
          output = sshRes.output;
          exitCode = sshRes.exitCode;
        }

        const currentRow = db.select({ status: remoteJobs.status }).from(remoteJobs).where(eq(remoteJobs.id, jobId)).get();
        const finalStatus = currentRow?.status === "stopping" || controller.signal.aborted ? "stopped" : "finished";
        db.update(remoteJobs)
          .set({
            status: finalStatus,
            output: redactSecretValues(output, resolvedEnv).slice(0, 65536),
            exitCode,
            finishedAt: new Date().toISOString(),
          })
          .where(eq(remoteJobs.id, jobId))
          .run();
      } catch (err) {
        const msg = redactSecretValues(
          err instanceof Error ? err.message : "Job execution failed",
          resolvedEnv,
        );
        db.update(remoteJobs)
          .set({
            status: controller.signal.aborted ? "stopped" : "failed",
            error: msg,
            finishedAt: new Date().toISOString(),
          })
          .where(eq(remoteJobs.id, jobId))
          .run();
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
  startJob(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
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
      host = loadOwnedHostConfig(user.id, hostId);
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
  startBatchJobs(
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

    // Validate ownership of every target host before launching any job.
    const resolvedHosts = hostIds.map((hostId) => {
      try {
        return loadOwnedHostConfig(user.id, hostId);
      } catch {
        throw new NotFoundException(`Device not found: ${hostId}`);
      }
    });

    const batchId = crypto.randomUUID();
    const launched = resolvedHosts.map((host) =>
      this.launchJobForHost({
        user,
        host,
        command,
        timeoutSec,
        environment,
        batchId,
      }),
    );

    recordAuditEvent({
      userId: user.id,
      action: "job.batch_started",
      resourceType: "job_batch",
      resourceId: batchId,
      metadata: { host_count: launched.length, host_ids: hostIds, environment },
    });

    return { batch_id: batchId, count: launched.length, jobs: launched };
  }

  @Get("jobs/:id")
  getJob(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const row = db
      .select()
      .from(remoteJobs)
      .where(and(eq(remoteJobs.id, id), eq(remoteJobs.userId, user.id)))
      .get();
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
  stopJob(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const row = db
      .select()
      .from(remoteJobs)
      .where(and(eq(remoteJobs.id, id), eq(remoteJobs.userId, user.id)))
      .get();
    if (!row) throw new NotFoundException("Job not found");
    if (row.status !== "running") {
      throw new BadRequestException("Job is not running");
    }
    activeWebJobs.get(id)?.controller.abort();
    db.update(remoteJobs)
      .set({ status: "stopping" })
      .where(and(eq(remoteJobs.id, id), eq(remoteJobs.userId, user.id)))
      .run();
    return { id, status: "stopping" };
  }

  private serializeSchedule(row: typeof jobSchedules.$inferSelect) {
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
  listJobSchedules(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const rows = db
      .select()
      .from(jobSchedules)
      .where(eq(jobSchedules.userId, user.id))
      .all();
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows.map((row) => this.serializeSchedule(row));
  }

  @Post("job-schedules")
  createJobSchedule(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const validated = validateScheduleBody(body ?? {});
    const { db } = getDatabase();

    if (validated.templateId) {
      const tpl = db
        .select({ id: jobTemplates.id })
        .from(jobTemplates)
        .where(and(eq(jobTemplates.id, validated.templateId), eq(jobTemplates.userId, user.id)))
        .get();
      if (!tpl) throw new BadRequestException("Selected job template not found");
    }

    for (const hostId of validated.hostIds) {
      const exists = db
        .select({ id: hosts.id })
        .from(hosts)
        .where(and(eq(hosts.id, hostId), eq(hosts.userId, user.id)))
        .get();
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

    db.insert(jobSchedules)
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
      .run();

    const created = db.select().from(jobSchedules).where(eq(jobSchedules.id, id)).get()!;
    recordAuditEvent({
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
  updateJobSchedule(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(jobSchedules)
      .where(and(eq(jobSchedules.id, id), eq(jobSchedules.userId, user.id)))
      .get();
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
      const tpl = db
        .select({ id: jobTemplates.id })
        .from(jobTemplates)
        .where(and(eq(jobTemplates.id, validated.templateId), eq(jobTemplates.userId, user.id)))
        .get();
      if (!tpl) throw new BadRequestException("Selected job template not found");
    }

    for (const hostId of validated.hostIds) {
      const exists = db
        .select({ id: hosts.id })
        .from(hosts)
        .where(and(eq(hosts.id, hostId), eq(hosts.userId, user.id)))
        .get();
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

    db.update(jobSchedules)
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
      .where(and(eq(jobSchedules.id, id), eq(jobSchedules.userId, user.id)))
      .run();

    const updated = db.select().from(jobSchedules).where(eq(jobSchedules.id, id)).get()!;
    recordAuditEvent({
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
  deleteJobSchedule(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const existing = db
      .select({ id: jobSchedules.id, name: jobSchedules.name })
      .from(jobSchedules)
      .where(and(eq(jobSchedules.id, id), eq(jobSchedules.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Job schedule not found");

    db.delete(jobSchedules)
      .where(and(eq(jobSchedules.id, id), eq(jobSchedules.userId, user.id)))
      .run();
    recordAuditEvent({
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
    const { db } = getDatabase();
    const schedule = db
      .select()
      .from(jobSchedules)
      .where(and(eq(jobSchedules.id, id), eq(jobSchedules.userId, user.id)))
      .get();
    if (!schedule) throw new NotFoundException("Job schedule not found");

    return await this.scheduler.executeSchedule(schedule, "manual");
  }

  @Get("job-schedules/:id/runs")
  getJobScheduleRuns(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const schedule = db
      .select({ id: jobSchedules.id })
      .from(jobSchedules)
      .where(and(eq(jobSchedules.id, id), eq(jobSchedules.userId, user.id)))
      .get();
    if (!schedule) throw new NotFoundException("Job schedule not found");

    const tokenId = `schedule:${id}`;
    return db
      .select({
        id: remoteJobs.id,
        host_id: remoteJobs.hostId,
        command: remoteJobs.command,
        status: remoteJobs.status,
        output: remoteJobs.output,
        exit_code: remoteJobs.exitCode,
        error: remoteJobs.error,
        started_at: remoteJobs.startedAt,
        finished_at: remoteJobs.finishedAt,
      })
      .from(remoteJobs)
      .where(and(eq(remoteJobs.userId, user.id), eq(remoteJobs.tokenId, tokenId)))
      .orderBy(desc(remoteJobs.startedAt))
      .limit(50)
      .all();
  }

  @Get("events")
  streamDashboardEvents(
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    res.write(": connected\n\n");

    const pushSnapshot = () => {
      try {
        const payload = this.monitoring.buildDashboardUpdatePayload(user.id);
        res.write(`event: dashboard.update\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {
        // ignore transient write errors
      }
    };

    pushSnapshot();
    const timer = setInterval(pushSnapshot, 10_000);
    res.on("close", () => clearInterval(timer));
  }
}
