import type { GatewayDiscoveredToolRecord } from "../db/schema";
import {
  normalizeGatewaySlug,
  validateUpstreamEndpointUrl,
  type GatewayScope,
  type UpstreamAuthType,
} from "./mcp-gateway.policy";

export type MarketplaceAppType = "mcp" | "openapi";

export interface StoredMarketplaceCredentials {
  token?: string;
  username?: string;
  password?: string;
  headers?: Record<string, string>;
  oauthClientId?: string;
  oauthClientSecret?: string;
  oauthTokenUrl?: string;
  oauthScopes?: string[];
  oauthAccessToken?: string;
}

export interface OpenApiToolHttpMeta {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  paramLocations: Record<string, "path" | "query" | "header">;
  hasJsonBody?: boolean;
}

export interface ParsedOpenApiResult {
  title: string;
  description: string;
  baseUrl: string;
  tools: GatewayDiscoveredToolRecord[];
}

const VALID_AUTH_TYPES: UpstreamAuthType[] = [
  "none",
  "api_key",
  "bearer",
  "basic",
  "custom_headers",
  "oauth2",
];

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;

export function normalizeMarketplaceAuthType(raw: unknown): UpstreamAuthType {
  const val = String(raw ?? "none").trim().toLowerCase();
  if (val === "oauth" || val === "oauth2_client" || val === "oauth2_pkce") {
    return "oauth2";
  }
  if (val === "token" || val === "bearer_token") {
    return "bearer";
  }
  if (val === "apikey" || val === "api-key") {
    return "api_key";
  }
  if (val === "headers" || val === "custom-headers") {
    return "custom_headers";
  }
  if ((VALID_AUTH_TYPES as string[]).includes(val)) {
    return val as UpstreamAuthType;
  }
  throw new Error(
    `Unsupported auth_type "${val}". Must be one of: ${VALID_AUTH_TYPES.join(", ")}`,
  );
}

export function normalizeMarketplaceAppType(raw: unknown): MarketplaceAppType {
  const val = String(raw ?? "mcp").trim().toLowerCase();
  if (val === "openapi" || val === "rest" || val === "api" || val === "swagger") {
    return "openapi";
  }
  return "mcp";
}

function sanitizeToolIdentifier(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return cleaned || "operation";
}

function extractBaseUrlFromSpec(spec: Record<string, unknown>, fallbackUrl?: string): string {
  if (fallbackUrl && fallbackUrl.trim()) {
    return fallbackUrl.trim().replace(/\/+$/, "");
  }
  // OpenAPI 3.x servers
  if (Array.isArray(spec.servers) && spec.servers.length > 0) {
    const first = spec.servers[0] as { url?: unknown };
    if (typeof first?.url === "string" && first.url.trim()) {
      return first.url.trim().replace(/\/+$/, "");
    }
  }
  // Swagger 2.0 host + basePath
  if (typeof spec.host === "string" && spec.host.trim()) {
    const schemes = Array.isArray(spec.schemes) ? spec.schemes : ["https"];
    const scheme = String(schemes[0] || "https");
    const basePath = typeof spec.basePath === "string" ? spec.basePath : "";
    return `${scheme}://${spec.host.trim()}${basePath}`.replace(/\/+$/, "");
  }
  return "";
}

export function parseOpenApiSpecToTools(
  rawSpec: unknown,
  baseUrlOverride?: string,
  maxTools = 40,
): ParsedOpenApiResult {
  let specObj: Record<string, unknown>;
  if (typeof rawSpec === "string") {
    const trimmed = rawSpec.trim();
    if (!trimmed) {
      throw new Error("OpenAPI specification cannot be empty");
    }
    try {
      specObj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      throw new Error("OpenAPI specification must be valid JSON");
    }
  } else if (rawSpec && typeof rawSpec === "object" && !Array.isArray(rawSpec)) {
    specObj = rawSpec as Record<string, unknown>;
  } else {
    throw new Error("OpenAPI specification must be a JSON object or string");
  }

  const paths = specObj.paths;
  if (!paths || typeof paths !== "object" || Array.isArray(paths)) {
    throw new Error("OpenAPI specification is missing a valid 'paths' object");
  }

  const info =
    specObj.info && typeof specObj.info === "object"
      ? (specObj.info as Record<string, unknown>)
      : {};
  const title = typeof info.title === "string" ? info.title.trim().slice(0, 80) : "REST API";
  const description =
    typeof info.description === "string" ? info.description.trim().slice(0, 400) : "";

  const baseUrl = extractBaseUrlFromSpec(specObj, baseUrlOverride);
  if (baseUrl) {
    validateUpstreamEndpointUrl(baseUrl);
  }

  const tools: GatewayDiscoveredToolRecord[] = [];
  const usedNames = new Set<string>();

  for (const [routePath, pathItem] of Object.entries(paths as Record<string, unknown>)) {
    if (!pathItem || typeof pathItem !== "object" || Array.isArray(pathItem)) continue;
    const itemObj = pathItem as Record<string, unknown>;
    const sharedParams = Array.isArray(itemObj.parameters)
      ? (itemObj.parameters as Array<Record<string, unknown>>)
      : [];

    for (const methodLower of HTTP_METHODS) {
      if (tools.length >= maxTools) break;
      const operation = itemObj[methodLower];
      if (!operation || typeof operation !== "object" || Array.isArray(operation)) continue;
      const opObj = operation as Record<string, unknown>;

      const methodUpper = methodLower.toUpperCase() as OpenApiToolHttpMeta["method"];
      const opId =
        typeof opObj.operationId === "string" && opObj.operationId.trim()
          ? opObj.operationId
          : `${methodLower}_${routePath}`;
      let toolName = sanitizeToolIdentifier(opId);
      if (usedNames.has(toolName)) {
        let suffix = 2;
        while (usedNames.has(`${toolName}_${suffix}`)) suffix += 1;
        toolName = `${toolName}_${suffix}`;
      }
      usedNames.add(toolName);

      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      const paramLocations: Record<string, "path" | "query" | "header"> = {};

      const opParams = Array.isArray(opObj.parameters)
        ? (opObj.parameters as Array<Record<string, unknown>>)
        : [];
      for (const param of [...sharedParams, ...opParams]) {
        const paramName = typeof param?.name === "string" ? param.name.trim() : "";
        const paramIn = String(param?.in ?? "query").toLowerCase();
        if (!paramName) continue;
        if (paramIn === "path" || paramIn === "query" || paramIn === "header") {
          paramLocations[paramName] = paramIn;
        } else {
          continue;
        }
        const schema =
          param.schema && typeof param.schema === "object"
            ? (param.schema as Record<string, unknown>)
            : { type: typeof param.type === "string" ? param.type : "string" };
        properties[paramName] = {
          ...schema,
          ...(typeof param.description === "string" ? { description: param.description } : {}),
        };
        if (param.required === true && !required.includes(paramName)) {
          required.push(paramName);
        }
      }

      let hasJsonBody = false;
      const reqBody = opObj.requestBody as { content?: Record<string, { schema?: Record<string, unknown> }> } | undefined;
      const jsonBodySchema = reqBody?.content?.["application/json"]?.schema;
      if (jsonBodySchema && typeof jsonBodySchema === "object") {
        hasJsonBody = true;
        const bodyProps =
          jsonBodySchema.properties && typeof jsonBodySchema.properties === "object"
            ? (jsonBodySchema.properties as Record<string, unknown>)
            : null;
        if (bodyProps) {
          for (const [bk, bv] of Object.entries(bodyProps)) {
            if (!(bk in properties)) {
              properties[bk] = bv;
            }
          }
          if (Array.isArray(jsonBodySchema.required)) {
            for (const rk of jsonBodySchema.required) {
              if (typeof rk === "string" && !required.includes(rk)) {
                required.push(rk);
              }
            }
          }
        } else {
          properties.body = jsonBodySchema;
        }
      }

      const readOnly = methodUpper === "GET";
      const requiredScope: GatewayScope = readOnly ? "read" : "write";
      const summary =
        typeof opObj.summary === "string" && opObj.summary.trim()
          ? opObj.summary.trim()
          : typeof opObj.description === "string" && opObj.description.trim()
            ? opObj.description.trim().slice(0, 240)
            : `${methodUpper} ${routePath}`;

      const httpMeta: OpenApiToolHttpMeta = {
        method: methodUpper,
        path: routePath,
        paramLocations,
        hasJsonBody,
      };

      tools.push({
        name: toolName,
        title: `${methodUpper} ${routePath}`,
        description: summary,
        readOnly,
        requiredScope,
        inputSchema: {
          type: "object",
          properties,
          ...(required.length > 0 ? { required } : {}),
          _http: httpMeta,
        },
      });
    }
  }

  return { title, description, baseUrl, tools };
}

export function buildUpstreamAuthHeaders(
  authType: UpstreamAuthType,
  authHeaderName: string,
  credentials: StoredMarketplaceCredentials,
): Record<string, string> {
  const headers: Record<string, string> = {};
  const safeSet = (key: string, value: string) => {
    const cleanKey = key.trim();
    const cleanValue = String(value ?? "");
    if (!cleanKey || !cleanValue) return;
    if (/[\r\n]/.test(cleanKey) || /[\r\n]/.test(cleanValue)) return;
    headers[cleanKey] = cleanValue;
  };

  if (authType === "bearer") {
    const token = credentials.token?.trim();
    if (token) safeSet("Authorization", `Bearer ${token}`);
  } else if (authType === "oauth2") {
    const token = (credentials.oauthAccessToken || credentials.token)?.trim();
    if (token) safeSet("Authorization", `Bearer ${token}`);
  } else if (authType === "api_key") {
    const token = credentials.token?.trim();
    if (token) safeSet(authHeaderName || "X-API-Key", token);
  } else if (authType === "basic") {
    const user = credentials.username ?? "";
    const pass = credentials.password ?? "";
    if (user || pass) {
      const encoded = Buffer.from(`${user}:${pass}`, "utf8").toString("base64");
      safeSet("Authorization", `Basic ${encoded}`);
    }
  } else if (authType === "custom_headers" && credentials.headers) {
    for (const [hk, hv] of Object.entries(credentials.headers)) {
      safeSet(hk, String(hv ?? ""));
    }
  }
  return headers;
}

export function buildOpenApiRequest(
  baseUrl: string,
  meta: OpenApiToolHttpMeta,
  args: Record<string, unknown>,
): { url: string; method: OpenApiToolHttpMeta["method"]; headers: Record<string, string>; body?: string } {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  let resolvedPath = meta.path.startsWith("/") ? meta.path : `/${meta.path}`;
  const query = new URLSearchParams();
  const headers: Record<string, string> = {};
  const bodyObj: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(args ?? {})) {
    if (value === undefined || value === null) continue;
    const loc = meta.paramLocations?.[key];
    if (loc === "path") {
      resolvedPath = resolvedPath.replace(
        `{${key}}`,
        encodeURIComponent(String(value)),
      );
    } else if (loc === "query") {
      query.set(key, String(value));
    } else if (loc === "header") {
      if (!/[\r\n]/.test(key) && !/[\r\n]/.test(String(value))) {
        headers[key] = String(value);
      }
    } else if (meta.method !== "GET") {
      if (key === "body" && typeof value === "object" && !Array.isArray(value)) {
        Object.assign(bodyObj, value);
      } else {
        bodyObj[key] = value;
      }
    } else {
      query.set(key, String(value));
    }
  }

  const queryStr = query.toString();
  const fullUrl = `${cleanBase}${resolvedPath}${queryStr ? `?${queryStr}` : ""}`;
  validateUpstreamEndpointUrl(fullUrl);

  if (meta.method !== "GET" && (meta.hasJsonBody || Object.keys(bodyObj).length > 0)) {
    headers["Content-Type"] = "application/json";
    return {
      url: fullUrl,
      method: meta.method,
      headers,
      body: JSON.stringify(bodyObj),
    };
  }
  return { url: fullUrl, method: meta.method, headers };
}

export function extractCredentialsPayload(
  body: Record<string, unknown>,
  prev: StoredMarketplaceCredentials = {},
): StoredMarketplaceCredentials {
  const next: StoredMarketplaceCredentials = { ...prev };
  if (body.auth_token !== undefined) next.token = String(body.auth_token ?? "").trim();
  if (body.auth_username !== undefined) next.username = String(body.auth_username ?? "");
  if (body.auth_password !== undefined) next.password = String(body.auth_password ?? "");
  if (body.oauth_client_id !== undefined) next.oauthClientId = String(body.oauth_client_id ?? "").trim();
  if (body.oauth_client_secret !== undefined) next.oauthClientSecret = String(body.oauth_client_secret ?? "").trim();
  if (body.oauth_token_url !== undefined) next.oauthTokenUrl = String(body.oauth_token_url ?? "").trim();
  if (body.oauth_access_token !== undefined) next.oauthAccessToken = String(body.oauth_access_token ?? "").trim();
  if (Array.isArray(body.oauth_scopes)) {
    next.oauthScopes = body.oauth_scopes.map((s) => String(s ?? "").trim()).filter(Boolean);
  }
  if (body.custom_headers && typeof body.custom_headers === "object" && !Array.isArray(body.custom_headers)) {
    const cleanHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(body.custom_headers as Record<string, unknown>)) {
      const ck = k.trim();
      if (ck && !/[\r\n]/.test(ck) && !/[\r\n]/.test(String(v))) {
        cleanHeaders[ck] = String(v ?? "");
      }
    }
    next.headers = cleanHeaders;
  }
  return next;
}

export function hasConfiguredCredentials(
  authType: UpstreamAuthType,
  creds: StoredMarketplaceCredentials,
): boolean {
  if (authType === "none") return false;
  if (authType === "bearer" || authType === "api_key") return Boolean(creds.token?.trim());
  if (authType === "basic") return Boolean(creds.username || creds.password);
  if (authType === "oauth2") {
    return Boolean(creds.oauthAccessToken?.trim() || creds.token?.trim() || (creds.oauthClientId && creds.oauthClientSecret));
  }
  if (authType === "custom_headers") {
    return Boolean(creds.headers && Object.keys(creds.headers).length > 0);
  }
  return false;
}

export function buildMarketplaceSlug(rawName: string, rawSlug?: string): string {
  return normalizeGatewaySlug(rawSlug || rawName, `app-${Math.random().toString(36).slice(2, 6)}`);
}
