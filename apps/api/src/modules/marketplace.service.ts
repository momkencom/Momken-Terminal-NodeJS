import crypto from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, desc, eq, or } from "drizzle-orm";
import { getDatabase } from "../db";
import {
  appConnections,
  appMarketplaceInstalls,
  appMarketplaceItems,
  marketplaceOauthProviders,
  mcpGateways,
  mcpGatewayUpstreams,
  type GatewayDiscoveredToolRecord,
} from "../db/schema";
import { decryptSecret, encryptSecret, getEncryptionKey } from "../common/secretbox";
import { recordAuditEvent } from "../terminal-engine/host-loader";
import {
  assertSafeUpstreamTarget,
  extractJsonRpcPayloadFromHttpResponse,
  validateUpstreamEndpointUrl,
  type GatewayScope,
} from "./mcp-gateway.policy";
import { McpGatewayService } from "./mcp-gateway.service";
import {
  buildMarketplaceSlug,
  buildUpstreamAuthHeaders,
  extractCredentialsPayload,
  hasConfiguredCredentials,
  normalizeMarketplaceAppType,
  normalizeMarketplaceAuthType,
  parseOpenApiSpecToTools,
} from "./marketplace-scanner";
import {
  buildProviderAuthorizeUrl,
  consumeOutboundOAuthState,
  createOutboundOAuthState,
  getMarketplaceOAuthRedirectUri,
  isTokenExpiringSoon,
  normalizeScopes,
  resolveOAuthProviderCredentials,
  validateOAuthEndpointUrl,
} from "./marketplace-oauth";

@Injectable()
export class MarketplaceService {
  private gatewayService = new McpGatewayService();

  constructor() {
    McpGatewayService.oauthTokenResolver = (upstreamId) =>
      this.resolveDynamicHeadersForUpstream(upstreamId);
  }

  listApps(userId: string) {
    const { db } = getDatabase();
    const items = db
      .select()
      .from(appMarketplaceItems)
      .where(or(eq(appMarketplaceItems.isPublic, true), eq(appMarketplaceItems.publisherId, userId)))
      .orderBy(desc(appMarketplaceItems.verified), desc(appMarketplaceItems.downloadsCount))
      .all();

    const providers = db.select().from(marketplaceOauthProviders).all();
    const providerByAppId = new Map(providers.map((p) => [p.appId, p]));

    const installs = db
      .select()
      .from(appMarketplaceInstalls)
      .where(eq(appMarketplaceInstalls.userId, userId))
      .all();
    const installByAppId = new Map(installs.map((i) => [i.appId, i]));

    const connections = db
      .select()
      .from(appConnections)
      .where(eq(appConnections.userId, userId))
      .orderBy(desc(appConnections.createdAt))
      .all();
    const connectionsByAppId = new Map<string, typeof connections>();
    for (const c of connections) {
      if (c.status === "revoked") continue;
      const list = connectionsByAppId.get(c.appId) ?? [];
      list.push(c);
      connectionsByAppId.set(c.appId, list);
    }

    const gateways = db
      .select({ id: mcpGateways.id, name: mcpGateways.name, slug: mcpGateways.slug })
      .from(mcpGateways)
      .where(eq(mcpGateways.userId, userId))
      .all();

    const callbackUrl = getMarketplaceOAuthRedirectUri();

    return {
      callback_url: callbackUrl,
      apps: items.map((item) => {
        const install = installByAppId.get(item.id);
        const tools = Array.isArray(item.discoveredTools) ? item.discoveredTools : [];
        const provider = providerByAppId.get(item.id);
        const appConns = connectionsByAppId.get(item.id) ?? [];
        const activeConn = install?.connectionId
          ? appConns.find((c) => c.id === install.connectionId)
          : appConns.find((c) => c.status === "active");

        const resolvedCreds = provider ? resolveOAuthProviderCredentials(provider) : null;
        const sourceType = item.sourceType === "custom" ? "custom" : "official";
        const authMode =
          item.authMode ||
          (provider ? "managed_oauth" : item.authType === "api_key" ? "api_key" : "manual_token");

        let installStatus: "not_installed" | "installed" | "connected" | "needs_reauth" = "not_installed";
        if (install) {
          if (authMode === "managed_oauth") {
            if (activeConn?.status === "active") installStatus = "connected";
            else if (activeConn?.status === "needs_reauth") installStatus = "needs_reauth";
            else installStatus = "installed";
          } else {
            installStatus = install.upstreamId ? "connected" : "installed";
          }
        }

        return {
          id: item.id,
          name: item.name,
          slug: item.slug,
          category: item.category,
          app_type: item.appType || "mcp",
          source_type: sourceType,
          auth_mode: authMode,
          requested_scopes: Array.isArray(item.requestedScopes) ? item.requestedScopes : [],
          description: item.description,
          endpoint_url: item.endpointUrl,
          manifest_url: item.manifestUrl,
          auth_type: item.authType,
          auth_header_name: item.authHeaderName,
          capabilities: Array.isArray(item.capabilities) ? item.capabilities : ["tools"],
          tool_count: tools.length,
          discovered_tools: tools.map((t) => ({
            name: t.name,
            title: t.title ?? t.name,
            description: t.description ?? "",
            read_only: Boolean(t.readOnly),
            required_scope: t.requiredScope ?? "read",
          })),
          verified: item.verified,
          is_public: item.isPublic,
          downloads_count: item.downloadsCount,
          installed: Boolean(install),
          install_status: installStatus,
          installed_gateway_id: install?.gatewayId ?? null,
          installed_upstream_id: install?.upstreamId ?? null,
          active_connection_id: install?.connectionId ?? activeConn?.id ?? null,
          installed_at: install?.installedAt ?? null,
          is_owner: item.publisherId === userId,
          oauth_provider: provider
            ? {
                provider_key: provider.providerKey,
                provider_kind: provider.providerKind,
                configured: Boolean(resolvedCreds?.configured),
                source: resolvedCreds?.source ?? "unconfigured",
                enabled: provider.enabled,
                use_pkce: provider.usePkce,
                env_prefix: provider.envPrefix,
                default_scopes: Array.isArray(provider.defaultScopes) ? provider.defaultScopes : [],
                callback_url: callbackUrl,
              }
            : null,
          connections: appConns.map((c) => ({
            id: c.id,
            label: c.label,
            external_account_id: c.externalAccountId,
            external_account_label: c.externalAccountLabel,
            granted_scopes: Array.isArray(c.grantedScopes) ? c.grantedScopes : [],
            expires_at: c.expiresAt,
            status: c.status,
            last_refreshed_at: c.lastRefreshedAt,
            last_error: c.lastError,
            created_at: c.createdAt,
            is_bound: install?.connectionId === c.id,
          })),
          created_at: item.createdAt,
        };
      }),
      gateways,
    };
  }

  async previewScan(body: Record<string, unknown>) {
    const appType = normalizeMarketplaceAppType(body.app_type);
    const authType = normalizeMarketplaceAuthType(body.auth_type ?? "none");
    const authHeaderName = String(body.auth_header_name ?? "").trim().slice(0, 64);
    const endpointUrlRaw = String(body.endpoint_url ?? "").trim();

    if (appType === "openapi" && body.openapi_spec) {
      try {
        const parsed = parseOpenApiSpecToTools(body.openapi_spec, endpointUrlRaw || undefined);
        return {
          app_type: "openapi",
          name: parsed.title,
          description: parsed.description,
          endpoint_url: parsed.baseUrl,
          tool_count: parsed.tools.length,
          tools: parsed.tools.map((t) => ({
            name: t.name,
            title: t.title ?? t.name,
            description: t.description ?? "",
            read_only: Boolean(t.readOnly),
            required_scope: t.requiredScope ?? "read",
          })),
        };
      } catch (err) {
        throw new BadRequestException(err instanceof Error ? err.message : "Failed to parse OpenAPI spec");
      }
    }

    let endpointUrl = "";
    try {
      endpointUrl = validateUpstreamEndpointUrl(endpointUrlRaw);
      await assertSafeUpstreamTarget(endpointUrl);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid endpoint URL");
    }

    const creds = extractCredentialsPayload(body);
    const authHeaders = buildUpstreamAuthHeaders(authType, authHeaderName, creds);

    if (appType === "openapi") {
      try {
        const response = await fetch(endpointUrl, {
          method: "GET",
          headers: { ...authHeaders, Accept: "application/json" },
          signal: AbortSignal.timeout(12_000),
        });
        if (!response.ok) {
          throw new Error(`OpenAPI spec fetch failed with HTTP ${response.status}`);
        }
        const rawText = await response.text();
        const parsed = parseOpenApiSpecToTools(rawText);
        return {
          app_type: "openapi",
          name: parsed.title,
          description: parsed.description,
          endpoint_url: parsed.baseUrl || endpointUrl,
          tool_count: parsed.tools.length,
          tools: parsed.tools.map((t) => ({
            name: t.name,
            title: t.title ?? t.name,
            description: t.description ?? "",
            read_only: Boolean(t.readOnly),
            required_scope: t.requiredScope ?? "read",
          })),
        };
      } catch (err) {
        throw new BadRequestException(err instanceof Error ? err.message : "Failed to scan OpenAPI URL");
      }
    }

    try {
      const response = await fetch(endpointUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...authHeaders,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
        signal: AbortSignal.timeout(12_000),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`MCP tools/list failed with HTTP ${response.status}`);
      }
      const payload = extractJsonRpcPayloadFromHttpResponse(
        response.headers.get("content-type") || "application/json",
        text,
      );
      const rawTools = Array.isArray((payload.result as { tools?: unknown[] } | undefined)?.tools)
        ? ((payload.result as { tools: Array<Record<string, unknown>> }).tools ?? [])
        : [];
      const tools = rawTools
        .filter((item) => typeof item?.name === "string" && String(item.name).trim())
        .map((item) => {
          const ann =
            item.annotations && typeof item.annotations === "object"
              ? (item.annotations as Record<string, unknown>)
              : {};
          const readOnly = Boolean(ann.readOnlyHint);
          return {
            name: String(item.name).trim(),
            title: typeof item.title === "string" ? item.title : String(item.name),
            description: typeof item.description === "string" ? item.description : "",
            read_only: readOnly,
            required_scope: (readOnly ? "read" : "write") as GatewayScope,
          };
        });
      return {
        app_type: "mcp",
        name: String(body.name ?? "").trim(),
        description: String(body.description ?? "").trim(),
        endpoint_url: endpointUrl,
        tool_count: tools.length,
        tools,
      };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Unable to reach MCP endpoint");
    }
  }

  async scanAndRegisterApp(userId: string, body: Record<string, unknown>) {
    const appType = normalizeMarketplaceAppType(body.app_type);
    const authType = normalizeMarketplaceAuthType(body.auth_type ?? "none");
    const authHeaderName =
      authType === "api_key"
        ? String(body.auth_header_name ?? "X-API-Key").trim().slice(0, 64) || "X-API-Key"
        : authType === "bearer" || authType === "oauth2" || authType === "basic"
          ? "Authorization"
          : String(body.auth_header_name ?? "").trim().slice(0, 64);

    let name = String(body.name ?? "").trim();
    let description = String(body.description ?? "").trim().slice(0, 400);
    let endpointUrl = String(body.endpoint_url ?? "").trim();
    const category = String(body.category ?? "developer_tools").trim().slice(0, 50) || "developer_tools";
    const isPublic = body.is_public === true; // Custom apps default to private unless explicitly shared
    let discoveredTools: GatewayDiscoveredToolRecord[] = [];
    let openapiSpecJson = "";

    if (appType === "openapi" && body.openapi_spec) {
      const parsed = parseOpenApiSpecToTools(body.openapi_spec, endpointUrl || undefined);
      if (!name) name = parsed.title;
      if (!description) description = parsed.description;
      endpointUrl = endpointUrl || parsed.baseUrl;
      discoveredTools = parsed.tools;
      openapiSpecJson =
        typeof body.openapi_spec === "string"
          ? body.openapi_spec.trim()
          : JSON.stringify(body.openapi_spec);
    }

    if (!name || name.length > 80) {
      throw new BadRequestException("App name is required (1-80 chars)");
    }
    try {
      endpointUrl = validateUpstreamEndpointUrl(endpointUrl);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid app or MCP endpoint URL");
    }

    const baseSlug = buildMarketplaceSlug(name, body.slug ? String(body.slug) : undefined);
    const { db } = getDatabase();
    const existingSlug = db
      .select({ id: appMarketplaceItems.id })
      .from(appMarketplaceItems)
      .where(eq(appMarketplaceItems.slug, baseSlug))
      .get();
    const slug = existingSlug ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}` : baseSlug;

    const appId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.insert(appMarketplaceItems)
      .values({
        id: appId,
        publisherId: userId,
        name,
        slug,
        category,
        appType,
        sourceType: "custom",
        authMode: authType === "none" ? "none" : authType === "api_key" ? "api_key" : "manual_token",
        requestedScopes: [],
        description,
        manifestUrl: appType === "mcp" ? `${endpointUrl.replace(/\/+$/, "")}/.well-known/mcp.json` : "",
        endpointUrl,
        authType,
        authHeaderName,
        capabilities: appType === "openapi" ? ["tools", "openapi"] : ["tools", "resources"],
        discoveredTools,
        openapiSpecJson,
        verified: false,
        isPublic,
        downloadsCount: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const installResult = await this.installApp(userId, appId, body);

    recordAuditEvent({
      userId,
      actorType: "user",
      action: "marketplace.custom_app_registered",
      resourceType: "app_marketplace_item",
      resourceId: appId,
      metadata: {
        name,
        slug,
        app_type: appType,
        auth_type: authType,
        upstream_id: installResult.upstream?.id ?? null,
      },
    });

    return {
      app: {
        id: appId,
        name,
        slug,
        category,
        app_type: appType,
        source_type: "custom",
        description,
        endpoint_url: endpointUrl,
        auth_type: authType,
        tool_count: discoveredTools.length,
        verified: false,
        created_at: now,
      },
      upstream: installResult.upstream,
      sync_result: installResult.sync_result,
      gateway_id: installResult.gateway_id,
    };
  }

  async installApp(userId: string, appId: string, body: Record<string, unknown>) {
    const { db } = getDatabase();
    const app = db
      .select()
      .from(appMarketplaceItems)
      .where(eq(appMarketplaceItems.id, appId))
      .get();
    if (!app) {
      throw new NotFoundException("Marketplace app not found");
    }

    const defaultGateway = this.gatewayService.ensureDefaultGateway(userId);
    const targetGatewayId = String(body.gateway_id ?? "").trim() || defaultGateway.id;
    const targetGw = db
      .select()
      .from(mcpGateways)
      .where(and(eq(mcpGateways.id, targetGatewayId), eq(mcpGateways.userId, userId)))
      .get();
    if (!targetGw) {
      throw new NotFoundException("Target MCP gateway not found");
    }

    const existingInstall = db
      .select()
      .from(appMarketplaceInstalls)
      .where(and(eq(appMarketplaceInstalls.userId, userId), eq(appMarketplaceInstalls.appId, appId)))
      .get();

    const now = new Date().toISOString();

    // Official managed_oauth apps: Install is a clean 1-click workspace step — authorization happens via OAuth popup!
    const isManagedOAuth =
      app.authMode === "managed_oauth" &&
      body.manual_override !== true &&
      !hasConfiguredCredentials(
        normalizeMarketplaceAuthType(body.auth_type ?? app.authType ?? "oauth2"),
        extractCredentialsPayload(body),
      );

    if (isManagedOAuth) {
      if (existingInstall) {
        db.update(appMarketplaceInstalls)
          .set({ gatewayId: targetGw.id })
          .where(eq(appMarketplaceInstalls.id, existingInstall.id))
          .run();
      } else {
        db.insert(appMarketplaceInstalls)
          .values({
            id: crypto.randomUUID(),
            userId,
            appId,
            upstreamId: null,
            gatewayId: targetGw.id,
            connectionId: null,
            status: "installed",
            credentialsCiphertext: "",
            installedAt: now,
          })
          .run();
        db.update(appMarketplaceItems)
          .set({ downloadsCount: (app.downloadsCount || 0) + 1, updatedAt: now })
          .where(eq(appMarketplaceItems.id, appId))
          .run();
      }

      recordAuditEvent({
        userId,
        actorType: "user",
        action: "marketplace.app_installed",
        resourceType: "app_marketplace_item",
        resourceId: appId,
        metadata: { name: app.name, gateway_id: targetGw.id, mode: "managed_oauth" },
      });

      return {
        installed: true,
        status: existingInstall?.connectionId ? "connected" : "installed",
        auth_mode: app.authMode,
        app_id: appId,
        gateway_id: targetGw.id,
        upstream: null,
        sync_result: null,
      };
    }

    const authType = body.auth_type !== undefined
      ? normalizeMarketplaceAuthType(body.auth_type)
      : normalizeMarketplaceAuthType(app.authType || "none");
    const authHeaderName =
      body.auth_header_name !== undefined
        ? String(body.auth_header_name).trim().slice(0, 64)
        : app.authHeaderName || (authType === "api_key" ? "X-API-Key" : "Authorization");

    const creds = extractCredentialsPayload(body);
    const credentialsCiphertext = hasConfiguredCredentials(authType, creds)
      ? encryptSecret(getEncryptionKey(), JSON.stringify(creds))
      : "";

    const transport = app.appType === "openapi" ? "openapi" : "streamable_http";
    let upstreamDto;

    if (existingInstall?.upstreamId) {
      const existingUp = db
        .select({ id: mcpGatewayUpstreams.id })
        .from(mcpGatewayUpstreams)
        .where(and(eq(mcpGatewayUpstreams.id, existingInstall.upstreamId), eq(mcpGatewayUpstreams.userId, userId)))
        .get();
      if (existingUp) {
        upstreamDto = this.gatewayService.updateUpstream(userId, existingUp.id, {
          name: app.name,
          description: app.description,
          endpoint_url: app.endpointUrl,
          auth_type: authType,
          auth_header_name: authHeaderName,
          ...body,
          enabled: true,
        });
      }
    }

    if (!upstreamDto) {
      let candidateSlug = app.slug;
      const slugConflict = db
        .select({ id: mcpGatewayUpstreams.id })
        .from(mcpGatewayUpstreams)
        .where(and(eq(mcpGatewayUpstreams.userId, userId), eq(mcpGatewayUpstreams.slug, candidateSlug)))
        .get();
      if (slugConflict) {
        candidateSlug = `${app.slug}-${crypto.randomBytes(2).toString("hex")}`;
      }
      upstreamDto = this.gatewayService.createUpstream(userId, {
        name: app.name,
        slug: candidateSlug,
        description: app.description,
        transport,
        endpoint_url: app.endpointUrl,
        auth_type: authType,
        auth_header_name: authHeaderName,
        discovered_tools: Array.isArray(app.discoveredTools) ? app.discoveredTools : [],
        ...body,
        enabled: true,
      });
    }

    this.gatewayService.setUpstreamBinding(userId, targetGw.id, upstreamDto.id, {
      enabled: true,
      tool_prefix: upstreamDto.slug,
    });

    let syncResult = null;
    if (body.skip_sync !== true && transport === "streamable_http") {
      try {
        syncResult = await this.gatewayService.syncUpstreamTools(userId, upstreamDto.id);
      } catch {
        // Keep upstream created even if remote endpoint is temporarily unreachable
      }
    }

    if (existingInstall) {
      db.update(appMarketplaceInstalls)
        .set({
          upstreamId: upstreamDto.id,
          gatewayId: targetGw.id,
          status: "connected",
          credentialsCiphertext: credentialsCiphertext || existingInstall.credentialsCiphertext,
          installedAt: now,
        })
        .where(eq(appMarketplaceInstalls.id, existingInstall.id))
        .run();
    } else {
      db.insert(appMarketplaceInstalls)
        .values({
          id: crypto.randomUUID(),
          userId,
          appId,
          upstreamId: upstreamDto.id,
          gatewayId: targetGw.id,
          connectionId: null,
          status: "connected",
          credentialsCiphertext,
          installedAt: now,
        })
        .run();
      db.update(appMarketplaceItems)
        .set({ downloadsCount: (app.downloadsCount || 0) + 1, updatedAt: now })
        .where(eq(appMarketplaceItems.id, appId))
        .run();
    }

    recordAuditEvent({
      userId,
      actorType: "user",
      action: "marketplace.app_installed",
      resourceType: "app_marketplace_item",
      resourceId: appId,
      metadata: {
        name: app.name,
        gateway_id: targetGw.id,
        upstream_id: upstreamDto.id,
        auth_type: authType,
      },
    });

    return {
      installed: true,
      status: "connected",
      app_id: appId,
      gateway_id: targetGw.id,
      upstream: upstreamDto,
      sync_result: syncResult,
    };
  }

  startOAuthConnect(userId: string, appId: string, body: Record<string, unknown>) {
    const { db } = getDatabase();
    const app = db
      .select()
      .from(appMarketplaceItems)
      .where(eq(appMarketplaceItems.id, appId))
      .get();
    if (!app) {
      throw new NotFoundException("Marketplace app not found");
    }

    const provider = db
      .select()
      .from(marketplaceOauthProviders)
      .where(eq(marketplaceOauthProviders.appId, appId))
      .get();
    if (!provider || !provider.enabled) {
      throw new BadRequestException("This app does not have an active platform OAuth provider");
    }

    const creds = resolveOAuthProviderCredentials(provider);
    if (!creds.configured || !creds.clientId) {
      throw new BadRequestException(
        `OAuth provider "${provider.providerKey}" is not configured yet. Set ${provider.envPrefix || provider.providerKey.toUpperCase()}_CLIENT_ID and _CLIENT_SECRET in Settings or the Admin Console.`,
      );
    }

    const defaultGateway = this.gatewayService.ensureDefaultGateway(userId);
    const targetGatewayId = String(body.gateway_id ?? "").trim() || defaultGateway.id;
    const targetGw = db
      .select()
      .from(mcpGateways)
      .where(and(eq(mcpGateways.id, targetGatewayId), eq(mcpGateways.userId, userId)))
      .get();
    if (!targetGw) {
      throw new NotFoundException("Target MCP gateway not found");
    }

    // Ensure install record exists before redirecting
    const existingInstall = db
      .select()
      .from(appMarketplaceInstalls)
      .where(and(eq(appMarketplaceInstalls.userId, userId), eq(appMarketplaceInstalls.appId, appId)))
      .get();
    const now = new Date().toISOString();
    if (!existingInstall) {
      db.insert(appMarketplaceInstalls)
        .values({
          id: crypto.randomUUID(),
          userId,
          appId,
          upstreamId: null,
          gatewayId: targetGw.id,
          connectionId: null,
          status: "installed",
          credentialsCiphertext: "",
          installedAt: now,
        })
        .run();
      db.update(appMarketplaceItems)
        .set({ downloadsCount: (app.downloadsCount || 0) + 1, updatedAt: now })
        .where(eq(appMarketplaceItems.id, appId))
        .run();
    }

    const requestedScopes = normalizeScopes(
      body.scopes ?? (app.requestedScopes?.length ? app.requestedScopes : provider.defaultScopes),
    );
    const label = String(body.label ?? "").trim().slice(0, 60) || "Primary account";

    const { state, nonce, codeChallenge } = createOutboundOAuthState({
      userId,
      appId,
      gatewayId: targetGw.id,
      label,
      usePkce: provider.usePkce,
    });

    const redirectUri = getMarketplaceOAuthRedirectUri();
    const authorizeUrl = buildProviderAuthorizeUrl({
      authorizeUrl: provider.authorizeUrl,
      clientId: creds.clientId,
      redirectUri,
      scopes: requestedScopes,
      state,
      providerKey: provider.providerKey,
      codeChallenge,
    });

    return {
      url: authorizeUrl,
      nonce,
      provider_key: provider.providerKey,
      callback_url: redirectUri,
      scopes: requestedScopes,
    };
  }

  async handleOAuthCallback(input: {
    code?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
    cookieNonce?: string;
  }): Promise<{
    success: boolean;
    status: number;
    appId?: string;
    connectionId?: string;
    account?: string;
    error?: string;
  }> {
    if (input.error) {
      return {
        success: false,
        status: 400,
        error: input.errorDescription || input.error || "Authorization denied",
      };
    }

    const stateRecord = consumeOutboundOAuthState(input.state, input.cookieNonce);
    if (!stateRecord) {
      return {
        success: false,
        status: 400,
        error: "Invalid, expired, or mismatched OAuth state. Please start Connect again.",
      };
    }

    if (!input.code || !input.code.trim()) {
      return {
        success: false,
        status: 400,
        error: "Missing authorization code from provider",
      };
    }

    const { db } = getDatabase();
    const app = db
      .select()
      .from(appMarketplaceItems)
      .where(eq(appMarketplaceItems.id, stateRecord.appId))
      .get();
    const provider = db
      .select()
      .from(marketplaceOauthProviders)
      .where(eq(marketplaceOauthProviders.appId, stateRecord.appId))
      .get();
    if (!app || !provider) {
      return { success: false, status: 404, error: "Marketplace app or OAuth provider not found" };
    }

    const creds = resolveOAuthProviderCredentials(provider);
    if (!creds.configured) {
      return { success: false, status: 400, error: "OAuth provider is no longer configured" };
    }

    const redirectUri = getMarketplaceOAuthRedirectUri();
    let tokenData: Record<string, unknown>;
    try {
      const tokenUrl = validateOAuthEndpointUrl(provider.tokenUrl);
      const bodyParams = new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code.trim(),
        redirect_uri: redirectUri,
        client_id: creds.clientId,
      });
      if (creds.clientSecret) {
        bodyParams.set("client_secret", creds.clientSecret);
      }
      if (stateRecord.codeVerifier) {
        bodyParams.set("code_verifier", stateRecord.codeVerifier);
      }

      const tokenRes = await fetch(tokenUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: bodyParams.toString(),
        signal: AbortSignal.timeout(15_000),
      });
      const rawText = await tokenRes.text();
      if (!tokenRes.ok) {
        return {
          success: false,
          status: 400,
          error: `Token exchange failed (HTTP ${tokenRes.status})`,
        };
      }
      tokenData = JSON.parse(rawText) as Record<string, unknown>;
    } catch (err) {
      return {
        success: false,
        status: 500,
        error: err instanceof Error ? err.message : "Failed to exchange OAuth code",
      };
    }

    // Slack v2 puts bot access_token at root or authed_user.access_token
    const accessToken = String(
      tokenData.access_token ??
        (tokenData.authed_user as { access_token?: string } | undefined)?.access_token ??
        "",
    ).trim();
    if (!accessToken) {
      const errDesc = String(tokenData.error_description ?? tokenData.error ?? "No access token returned");
      return { success: false, status: 400, error: errDesc };
    }

    const refreshToken = String(tokenData.refresh_token ?? "").trim();
    const expiresInSec = Number(tokenData.expires_in ?? 0);
    const expiresAt =
      Number.isFinite(expiresInSec) && expiresInSec > 0
        ? new Date(Date.now() + expiresInSec * 1000).toISOString()
        : null;
    const rawScope = String(tokenData.scope ?? "");
    const grantedScopes = rawScope
      ? normalizeScopes(rawScope)
      : Array.isArray(provider.defaultScopes)
        ? provider.defaultScopes
        : [];

    // Best-effort account identity lookup (never fails the OAuth connection if profile lookup errors)
    const profile = await this.fetchProviderAccountIdentity(provider.providerKey, provider.userinfoUrl, accessToken);

    const encKey = getEncryptionKey();
    const connectionId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.insert(appConnections)
      .values({
        id: connectionId,
        userId: stateRecord.userId,
        appId: app.id,
        label: stateRecord.label,
        externalAccountId: profile.id,
        externalAccountLabel: profile.label,
        grantedScopes,
        accessTokenCiphertext: encryptSecret(encKey, accessToken),
        refreshTokenCiphertext: refreshToken ? encryptSecret(encKey, refreshToken) : "",
        expiresAt,
        status: "active",
        lastRefreshedAt: now,
        lastError: "",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    await this.bindConnectionToGatewayInternal(stateRecord.userId, app.id, connectionId, stateRecord.gatewayId);

    recordAuditEvent({
      userId: stateRecord.userId,
      actorType: "user",
      action: "marketplace.oauth_connected",
      resourceType: "app_connection",
      resourceId: connectionId,
      metadata: {
        app_id: app.id,
        provider_key: provider.providerKey,
        account: profile.label,
        scopes_count: grantedScopes.length,
        gateway_id: stateRecord.gatewayId,
      },
    });

    return {
      success: true,
      status: 200,
      appId: app.id,
      connectionId,
      account: profile.label || stateRecord.label,
    };
  }

  private async fetchProviderAccountIdentity(
    providerKey: string,
    userinfoUrl: string,
    accessToken: string,
  ): Promise<{ id: string; label: string }> {
    if (!userinfoUrl || !userinfoUrl.trim()) {
      return { id: "", label: "" };
    }
    try {
      const safeUrl = validateOAuthEndpointUrl(userinfoUrl);
      const isGraphql = providerKey === "linear" || safeUrl.endsWith("/graphql");
      const res = await fetch(safeUrl, {
        method: isGraphql ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          "User-Agent": "Momken-Platform-OAuth/1.0",
          ...(providerKey === "notion" ? { "Notion-Version": "2022-06-28" } : {}),
          ...(isGraphql ? { "Content-Type": "application/json" } : {}),
        },
        ...(isGraphql ? { body: JSON.stringify({ query: "{ viewer { id name email } }" }) } : {}),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) return { id: "", label: "" };
      const data = (await res.json()) as Record<string, unknown>;
      if (providerKey === "github") {
        const login = String(data.login ?? "").trim();
        return {
          id: String(data.id ?? ""),
          label: login ? `@${login}` : String(data.name ?? ""),
        };
      }
      if (providerKey === "slack") {
        const team = String(data.team ?? "").trim();
        const user = String(data.user ?? "").trim();
        return {
          id: String(data.user_id ?? data.team_id ?? ""),
          label: [user, team].filter(Boolean).join(" · "),
        };
      }
      if (providerKey === "linear") {
        const viewer = (data.data as { viewer?: { id?: string; name?: string; email?: string } } | undefined)?.viewer;
        return {
          id: String(viewer?.id ?? ""),
          label: String(viewer?.email ?? viewer?.name ?? ""),
        };
      }
      if (providerKey === "notion") {
        const person = data.person as { email?: string } | undefined;
        return {
          id: String(data.id ?? ""),
          label: String(person?.email ?? data.name ?? "Notion Workspace"),
        };
      }
      if (providerKey === "jira") {
        return {
          id: String(data.account_id ?? data.id ?? ""),
          label: String(data.email ?? data.name ?? ""),
        };
      }
      if (providerKey === "figma") {
        const handle = String(data.handle ?? data.name ?? "").trim();
        return {
          id: String(data.id ?? ""),
          label: String(data.email ?? handle ?? ""),
        };
      }
      return {
        id: String(data.id ?? data.sub ?? ""),
        label: String(data.email ?? data.name ?? data.login ?? ""),
      };
    } catch {
      return { id: "", label: "" };
    }
  }

  private async bindConnectionToGatewayInternal(
    userId: string,
    appId: string,
    connectionId: string,
    gatewayId?: string,
  ) {
    const { db } = getDatabase();
    const app = db.select().from(appMarketplaceItems).where(eq(appMarketplaceItems.id, appId)).get();
    const conn = db
      .select()
      .from(appConnections)
      .where(and(eq(appConnections.id, connectionId), eq(appConnections.userId, userId), eq(appConnections.appId, appId)))
      .get();
    if (!app || !conn) {
      throw new NotFoundException("App or connection not found");
    }
    if (conn.status === "revoked") {
      throw new BadRequestException("Cannot bind a revoked connection");
    }

    const defaultGw = this.gatewayService.ensureDefaultGateway(userId);
    const targetGwId = gatewayId || defaultGw.id;
    const targetGw = db
      .select()
      .from(mcpGateways)
      .where(and(eq(mcpGateways.id, targetGwId), eq(mcpGateways.userId, userId)))
      .get();
    if (!targetGw) {
      throw new NotFoundException("Target MCP gateway not found");
    }

    const existingInstall = db
      .select()
      .from(appMarketplaceInstalls)
      .where(and(eq(appMarketplaceInstalls.userId, userId), eq(appMarketplaceInstalls.appId, appId)))
      .get();

    const accessToken = decryptSecret(getEncryptionKey(), conn.accessTokenCiphertext);
    const transport = app.appType === "openapi" ? "openapi" : "streamable_http";
    let upstreamDto;

    if (existingInstall?.upstreamId) {
      const existingUp = db
        .select({ id: mcpGatewayUpstreams.id })
        .from(mcpGatewayUpstreams)
        .where(and(eq(mcpGatewayUpstreams.id, existingInstall.upstreamId), eq(mcpGatewayUpstreams.userId, userId)))
        .get();
      if (existingUp) {
        upstreamDto = this.gatewayService.updateUpstream(userId, existingUp.id, {
          name: app.name,
          description: app.description,
          endpoint_url: app.endpointUrl,
          auth_type: "oauth2",
          auth_header_name: "Authorization",
          oauth_token: accessToken,
          enabled: true,
        });
      }
    }

    if (!upstreamDto) {
      let candidateSlug = app.slug;
      const slugConflict = db
        .select({ id: mcpGatewayUpstreams.id })
        .from(mcpGatewayUpstreams)
        .where(and(eq(mcpGatewayUpstreams.userId, userId), eq(mcpGatewayUpstreams.slug, candidateSlug)))
        .get();
      if (slugConflict) {
        candidateSlug = `${app.slug}-${crypto.randomBytes(2).toString("hex")}`;
      }
      upstreamDto = this.gatewayService.createUpstream(userId, {
        name: app.name,
        slug: candidateSlug,
        description: app.description,
        transport,
        endpoint_url: app.endpointUrl,
        auth_type: "oauth2",
        auth_header_name: "Authorization",
        oauth_token: accessToken,
        discovered_tools: Array.isArray(app.discoveredTools) ? app.discoveredTools : [],
        enabled: true,
      });
    }

    this.gatewayService.setUpstreamBinding(userId, targetGw.id, upstreamDto.id, {
      enabled: true,
      tool_prefix: upstreamDto.slug,
    });

    const now = new Date().toISOString();
    if (existingInstall) {
      db.update(appMarketplaceInstalls)
        .set({
          upstreamId: upstreamDto.id,
          gatewayId: targetGw.id,
          connectionId: conn.id,
          status: conn.status === "active" ? "connected" : "needs_reauth",
        })
        .where(eq(appMarketplaceInstalls.id, existingInstall.id))
        .run();
    } else {
      db.insert(appMarketplaceInstalls)
        .values({
          id: crypto.randomUUID(),
          userId,
          appId,
          upstreamId: upstreamDto.id,
          gatewayId: targetGw.id,
          connectionId: conn.id,
          status: conn.status === "active" ? "connected" : "needs_reauth",
          credentialsCiphertext: "",
          installedAt: now,
        })
        .run();
    }

    return { upstream: upstreamDto, gateway_id: targetGw.id, connection_id: conn.id };
  }

  async bindConnection(userId: string, appId: string, connectionId: string, gatewayId?: string) {
    const result = await this.bindConnectionToGatewayInternal(userId, appId, connectionId, gatewayId);
    recordAuditEvent({
      userId,
      actorType: "user",
      action: "marketplace.connection_bound",
      resourceType: "app_connection",
      resourceId: connectionId,
      metadata: { app_id: appId, gateway_id: result.gateway_id, upstream_id: result.upstream.id },
    });
    return result;
  }

  async disconnectConnection(userId: string, appId: string, connectionId: string) {
    const { db } = getDatabase();
    const conn = db
      .select()
      .from(appConnections)
      .where(and(eq(appConnections.id, connectionId), eq(appConnections.userId, userId), eq(appConnections.appId, appId)))
      .get();
    if (!conn) {
      throw new NotFoundException("Connection not found");
    }

    // Best-effort remote token revocation
    const provider = db
      .select()
      .from(marketplaceOauthProviders)
      .where(eq(marketplaceOauthProviders.appId, appId))
      .get();
    if (provider?.revokeUrl && conn.accessTokenCiphertext) {
      try {
        const creds = resolveOAuthProviderCredentials(provider);
        const token = decryptSecret(getEncryptionKey(), conn.accessTokenCiphertext);
        const revokeUrl = validateOAuthEndpointUrl(provider.revokeUrl);
        await fetch(revokeUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token,
            ...(creds.clientId ? { client_id: creds.clientId } : {}),
            ...(creds.clientSecret ? { client_secret: creds.clientSecret } : {}),
          }).toString(),
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        // Proceed with local revocation even if remote revoke endpoint is unreachable
      }
    }

    const now = new Date().toISOString();
    db.update(appConnections)
      .set({
        accessTokenCiphertext: "",
        refreshTokenCiphertext: "",
        status: "revoked",
        updatedAt: now,
      })
      .where(eq(appConnections.id, conn.id))
      .run();

    const install = db
      .select()
      .from(appMarketplaceInstalls)
      .where(and(eq(appMarketplaceInstalls.userId, userId), eq(appMarketplaceInstalls.appId, appId)))
      .get();
    if (install && install.connectionId === conn.id) {
      if (install.upstreamId) {
        try {
          this.gatewayService.updateUpstream(userId, install.upstreamId, { enabled: false });
        } catch {
          // upstream may already be deleted
        }
      }
      db.update(appMarketplaceInstalls)
        .set({ connectionId: null, status: "installed" })
        .where(eq(appMarketplaceInstalls.id, install.id))
        .run();
    }

    recordAuditEvent({
      userId,
      actorType: "user",
      action: "marketplace.oauth_disconnected",
      resourceType: "app_connection",
      resourceId: conn.id,
      metadata: { app_id: appId },
    });

    return { disconnected: true, connection_id: conn.id };
  }

  async resolveDynamicHeadersForUpstream(upstreamId: string): Promise<Record<string, string> | null> {
    const { db } = getDatabase();
    const install = db
      .select()
      .from(appMarketplaceInstalls)
      .where(eq(appMarketplaceInstalls.upstreamId, upstreamId))
      .get();
    if (!install?.connectionId) return null;

    const conn = db
      .select()
      .from(appConnections)
      .where(eq(appConnections.id, install.connectionId))
      .get();
    if (!conn || conn.status === "revoked") {
      throw new ForbiddenException("Connected OAuth account was revoked. Reconnect from Marketplace.");
    }
    if (conn.status === "needs_reauth") {
      throw new ForbiddenException("OAuth connection requires re-authorization in Marketplace.");
    }

    let accessToken = "";
    try {
      accessToken = conn.accessTokenCiphertext
        ? decryptSecret(getEncryptionKey(), conn.accessTokenCiphertext)
        : "";
    } catch {
      accessToken = "";
    }

    if (isTokenExpiringSoon(conn.expiresAt)) {
      const refreshed = await this.refreshConnectionToken(conn.id);
      if (!refreshed) {
        throw new ForbiddenException("OAuth token expired and refresh failed. Please re-authorize in Marketplace.");
      }
      accessToken = refreshed;
    }

    if (!accessToken) return null;
    return { Authorization: `Bearer ${accessToken}` };
  }

  private async refreshConnectionToken(connectionId: string): Promise<string | null> {
    const { db } = getDatabase();
    const conn = db.select().from(appConnections).where(eq(appConnections.id, connectionId)).get();
    if (!conn || !conn.refreshTokenCiphertext) return null;

    const provider = db
      .select()
      .from(marketplaceOauthProviders)
      .where(eq(marketplaceOauthProviders.appId, conn.appId))
      .get();
    if (!provider) return null;

    const creds = resolveOAuthProviderCredentials(provider);
    if (!creds.configured) return null;

    const now = new Date().toISOString();
    try {
      const refreshToken = decryptSecret(getEncryptionKey(), conn.refreshTokenCiphertext);
      const tokenUrl = validateOAuthEndpointUrl(provider.tokenUrl);
      const params = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: creds.clientId,
      });
      if (creds.clientSecret) {
        params.set("client_secret", creds.clientSecret);
      }
      const res = await fetch(tokenUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: params.toString(),
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        throw new Error(`Refresh failed HTTP ${res.status}`);
      }
      const data = (await res.json()) as Record<string, unknown>;
      const nextAccess = String(data.access_token ?? "").trim();
      if (!nextAccess) throw new Error("Refresh response omitted access_token");

      const nextRefresh = String(data.refresh_token ?? "").trim();
      const expiresIn = Number(data.expires_in ?? 0);
      const nextExpiresAt =
        Number.isFinite(expiresIn) && expiresIn > 0
          ? new Date(Date.now() + expiresIn * 1000).toISOString()
          : conn.expiresAt;

      const encKey = getEncryptionKey();
      db.update(appConnections)
        .set({
          accessTokenCiphertext: encryptSecret(encKey, nextAccess),
          refreshTokenCiphertext: nextRefresh
            ? encryptSecret(encKey, nextRefresh)
            : conn.refreshTokenCiphertext,
          expiresAt: nextExpiresAt,
          status: "active",
          lastRefreshedAt: now,
          lastError: "",
          updatedAt: now,
        })
        .where(eq(appConnections.id, conn.id))
        .run();
      return nextAccess;
    } catch (err) {
      db.update(appConnections)
        .set({
          status: "needs_reauth",
          lastError: err instanceof Error ? err.message : "Refresh failed",
          updatedAt: now,
        })
        .where(eq(appConnections.id, conn.id))
        .run();
      return null;
    }
  }

  uninstallApp(userId: string, appId: string) {
    const { db } = getDatabase();
    const install = db
      .select()
      .from(appMarketplaceInstalls)
      .where(and(eq(appMarketplaceInstalls.userId, userId), eq(appMarketplaceInstalls.appId, appId)))
      .get();
    if (!install) {
      throw new NotFoundException("Marketplace installation not found");
    }

    if (install.upstreamId) {
      try {
        this.gatewayService.deleteUpstream(userId, install.upstreamId);
      } catch {
        // upstream may already be deleted
      }
    }

    db.delete(appMarketplaceInstalls).where(eq(appMarketplaceInstalls.id, install.id)).run();
    recordAuditEvent({
      userId,
      actorType: "user",
      action: "marketplace.app_uninstalled",
      resourceType: "app_marketplace_item",
      resourceId: appId,
    });
    return { uninstalled: true, app_id: appId };
  }

  deleteOwnedApp(userId: string, appId: string) {
    const { db } = getDatabase();
    const app = db
      .select()
      .from(appMarketplaceItems)
      .where(eq(appMarketplaceItems.id, appId))
      .get();
    if (!app) throw new NotFoundException("Marketplace app not found");
    if (app.publisherId !== userId) {
      throw new ConflictException("Only the publisher or an administrator can delete this app");
    }
    db.delete(appMarketplaceItems).where(eq(appMarketplaceItems.id, appId)).run();
    return { deleted: true, id: appId };
  }
}
