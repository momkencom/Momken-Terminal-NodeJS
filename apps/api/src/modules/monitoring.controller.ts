import crypto from "node:crypto";
import type { Response } from "express";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { getDatabase } from "../db";
import { hosts, remoteJobs, resourceAlertEvents } from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { encryptSecret, getEncryptionKey } from "../common/secretbox";
import { redactSecretValues } from "../common/validation";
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

interface ActiveJobRuntime {
  controller: AbortController;
}

const activeWebJobs = new Map<string, ActiveJobRuntime>();

@Controller("api/v1")
@UseGuards(SessionAuthGuard)
export class MonitoringController {
  private monitoring = new MonitoringService();
  private agents = new AgentsService();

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

    let resolvedEnv: Record<string, string> = {};
    let secretIds: string[] = [];
    try {
      const bound = resolveJobSecretBindings(user.id, hostId, environment, secretRefs);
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
        hostId,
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
      resourceId: hostId,
      metadata: { job_id: jobId, timeout_seconds: timeoutSec, environment, secret_ids: secretIds },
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
              hostId,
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
      host_id: hostId,
      command,
      status: "running",
      exit_code: 0,
      started_at: now,
    };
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
