import type { Request, Response } from "express";
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import {
  isAllowedOAuthStartOrigin,
  MARKETPLACE_OAUTH_CALLBACK_PATH,
  MARKETPLACE_OAUTH_NONCE_COOKIE,
  parseCookieHeader,
  renderOAuthPopupCallbackHtml,
} from "./marketplace-oauth";
import { MarketplaceService } from "./marketplace.service";

@Controller()
export class MarketplaceController {
  constructor(private readonly marketplaceService: MarketplaceService) {}

  @Get("api/v1/marketplace/apps")
  @UseGuards(SessionAuthGuard)
  listApps(@CurrentUser() user: AuthenticatedUser) {
    return this.marketplaceService.listApps(user.id);
  }

  @Post("api/v1/marketplace/scan-preview")
  @UseGuards(SessionAuthGuard)
  previewScan(@Body() body: Record<string, unknown>) {
    return this.marketplaceService.previewScan(body);
  }

  @Post("api/v1/marketplace/scan-register")
  @UseGuards(SessionAuthGuard)
  scanAndRegister(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.marketplaceService.scanAndRegisterApp(user.id, body);
  }

  @Post("api/v1/marketplace/apps/:id/install")
  @UseGuards(SessionAuthGuard)
  installApp(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.marketplaceService.installApp(user.id, id, body ?? {});
  }

  @Post("api/v1/marketplace/apps/:id/oauth/start")
  @UseGuards(SessionAuthGuard)
  async startOAuthConnect(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    if (!isAllowedOAuthStartOrigin(originHeader)) {
      throw new ForbiddenException("Invalid request origin for OAuth connect");
    }
    const result = await this.marketplaceService.startOAuthConnect(user.id, id, body ?? {});
    const isHttps = req.protocol === "https" || String(req.headers["x-forwarded-proto"] || "").includes("https");
    res.cookie(MARKETPLACE_OAUTH_NONCE_COOKIE, result.nonce, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? "none" : "lax",
      path: MARKETPLACE_OAUTH_CALLBACK_PATH,
      maxAge: 10 * 60 * 1000,
    });
    return {
      url: result.url,
      provider_key: result.provider_key,
      callback_url: result.callback_url,
      scopes: result.scopes,
    };
  }

  @Get(["api/v1/marketplace/oauth/callback", "api/v1/marketplace/oauth/callback/"])
  async oauthCallback(
    @Query("code") code: string | undefined,
    @Query("state") state: string | undefined,
    @Query("error") error: string | undefined,
    @Query("error_description") errorDescription: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieNonce = cookies[MARKETPLACE_OAUTH_NONCE_COOKIE];
    const isHttps = req.protocol === "https" || String(req.headers["x-forwarded-proto"] || "").includes("https");

    res.clearCookie(MARKETPLACE_OAUTH_NONCE_COOKIE, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? "none" : "lax",
      path: MARKETPLACE_OAUTH_CALLBACK_PATH,
    });

    const outcome = await this.marketplaceService.handleOAuthCallback({
      code,
      state,
      error,
      errorDescription,
      cookieNonce,
    });

    res.status(outcome.status);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(
      renderOAuthPopupCallbackHtml(outcome.success, {
        appId: outcome.appId,
        connectionId: outcome.connectionId,
        account: outcome.account,
        error: outcome.error,
      }),
    );
  }

  @Post("api/v1/marketplace/apps/:id/connections/:connectionId/bind")
  @UseGuards(SessionAuthGuard)
  bindConnection(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Param("connectionId") connectionId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const gatewayId = body?.gateway_id ? String(body.gateway_id).trim() : undefined;
    return this.marketplaceService.bindConnection(user.id, id, connectionId, gatewayId);
  }

  @Delete("api/v1/marketplace/apps/:id/connections/:connectionId")
  @UseGuards(SessionAuthGuard)
  disconnectConnection(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
    @Param("connectionId") connectionId: string,
  ) {
    return this.marketplaceService.disconnectConnection(user.id, id, connectionId);
  }

  @Delete("api/v1/marketplace/apps/:id/install")
  @UseGuards(SessionAuthGuard)
  uninstallApp(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.marketplaceService.uninstallApp(user.id, id);
  }

  @Delete("api/v1/marketplace/apps/:id")
  @UseGuards(SessionAuthGuard)
  deleteApp(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id") id: string,
  ) {
    return this.marketplaceService.deleteOwnedApp(user.id, id);
  }
}
