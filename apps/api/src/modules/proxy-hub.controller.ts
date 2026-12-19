import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { loadOwnedHostConfig, recordAuditEvent } from "../terminal-engine/host-loader";
import {
  generateNginxReverseProxyConfig,
  ProxyHubService,
} from "./proxy-hub.service";

@Controller("api/v1/hosts/:id/proxy-hub")
@UseGuards(SessionAuthGuard)
export class ProxyHubController {
  constructor(private readonly proxyHub: ProxyHubService) {}

  @Get("discovery")
  async getDiscovery(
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
      const result = await this.proxyHub.discover(host);
      recordAuditEvent({
        userId: user.id,
        action: "proxy_hub.discovered",
        resourceType: "host",
        resourceId: id,
        metadata: {
          total_listening: result.total_listening,
          proxied_count: result.proxied_count,
        },
      });
      return result;
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Service discovery failed",
      );
    }
  }

  @Post("generate")
  @HttpCode(200)
  generateSnippet(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    try {
      loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }

    const domain = String(body?.domain ?? "");
    const port = Number(body?.port);
    const upstreamHost = String(body?.upstream_host ?? "127.0.0.1");
    const websocket = body?.websocket !== false;
    const maxBodySize = String(body?.max_body_size ?? "50M");

    const snippet = generateNginxReverseProxyConfig({
      domain,
      port,
      upstreamHost,
      websocket,
      maxBodySize,
    });

    recordAuditEvent({
      userId: user.id,
      action: "proxy_hub.generated",
      resourceType: "host",
      resourceId: id,
      metadata: { domain, port, upstreamHost },
    });

    return snippet;
  }

  @Post("deploy")
  @HttpCode(200)
  async deploySnippet(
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

    const domain = String(body?.domain ?? "");
    const port = Number(body?.port);
    const upstreamHost = String(body?.upstream_host ?? "127.0.0.1");
    const websocket = body?.websocket !== false;
    const maxBodySize = String(body?.max_body_size ?? "50M");

    const result = await this.proxyHub.deploy(host, {
      domain,
      port,
      upstreamHost,
      websocket,
      maxBodySize,
    });

    recordAuditEvent({
      userId: user.id,
      action:
        result.status === "deployed"
          ? "proxy_hub.deployed"
          : result.status === "rolled_back"
            ? "proxy_hub.deploy_rolled_back"
            : "proxy_hub.deploy_failed",
      resourceType: "host",
      resourceId: id,
      metadata: {
        domain: domain.trim().toLowerCase(),
        port,
        upstreamHost: upstreamHost.trim(),
        file_path: result.file_path,
        status: result.status,
        rolled_back: result.rolled_back,
      },
    });

    return result;
  }
}
