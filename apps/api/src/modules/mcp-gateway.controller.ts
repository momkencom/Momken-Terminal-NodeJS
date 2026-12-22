import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Options,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { readAppConfig, resolvePublicOrigin } from "../common/app-config";
import {
  CurrentUser,
  SessionAuthGuard,
  type AuthenticatedUser,
} from "../common/auth.guard";
import { McpGatewayService } from "./mcp-gateway.service";

@Controller()
export class McpGatewayController {
  constructor(private readonly gatewayService: McpGatewayService) {}

  @Get("api/v1/mcp/gateway/overview")
  @UseGuards(SessionAuthGuard)
  overview(
    @CurrentUser() user: AuthenticatedUser,
    @Query("gateway_id") gatewayId?: string,
  ) {
    return this.gatewayService.getOverview(user.id, gatewayId);
  }

  @Post("api/v1/mcp/gateway/gateways")
  @UseGuards(SessionAuthGuard)
  createGateway(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.gatewayService.createGateway(user.id, body);
  }

  @Put("api/v1/mcp/gateway/gateways/:id")
  @UseGuards(SessionAuthGuard)
  updateGateway(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.gatewayService.updateGateway(user.id, id, body);
  }

  @Delete("api/v1/mcp/gateway/gateways/:id")
  @UseGuards(SessionAuthGuard)
  deleteGateway(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.gatewayService.deleteGateway(user.id, id);
  }

  @Post("api/v1/mcp/gateway/upstreams")
  @UseGuards(SessionAuthGuard)
  createUpstream(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.gatewayService.createUpstream(user.id, body);
  }

  @Put("api/v1/mcp/gateway/upstreams/:id")
  @UseGuards(SessionAuthGuard)
  updateUpstream(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.gatewayService.updateUpstream(user.id, id, body);
  }

  @Delete("api/v1/mcp/gateway/upstreams/:id")
  @UseGuards(SessionAuthGuard)
  deleteUpstream(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.gatewayService.deleteUpstream(user.id, id);
  }

  @Post("api/v1/mcp/gateway/upstreams/:id/sync")
  @UseGuards(SessionAuthGuard)
  syncUpstream(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.gatewayService.syncUpstreamTools(user.id, id);
  }

  @Post("api/v1/mcp/gateway/upstreams/:id/reset-circuit")
  @HttpCode(200)
  @UseGuards(SessionAuthGuard)
  resetCircuit(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.gatewayService.resetUpstreamCircuit(user.id, id);
  }

  @Put("api/v1/mcp/gateway/gateways/:gatewayId/bindings/:upstreamId")
  @UseGuards(SessionAuthGuard)
  updateBinding(
    @CurrentUser() user: AuthenticatedUser,
    @Param("gatewayId") gatewayId: string,
    @Param("upstreamId") upstreamId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.gatewayService.setUpstreamBinding(user.id, gatewayId, upstreamId, body);
  }

  @Post("api/v1/mcp/gateway/gateways/:gatewayId/policies")
  @UseGuards(SessionAuthGuard)
  createPolicy(
    @CurrentUser() user: AuthenticatedUser,
    @Param("gatewayId") gatewayId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.gatewayService.createPolicy(user.id, gatewayId, body);
  }

  @Put("api/v1/mcp/gateway/policies/:policyId")
  @UseGuards(SessionAuthGuard)
  updatePolicy(
    @CurrentUser() user: AuthenticatedUser,
    @Param("policyId") policyId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.gatewayService.updatePolicy(user.id, policyId, body);
  }

  @Delete("api/v1/mcp/gateway/policies/:policyId")
  @UseGuards(SessionAuthGuard)
  deletePolicy(
    @CurrentUser() user: AuthenticatedUser,
    @Param("policyId") policyId: string,
  ) {
    return this.gatewayService.deletePolicy(user.id, policyId);
  }

  @Post("api/v1/mcp/gateway/gateways/:gatewayId/keys")
  @UseGuards(SessionAuthGuard)
  createKey(
    @CurrentUser() user: AuthenticatedUser,
    @Param("gatewayId") gatewayId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.gatewayService.createGatewayKey(user.id, gatewayId, body);
  }

  @Delete("api/v1/mcp/gateway/keys/:keyId")
  @UseGuards(SessionAuthGuard)
  revokeKey(
    @CurrentUser() user: AuthenticatedUser,
    @Param("keyId") keyId: string,
  ) {
    return this.gatewayService.revokeGatewayKey(user.id, keyId);
  }

  @Post("api/v1/mcp/gateway/approvals/:id/decide")
  @HttpCode(200)
  @UseGuards(SessionAuthGuard)
  decideApproval(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const decision = String(body.decision ?? "").trim().toLowerCase();
    if (decision !== "approved" && decision !== "rejected") {
      throw new BadRequestException("decision must be approved or rejected");
    }
    return this.gatewayService.decideApproval(
      user.id,
      id,
      decision,
      String(body.note ?? ""),
    );
  }

  @Get("api/v1/mcp/gateway/audit")
  @UseGuards(SessionAuthGuard)
  listAudit(
    @CurrentUser() user: AuthenticatedUser,
    @Query("gateway_id") gatewayId = "all",
    @Query("status") status = "all",
    @Query("verdict") verdict = "all",
    @Query("upstream_id") upstreamId = "all",
    @Query("q") q = "",
    @Query("limit") limitStr = "150",
  ) {
    return this.gatewayService.listAuditLogs(user.id, {
      gatewayId,
      status,
      verdict,
      upstreamId,
      q,
      limit: Number.parseInt(limitStr, 10) || 150,
    });
  }

  @Post("api/v1/mcp/gateway/gateways/:gatewayId/simulate")
  @HttpCode(200)
  @UseGuards(SessionAuthGuard)
  async simulate(
    @CurrentUser() user: AuthenticatedUser,
    @Param("gatewayId") gatewayId: string,
    @Req() req: Request,
    @Body() body: Record<string, unknown>,
  ) {
    const origin = resolvePublicOrigin(req);
    const outcome = await this.gatewayService.simulateGatewayRpc(user.id, gatewayId, body, origin);
    return {
      http_status: outcome.httpStatus,
      payload: outcome.payload,
    };
  }

  @Post("api/v1/mcp/gateway/gateways/:gatewayId/test-tool")
  @HttpCode(200)
  @UseGuards(SessionAuthGuard)
  async testTool(
    @CurrentUser() user: AuthenticatedUser,
    @Param("gatewayId") gatewayId: string,
    @Req() req: Request,
    @Body() body: Record<string, unknown>,
  ) {
    const origin = resolvePublicOrigin(req);
    return this.gatewayService.testToolCall(user.id, gatewayId, body ?? {}, origin);
  }

  @Options("mcp/s/:upstreamSlug")
  @Options("mcp/g/:slug")
  @Options("mcp/g/:slug/s/:upstreamSlug")
  @Options("mcp/gateway")
  @Options("mcp/gateway/:slug")
  @Options("mcp/gateway/:slug/s/:upstreamSlug")
  gatewayOptions(@Res() res: Response) {
    res.setHeader("Allow", "GET, POST, DELETE, OPTIONS");
    res.status(204).end();
  }

  @Delete("mcp/s/:upstreamSlug")
  @Delete("mcp/g/:slug")
  @Delete("mcp/g/:slug/s/:upstreamSlug")
  @Delete("mcp/gateway")
  @Delete("mcp/gateway/:slug")
  @Delete("mcp/gateway/:slug/s/:upstreamSlug")
  gatewayDelete(@Res() res: Response) {
    res.status(204).end();
  }

  @Get("mcp/s/:upstreamSlug")
  async gatewayGetDefaultVirtualUpstream(
    @Req() req: Request,
    @Res() res: Response,
    @Param("upstreamSlug") upstreamSlug: string,
  ) {
    await this.handlePublicGet(req, res, "default", upstreamSlug);
  }

  @Get("mcp/g/:slug")
  async gatewayGetCanonicalSlug(
    @Req() req: Request,
    @Res() res: Response,
    @Param("slug") slug: string,
  ) {
    await this.handlePublicGet(req, res, slug);
  }

  @Get("mcp/g/:slug/s/:upstreamSlug")
  async gatewayGetCanonicalVirtualUpstream(
    @Req() req: Request,
    @Res() res: Response,
    @Param("slug") slug: string,
    @Param("upstreamSlug") upstreamSlug: string,
  ) {
    await this.handlePublicGet(req, res, slug, upstreamSlug);
  }

  @Get("mcp/gateway")
  async gatewayGetDefault(@Req() req: Request, @Res() res: Response) {
    await this.handlePublicGet(req, res, "default");
  }

  @Get("mcp/gateway/:slug")
  async gatewayGetSlug(
    @Req() req: Request,
    @Res() res: Response,
    @Param("slug") slug: string,
  ) {
    await this.handlePublicGet(req, res, slug);
  }

  @Get("mcp/gateway/:slug/s/:upstreamSlug")
  async gatewayGetVirtualUpstream(
    @Req() req: Request,
    @Res() res: Response,
    @Param("slug") slug: string,
    @Param("upstreamSlug") upstreamSlug: string,
  ) {
    await this.handlePublicGet(req, res, slug, upstreamSlug);
  }

  @Post("mcp/s/:upstreamSlug")
  async gatewayPostDefaultVirtualUpstream(
    @Req() req: Request,
    @Param("upstreamSlug") upstreamSlug: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    await this.handlePublicPost(req, res, "default", body, upstreamSlug);
  }

  @Post("mcp/g/:slug")
  async gatewayPostCanonicalSlug(
    @Req() req: Request,
    @Param("slug") slug: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    await this.handlePublicPost(req, res, slug, body);
  }

  @Post("mcp/g/:slug/s/:upstreamSlug")
  async gatewayPostCanonicalVirtualUpstream(
    @Req() req: Request,
    @Param("slug") slug: string,
    @Param("upstreamSlug") upstreamSlug: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    await this.handlePublicPost(req, res, slug, body, upstreamSlug);
  }

  @Post("mcp/gateway")
  async gatewayPostDefault(
    @Req() req: Request,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    await this.handlePublicPost(req, res, "default", body);
  }

  @Post("mcp/gateway/:slug")
  async gatewayPostSlug(
    @Req() req: Request,
    @Param("slug") slug: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    await this.handlePublicPost(req, res, slug, body);
  }

  @Post("mcp/gateway/:slug/s/:upstreamSlug")
  async gatewayPostVirtualUpstream(
    @Req() req: Request,
    @Param("slug") slug: string,
    @Param("upstreamSlug") upstreamSlug: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    await this.handlePublicPost(req, res, slug, body, upstreamSlug);
  }

  private async handlePublicGet(req: Request, res: Response, slug: string, scopedUpstreamSlug?: string) {
    const auth = await this.gatewayService.authenticateGatewayBearer(
      String(req.headers.authorization ?? ""),
      slug,
    );
    if (!auth) {
      res.setHeader("WWW-Authenticate", 'Bearer realm="momken-mcp-gateway", scope="read"');
      res.status(401).json({ error: "Valid Gateway API key (mgw_...) or OAuth2 MCP token required" });
      return;
    }
    const targetPath = scopedUpstreamSlug
      ? auth.gateway.slug === "default"
        ? `/mcp/s/${scopedUpstreamSlug}`
        : `/mcp/g/${auth.gateway.slug}/s/${scopedUpstreamSlug}`
      : auth.gateway.slug === "default"
        ? "/mcp"
        : `/mcp/g/${auth.gateway.slug}`;
    res.status(405).json({
      error: `Use POST ${targetPath} for JSON-RPC Streamable HTTP requests`,
    });
  }

  private async handlePublicPost(
    req: Request,
    res: Response,
    slug: string,
    rpcBody: Record<string, unknown>,
    scopedUpstreamSlug?: string,
  ) {
    const secFetchSite = req.headers["sec-fetch-site"];
    if (secFetchSite === "cross-site") {
      res.status(403).json({ error: "Cross-origin MCP Gateway request rejected" });
      return;
    }

    const auth = await this.gatewayService.authenticateGatewayBearer(
      String(req.headers.authorization ?? ""),
      slug,
    );
    if (!auth) {
      const appCfg = readAppConfig();
      res.setHeader("WWW-Authenticate", `Bearer realm="${appCfg.slug}-mcp-gateway", scope="read"`);
      res.status(401).json({ error: "Valid Gateway API key (mgw_...) or OAuth2 MCP token required" });
      return;
    }

    const origin = resolvePublicOrigin(req);
    try {
      const outcome = await this.gatewayService.executeGatewayRpc({
        gateway: auth.gateway,
        caller: auth.caller,
        rpcBody: rpcBody ?? {},
        origin,
        scopedUpstreamSlug,
      });
      if (outcome.sessionId) {
        res.setHeader("MCP-Session-Id", outcome.sessionId);
      }
      if (outcome.httpStatus === 204 || outcome.payload === null) {
        res.status(204).end();
        return;
      }
      res.status(outcome.httpStatus).json(outcome.payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "MCP Gateway routing error";
      const status = typeof (err as { getStatus?: () => number }).getStatus === "function"
        ? (err as { getStatus: () => number }).getStatus()
        : 500;
      res.status(status).json({
        jsonrpc: "2.0",
        id: (rpcBody?.id as string | number | null | undefined) ?? null,
        error: { code: -32000, message: msg },
      });
    }
  }
}
