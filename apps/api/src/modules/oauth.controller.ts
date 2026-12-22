import crypto from "node:crypto";
import type { Request, Response } from "express";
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
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { and, desc, eq, isNull } from "drizzle-orm";
import { firstRow, getAsyncDb } from "../db";
import { resolvePublicOrigin } from "../common/app-config";
import {
  assertSameOriginRequest,
  CurrentUser,
  resolveSessionUser,
  SessionAuthGuard,
  type AuthenticatedUser,
} from "../common/auth.guard";
import { escapeHtml, pkceS256Challenge, randomToken, sha256Hex } from "../common/crypto";
import { normalizeMCPScopes } from "../common/validation";
import { recordAuditEvent } from "../terminal-engine/host-loader";

function publicOrigin(req: Request): string {
  return resolvePublicOrigin(req);
}

function isValidRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.hash) return false;
    if (parsed.protocol === "https:") return Boolean(parsed.hostname);
    if (parsed.protocol === "http:") {
      return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "::1";
    }
    return false;
  } catch {
    return false;
  }
}

@Controller()
export class OAuthController {
  @Get(".well-known/oauth-authorization-server")
  getAuthServerMetadata(@Req() req: Request) {
    const origin = publicOrigin(req);
    return {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      scopes_supported: ["read", "write", "exec"],
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    };
  }

  @Get(".well-known/oauth-protected-resource/mcp")
  getProtectedResourceMetadata(@Req() req: Request) {
    const origin = publicOrigin(req);
    return {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      scopes_supported: ["read", "write", "exec"],
      bearer_methods_supported: ["header"],
    };
  }

  @Get(".well-known/oauth-protected-resource/mcp/g/:slug")
  getCanonicalGatewaySlugProtectedResourceMetadata(
    @Req() req: Request,
    @Param("slug") slug: string,
  ) {
    const origin = publicOrigin(req);
    const cleanSlug = encodeURIComponent(slug || "default");
    return {
      resource: cleanSlug === "default" ? `${origin}/mcp` : `${origin}/mcp/g/${cleanSlug}`,
      authorization_servers: [origin],
      scopes_supported: ["read", "write", "exec"],
      bearer_methods_supported: ["header"],
    };
  }

  @Get(".well-known/oauth-protected-resource/mcp/gateway")
  getGatewayProtectedResourceMetadata(@Req() req: Request) {
    const origin = publicOrigin(req);
    return {
      resource: `${origin}/mcp/gateway`,
      authorization_servers: [origin],
      scopes_supported: ["read", "write", "exec"],
      bearer_methods_supported: ["header"],
    };
  }

  @Get(".well-known/oauth-protected-resource/mcp/gateway/:slug")
  getGatewaySlugProtectedResourceMetadata(
    @Req() req: Request,
    @Param("slug") slug: string,
  ) {
    const origin = publicOrigin(req);
    const cleanSlug = encodeURIComponent(slug || "default");
    return {
      resource: `${origin}/mcp/gateway/${cleanSlug}`,
      authorization_servers: [origin],
      scopes_supported: ["read", "write", "exec"],
      bearer_methods_supported: ["header"],
    };
  }

  @Post("oauth/register")
  async registerClient(@Body() body: Record<string, unknown>) {
    const clientName = String(body?.client_name ?? "").trim();
    const redirectUris = Array.isArray(body?.redirect_uris)
      ? body.redirect_uris.map(String)
      : [];
    if (!clientName || clientName.length > 120) {
      throw new BadRequestException({ error: "invalid_client_metadata", error_description: "client_name must be 1 to 120 characters" });
    }
    if (redirectUris.length === 0 || redirectUris.length > 10 || !redirectUris.every(isValidRedirectUri)) {
      throw new BadRequestException({ error: "invalid_redirect_uri", error_description: "valid HTTPS or loopback redirect_uris required" });
    }

    const clientId = `mcpclient_${crypto.randomBytes(16).toString("base64url")}`;
    const now = new Date().toISOString();
    const scope = String(body?.scope ?? "read write exec").trim() || "read write exec";

    const { db, tables } = getAsyncDb();
    await db.insert(tables.oauthClients).values({
      clientId,
      clientName,
      redirectUris,
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scope,
      tokenEndpointAuthMethod: "none",
      createdAt: now,
    });

    return {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope,
      token_endpoint_auth_method: "none",
      client_id_issued_at: Math.floor(Date.now() / 1000),
    };
  }

  @Get("oauth/authorize")
  async renderAuthorizeForm(
    @Query() query: Record<string, string>,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const user = await resolveSessionUser(req);
    if (!user) {
      const nextUrl = encodeURIComponent(req.originalUrl || "/oauth/authorize");
      res.redirect(302, `/login?next=${nextUrl}`);
      return;
    }

    const clientId = String(query.client_id ?? "").trim();
    const redirectUri = String(query.redirect_uri ?? "").trim();
    const codeChallenge = String(query.code_challenge ?? "").trim();
    const codeChallengeMethod = String(query.code_challenge_method ?? "S256").trim();
    const state = String(query.state ?? "").trim();
    const scopeParam = String(query.scope ?? "read").trim();
    const resource = String(query.resource ?? `${publicOrigin(req)}/mcp`).trim();

    if (codeChallengeMethod !== "S256" || !codeChallenge) {
      throw new BadRequestException("PKCE S256 code_challenge is required");
    }

    const { db, tables } = getAsyncDb();
    const client = firstRow(
      await db
        .select()
        .from(tables.oauthClients)
        .where(eq(tables.oauthClients.clientId, clientId))
        .limit(1),
    );
    if (!client || !client.redirectUris.includes(redirectUri)) {
      throw new BadRequestException("Invalid OAuth client or redirect_uri");
    }

    const userHosts = await db
      .select({ id: tables.hosts.id, name: tables.hosts.name, hostname: tables.hosts.hostname })
      .from(tables.hosts)
      .where(eq(tables.hosts.userId, user.id));

    const requestedScopes = normalizeMCPScopes(scopeParam.split(/\s+/).filter(Boolean));
    const hostOptionsHtml = userHosts
      .map(
        (h) =>
          `<label style="display:block;margin:6px 0;"><input type="checkbox" name="host_ids" value="${escapeHtml(h.id)}" checked /> ${escapeHtml(h.name)} (${escapeHtml(h.hostname)})</label>`,
      )
      .join("");

    const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Authorize ${escapeHtml(client.clientName)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:520px;margin:48px auto;padding:24px;border:1px solid #d4d4d8;border-radius:10px;">
  <h1 style="margin-top:0;">Authorize ${escapeHtml(client.clientName)}</h1>
  <p>Signed in as <strong>${escapeHtml(user.email)}</strong></p>
  <form method="POST" action="/oauth/authorize">
    <input type="hidden" name="client_id" value="${escapeHtml(clientId)}" />
    <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />
    <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}" />
    <input type="hidden" name="code_challenge_method" value="S256" />
    <input type="hidden" name="state" value="${escapeHtml(state)}" />
    <input type="hidden" name="resource" value="${escapeHtml(resource)}" />
    <input type="hidden" name="scope" value="${escapeHtml(requestedScopes.join(" "))}" />
    <p><strong>Requested scopes:</strong> ${escapeHtml(requestedScopes.join(", "))}</p>
    <div style="margin:16px 0;">
      <strong>Authorized devices:</strong>
      ${hostOptionsHtml || "<p>No devices yet.</p>"}
    </div>
    <button type="submit" name="decision" value="approve" style="padding:10px 18px;background:#09090b;color:#fff;border:0;border-radius:6px;cursor:pointer;">Approve connection</button>
    <button type="submit" name="decision" value="deny" style="padding:10px 18px;margin-left:8px;background:#e4e4e7;color:#09090b;border:0;border-radius:6px;cursor:pointer;">Deny</button>
  </form>
</body>
</html>`;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(html);
  }

  @Post("oauth/authorize")
  async handleAuthorizePost(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    assertSameOriginRequest(req);
    const user = await resolveSessionUser(req);
    if (!user) throw new UnauthorizedException("Authentication required");

    const clientId = String(body?.client_id ?? "").trim();
    const redirectUri = String(body?.redirect_uri ?? "").trim();
    const codeChallenge = String(body?.code_challenge ?? "").trim();
    const state = String(body?.state ?? "").trim();
    const resource = String(body?.resource ?? `${publicOrigin(req)}/mcp`).trim();
    const decision = String(body?.decision ?? "approve");

    const { db, tables } = getAsyncDb();
    const client = firstRow(
      await db
        .select()
        .from(tables.oauthClients)
        .where(eq(tables.oauthClients.clientId, clientId))
        .limit(1),
    );
    if (!client || !client.redirectUris.includes(redirectUri)) {
      throw new BadRequestException("Invalid OAuth client or redirect_uri");
    }

    const redirectTarget = new URL(redirectUri);
    if (decision === "deny") {
      redirectTarget.searchParams.set("error", "access_denied");
      if (state) redirectTarget.searchParams.set("state", state);
      res.redirect(302, redirectTarget.toString());
      return;
    }

    const rawHosts = body?.host_ids;
    const requestedHosts = Array.isArray(rawHosts)
      ? rawHosts.map(String)
      : typeof rawHosts === "string" && rawHosts
        ? [rawHosts]
        : [];
    const ownedHosts = new Set(
      (
        await db
          .select({ id: tables.hosts.id })
          .from(tables.hosts)
          .where(eq(tables.hosts.userId, user.id))
      ).map((h) => h.id),
    );
    const allowedHosts = requestedHosts.filter((id) => ownedHosts.has(id));
    const scopes = normalizeMCPScopes(String(body?.scope ?? "read").split(/\s+/).filter(Boolean));

    const code = randomToken("mtcode_", 24);
    const now = new Date();
    const expires = new Date(now.getTime() + 5 * 60 * 1000);
    await db.insert(tables.oauthAuthorizationCodes).values({
      codeHash: sha256Hex(code),
      clientId,
      userId: user.id,
      redirectUri,
      resource,
      scopes,
      allowedHosts,
      codeChallenge,
      codeChallengeMethod: "S256",
      expiresAt: expires.toISOString(),
      createdAt: now.toISOString(),
    });

    const grantExisting = firstRow(
      await db
        .select()
        .from(tables.oauthUserGrants)
        .where(
          and(
            eq(tables.oauthUserGrants.userId, user.id),
            eq(tables.oauthUserGrants.clientId, clientId),
          ),
        )
        .limit(1),
    );
    if (grantExisting) {
      await db
        .update(tables.oauthUserGrants)
        .set({
          scopes,
          allowedHosts,
          revokedAt: null,
          updatedAt: now.toISOString(),
        })
        .where(eq(tables.oauthUserGrants.id, grantExisting.id));
    } else {
      await db.insert(tables.oauthUserGrants).values({
        id: crypto.randomUUID(),
        userId: user.id,
        clientId,
        scopes,
        hostRestrictionsEnabled: true,
        allowedHosts,
        connectedAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
    }

    redirectTarget.searchParams.set("code", code);
    if (state) redirectTarget.searchParams.set("state", state);
    res.redirect(302, redirectTarget.toString());
  }

  @Post("oauth/token")
  @HttpCode(200)
  async exchangeToken(@Body() body: Record<string, unknown>, @Req() req: Request) {
    const grantType = String(body?.grant_type ?? "").trim();
    const clientId = String(body?.client_id ?? "").trim();
    const { db, tables } = getAsyncDb();
    const now = new Date();
    const nowIso = now.toISOString();

    if (grantType === "authorization_code") {
      const code = String(body?.code ?? "").trim();
      const redirectUri = String(body?.redirect_uri ?? "").trim();
      const codeVerifier = String(body?.code_verifier ?? "").trim();
      if (!code || !redirectUri || !codeVerifier) {
        throw new BadRequestException({ error: "invalid_request" });
      }
      const codeHash = sha256Hex(code);
      const authCode = firstRow(
        await db
          .select()
          .from(tables.oauthAuthorizationCodes)
          .where(eq(tables.oauthAuthorizationCodes.codeHash, codeHash))
          .limit(1),
      );
      if (
        !authCode ||
        authCode.consumedAt ||
        authCode.expiresAt <= nowIso ||
        authCode.clientId !== clientId ||
        authCode.redirectUri !== redirectUri
      ) {
        throw new BadRequestException({ error: "invalid_grant" });
      }
      if (pkceS256Challenge(codeVerifier) !== authCode.codeChallenge) {
        throw new BadRequestException({ error: "invalid_grant", error_description: "PKCE verification failed" });
      }

      const client = firstRow(
        await db
          .select()
          .from(tables.oauthClients)
          .where(eq(tables.oauthClients.clientId, clientId))
          .limit(1),
      );
      const rawAccess = randomToken("mcp_", 32);
      const rawRefresh = randomToken("mcprt_", 32);
      const mcpTokenId = crypto.randomUUID();
      const familyId = crypto.randomUUID();
      const accessExpires = new Date(now.getTime() + 3600 * 1000).toISOString();
      const refreshExpires = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();

      await db.transaction(async (tx) => {
        await tx
          .update(tables.oauthAuthorizationCodes)
          .set({ consumedAt: nowIso })
          .where(eq(tables.oauthAuthorizationCodes.codeHash, codeHash));

        await tx.insert(tables.mcpTokens).values({
          id: mcpTokenId,
          userId: authCode.userId,
          name: `${client?.clientName || "OAuth MCP"} (${nowIso.slice(0, 10)})`,
          tokenHash: sha256Hex(rawAccess),
          scopes: authCode.scopes,
          hostRestrictionsEnabled: true,
          oauthClientId: clientId,
          createdAt: nowIso,
          expiresAt: accessExpires,
        });

        for (const hostId of authCode.allowedHosts) {
          await tx
            .insert(tables.mcpTokenHosts)
            .values({ tokenId: mcpTokenId, hostId })
            .onConflictDoNothing();
        }

        await tx.insert(tables.oauthRefreshTokens).values({
          tokenHash: sha256Hex(rawRefresh),
          tokenFamilyId: familyId,
          mcpTokenId,
          clientId,
          userId: authCode.userId,
          resource: authCode.resource || `${publicOrigin(req)}/mcp`,
          scopes: authCode.scopes,
          allowedHosts: authCode.allowedHosts,
          expiresAt: refreshExpires,
          createdAt: nowIso,
        });
      });

      return {
        access_token: rawAccess,
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: rawRefresh,
        scope: authCode.scopes.join(" "),
      };
    }

    if (grantType === "refresh_token") {
      const refresh = String(body?.refresh_token ?? "").trim();
      if (!refresh) throw new BadRequestException({ error: "invalid_request" });
      const hash = sha256Hex(refresh);
      const existing = firstRow(
        await db
          .select()
          .from(tables.oauthRefreshTokens)
          .where(eq(tables.oauthRefreshTokens.tokenHash, hash))
          .limit(1),
      );
      if (!existing || existing.clientId !== clientId) {
        throw new BadRequestException({ error: "invalid_grant" });
      }
      // Refresh token reuse detection: revoke entire family if already replaced or revoked!
      if (existing.revokedAt || existing.replacedByHash) {
        await db
          .update(tables.oauthRefreshTokens)
          .set({ revokedAt: nowIso })
          .where(eq(tables.oauthRefreshTokens.tokenFamilyId, existing.tokenFamilyId));
        await db
          .update(tables.mcpTokens)
          .set({ revokedAt: nowIso })
          .where(eq(tables.mcpTokens.id, existing.mcpTokenId));
        throw new BadRequestException({ error: "invalid_grant", error_description: "Refresh token reuse detected; session revoked" });
      }
      if (existing.expiresAt <= nowIso) {
        throw new BadRequestException({ error: "invalid_grant" });
      }

      const rawAccess = randomToken("mcp_", 32);
      const rawNextRefresh = randomToken("mcprt_", 32);
      const nextRefreshHash = sha256Hex(rawNextRefresh);
      const nextMcpTokenId = crypto.randomUUID();
      const accessExpires = new Date(now.getTime() + 3600 * 1000).toISOString();
      const refreshExpires = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();

      await db.transaction(async (tx) => {
        await tx
          .update(tables.mcpTokens)
          .set({ revokedAt: nowIso })
          .where(eq(tables.mcpTokens.id, existing.mcpTokenId));

        await tx.insert(tables.mcpTokens).values({
          id: nextMcpTokenId,
          userId: existing.userId,
          name: `OAuth Refreshed (${nowIso.slice(0, 10)})`,
          tokenHash: sha256Hex(rawAccess),
          scopes: existing.scopes,
          hostRestrictionsEnabled: true,
          oauthClientId: existing.clientId,
          createdAt: nowIso,
          expiresAt: accessExpires,
        });

        for (const hostId of existing.allowedHosts) {
          await tx
            .insert(tables.mcpTokenHosts)
            .values({ tokenId: nextMcpTokenId, hostId })
            .onConflictDoNothing();
        }

        await tx
          .update(tables.oauthRefreshTokens)
          .set({ replacedByHash: nextRefreshHash, revokedAt: nowIso })
          .where(eq(tables.oauthRefreshTokens.tokenHash, hash));

        await tx.insert(tables.oauthRefreshTokens).values({
          tokenHash: nextRefreshHash,
          tokenFamilyId: existing.tokenFamilyId,
          mcpTokenId: nextMcpTokenId,
          clientId: existing.clientId,
          userId: existing.userId,
          resource: existing.resource,
          scopes: existing.scopes,
          allowedHosts: existing.allowedHosts,
          expiresAt: refreshExpires,
          createdAt: nowIso,
        });
      });

      return {
        access_token: rawAccess,
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: rawNextRefresh,
        scope: existing.scopes.join(" "),
      };
    }

    throw new BadRequestException({ error: "unsupported_grant_type" });
  }

  @Get("api/v1/oauth/connections")
  @UseGuards(SessionAuthGuard)
  async listConnections(@CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select({
        client_id: tables.oauthUserGrants.clientId,
        client_name: tables.oauthClients.clientName,
        connected_at: tables.oauthUserGrants.connectedAt,
        allowed_hosts: tables.oauthUserGrants.allowedHosts,
        scopes: tables.oauthUserGrants.scopes,
      })
      .from(tables.oauthUserGrants)
      .innerJoin(
        tables.oauthClients,
        eq(tables.oauthClients.clientId, tables.oauthUserGrants.clientId),
      )
      .where(and(eq(tables.oauthUserGrants.userId, user.id), isNull(tables.oauthUserGrants.revokedAt)))
      .orderBy(desc(tables.oauthUserGrants.connectedAt));

    return rows.map((r) => ({
      client_id: r.client_id,
      client_name: r.client_name,
      connected_at: r.connected_at,
      authorized_device_count: Array.isArray(r.allowed_hosts) ? r.allowed_hosts.length : 0,
      scopes: r.scopes,
    }));
  }

  @Delete("api/v1/oauth/connections/:clientID")
  @UseGuards(SessionAuthGuard)
  @HttpCode(200)
  async revokeConnection(
    @Param("clientID") clientId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const now = new Date().toISOString();
    const grant = firstRow(
      await db
        .select()
        .from(tables.oauthUserGrants)
        .where(
          and(
            eq(tables.oauthUserGrants.userId, user.id),
            eq(tables.oauthUserGrants.clientId, clientId),
            isNull(tables.oauthUserGrants.revokedAt),
          ),
        )
        .limit(1),
    );
    if (!grant) throw new NotFoundException("OAuth connection not found");

    await db.transaction(async (tx) => {
      await tx
        .update(tables.oauthUserGrants)
        .set({ revokedAt: now, updatedAt: now })
        .where(eq(tables.oauthUserGrants.id, grant.id));
      await tx
        .update(tables.oauthRefreshTokens)
        .set({ revokedAt: now })
        .where(
          and(
            eq(tables.oauthRefreshTokens.userId, user.id),
            eq(tables.oauthRefreshTokens.clientId, clientId),
          ),
        );
      await tx
        .update(tables.mcpTokens)
        .set({ revokedAt: now })
        .where(
          and(
            eq(tables.mcpTokens.userId, user.id),
            eq(tables.mcpTokens.oauthClientId, clientId),
            isNull(tables.mcpTokens.revokedAt),
          ),
        );
    });

    await recordAuditEvent({
      userId: user.id,
      action: "oauth.connection.revoked",
      resourceType: "oauth_client",
      resourceId: clientId,
    });
    return { status: "revoked" };
  }
}
