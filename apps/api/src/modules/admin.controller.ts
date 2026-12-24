import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  AdminGuard,
  CurrentUser,
  SessionAuthGuard,
  type AuthenticatedUser,
} from "../common/auth.guard";
import { AdminService } from "./admin.service";
import { LiveEventsService } from "./live-events.service";

const STATUS_STREAM_INTERVAL_MS = 5_000;
const STATUS_HEARTBEAT_INTERVAL_MS = 20_000;

@Controller("api/v1/admin")
@UseGuards(SessionAuthGuard, AdminGuard)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly liveEvents: LiveEventsService,
  ) {}

  @Get("overview")
  overview() {
    return this.adminService.getOverview();
  }

  @Get("system-status")
  systemStatus() {
    return this.adminService.getSystemStatus();
  }

  @Get("system-status/stream")
  systemStatusStream(@Req() req: Request, @Res() res: Response): void {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.status(200);
    res.flushHeaders?.();

    let closed = false;
    let inFlightStatus = false;
    let inFlightOperational = false;
    let inFlightAudit = false;
    let lastAuditId: number | null = null;
    let operationalDebounce: ReturnType<typeof setTimeout> | null = null;
    let tick = 0;

    const safeWrite = (chunk: string) => {
      if (closed || res.writableEnded) return;
      try {
        res.write(chunk);
      } catch {
        cleanup();
      }
    };

    const pushStatus = async () => {
      if (closed || inFlightStatus || res.writableEnded) return;
      inFlightStatus = true;
      try {
        const status = await this.adminService.getSystemStatus();
        safeWrite(`event: status\ndata: ${JSON.stringify(status)}\n\n`);
      } catch {
        // Skip failed tick; next interval retries
      } finally {
        inFlightStatus = false;
      }
    };

    const pushOperational = async () => {
      if (closed || inFlightOperational || res.writableEnded) return;
      inFlightOperational = true;
      try {
        const overview = await this.adminService.getOverview();
        safeWrite(`event: operational\ndata: ${JSON.stringify(overview)}\n\n`);
      } catch {
        // Skip failed tick; next interval retries
      } finally {
        inFlightOperational = false;
      }
    };

    const pushAuditDelta = async () => {
      if (closed || inFlightAudit || res.writableEnded) return;
      inFlightAudit = true;
      try {
        const rows = await this.adminService.listAuditEvents(lastAuditId ?? undefined);
        if (rows.length > 0) {
          const maxId = Math.max(...rows.map((r) => r.id));
          if (lastAuditId === null) {
            lastAuditId = maxId;
          } else if (maxId > lastAuditId) {
            lastAuditId = maxId;
            safeWrite(`event: audit\ndata: ${JSON.stringify(rows)}\n\n`);
          }
        } else if (lastAuditId === null) {
          lastAuditId = 0;
        }
      } catch {
        // Skip failed tick
      } finally {
        inFlightAudit = false;
      }
    };

    const scheduleOperationalPush = () => {
      if (closed || operationalDebounce) return;
      operationalDebounce = setTimeout(() => {
        operationalDebounce = null;
        void pushOperational();
        void pushAuditDelta();
      }, 250);
      operationalDebounce.unref?.();
    };

    const unsubscribeOperational = this.liveEvents.subscribeAdminOperational(
      scheduleOperationalPush,
    );

    const pollTimer = setInterval(() => {
      tick += 1;
      void pushStatus();
      if (tick % 2 === 0) {
        void pushOperational();
        void pushAuditDelta();
      }
    }, STATUS_STREAM_INTERVAL_MS);
    pollTimer.unref?.();

    const heartbeatTimer = setInterval(() => {
      safeWrite(": ping\n\n");
    }, STATUS_HEARTBEAT_INTERVAL_MS);
    heartbeatTimer.unref?.();

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(pollTimer);
      clearInterval(heartbeatTimer);
      if (operationalDebounce) {
        clearTimeout(operationalDebounce);
        operationalDebounce = null;
      }
      unsubscribeOperational();
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    };

    req.on("close", cleanup);
    res.on("close", cleanup);

    void pushStatus();
    void pushOperational();
    void pushAuditDelta();
  }

  @Get("users")
  listUsers() {
    return this.adminService.listUsers();
  }

  @Post("users")
  createUser(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.createUser(user.id, body ?? {});
  }

  @Put("users/:id")
  updateUser(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.updateUser(user.id, id, body ?? {});
  }

  @Get("plans")
  listPlans() {
    return this.adminService.listPlans();
  }

  @Post("plans")
  createPlan(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.createPlan(user.id, body ?? {});
  }

  @Put("plans/:id")
  updatePlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.updatePlan(user.id, id, body ?? {});
  }

  @Delete("plans/:id")
  deletePlan(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.adminService.deletePlan(user.id, id);
  }

  @Get("marketplace")
  listMarketplace() {
    return this.adminService.listMarketplaceApps();
  }

  @Post("marketplace")
  createMarketplaceApp(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.createMarketplaceApp(user.id, body ?? {});
  }

  @Put("marketplace/:id")
  updateMarketplaceApp(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.updateMarketplaceApp(user.id, id, body ?? {});
  }

  @Delete("marketplace/:id")
  deleteMarketplaceApp(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.adminService.deleteMarketplaceApp(user.id, id);
  }

  @Post("users/:id/revoke-sessions")
  revokeUserSessions(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.adminService.revokeUserSessions(user.id, id);
  }

  @Get("sessions")
  listSessions(@CurrentUser() user: AuthenticatedUser) {
    return this.adminService.listSessions(user.sessionHash);
  }

  @Delete("sessions/:prefix")
  revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param("prefix") prefix: string,
  ) {
    return this.adminService.revokeSessionByPrefix(user.id, user.sessionHash, prefix);
  }

  @Get("hosts")
  listHosts() {
    return this.adminService.listHosts();
  }

  @Get("operations")
  getOperations() {
    return this.adminService.getOperationsOverview();
  }

  @Get("gateways")
  listGateways() {
    return this.adminService.listGateways();
  }

  @Get("gateways/upstreams")
  listGatewayUpstreams(@Query("circuit_state") circuitState?: string) {
    return this.adminService.listGatewayUpstreams(circuitState);
  }

  @Post("gateways/upstreams/:id/reset-circuit")
  resetUpstreamCircuit(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.adminService.resetUpstreamCircuit(user.id, id);
  }

  @Put("gateways/:id")
  updateGateway(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.updateGateway(user.id, id, body ?? {});
  }

  @Get("audit")
  listAudit() {
    return this.adminService.listAuditEvents();
  }

  @Get("oauth-providers")
  listOAuthProviders() {
    return this.adminService.listOAuthProviders();
  }

  @Put("oauth-providers/:appId")
  upsertOAuthProvider(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.upsertOAuthProvider(user.id, appId, body ?? {});
  }

  @Post("oauth-providers/:appId/reset-secret")
  resetOAuthProviderSecret(
    @CurrentUser() user: AuthenticatedUser,
    @Param("appId") appId: string,
  ) {
    return this.adminService.resetOAuthProviderSecret(user.id, appId);
  }

  @Get("oauth-connections")
  listOAuthConnections() {
    return this.adminService.listOAuthConnections();
  }

  @Delete("oauth-connections/:id")
  forceDisconnectOAuthConnection(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.adminService.forceDisconnectOAuthConnection(user.id, id);
  }
}
