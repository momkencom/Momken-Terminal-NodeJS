import crypto from "node:crypto";
import { decryptSecret, getEncryptionKey } from "../common/secretbox";

export const MARKETPLACE_OAUTH_NONCE_COOKIE = "mkt_oauth_nonce";
export const MARKETPLACE_OAUTH_CALLBACK_PATH = "/api/v1/marketplace/oauth/callback";

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;

export type OAuthProviderKind = "oauth2" | "github_app" | "oauth2_pkce";

export interface OutboundOAuthStateRecord {
  nonceHash: string;
  userId: string;
  appId: string;
  gatewayId: string;
  label: string;
  codeVerifier: string;
  expiresAt: number;
}

const globalOAuthStore = globalThis as typeof globalThis & {
  __momkenMarketplaceOAuthStates?: Map<string, OutboundOAuthStateRecord>;
};

const pendingStates = (globalOAuthStore.__momkenMarketplaceOAuthStates ??= new Map());

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function getAppBaseUrl(): string {
  const raw = (process.env.APP_URL || "http://localhost:3000").trim();
  return raw.replace(/\/+$/, "");
}

export function getExpectedAppOrigin(): string {
  try {
    return new URL(getAppBaseUrl()).origin;
  } catch {
    return "http://localhost:3000";
  }
}

export function getMarketplaceOAuthRedirectUri(): string {
  return `${getAppBaseUrl()}${MARKETPLACE_OAUTH_CALLBACK_PATH}`;
}

export function isAllowedOAuthStartOrigin(originHeader: string | undefined): boolean {
  // Non-browser API callers (integration tests/curl) omit Origin; browsers always send Origin on POST.
  if (!originHeader) return true;
  if (process.env.APP_URL && process.env.APP_URL.trim()) {
    return originHeader === getExpectedAppOrigin();
  }
  try {
    const parsed = new URL(originHeader);
    return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || originHeader === getExpectedAppOrigin();
  } catch {
    return false;
  }
}

export function validateOAuthEndpointUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("OAuth endpoint URL is required");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid OAuth endpoint URL");
  }
  if (parsed.username || parsed.password) {
    throw new Error("OAuth endpoint URL must not include embedded credentials");
  }
  const allowLocal = process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS === "true";
  const isLocalHost = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (parsed.protocol === "https:") {
    return parsed.toString();
  }
  if (allowLocal && parsed.protocol === "http:" && isLocalHost) {
    return parsed.toString();
  }
  throw new Error("OAuth endpoint URL must use HTTPS");
}

export function normalizeProviderKind(raw: unknown): OAuthProviderKind {
  const val = String(raw ?? "oauth2").trim().toLowerCase();
  if (val === "github_app" || val === "github-app") return "github_app";
  if (val === "oauth2_pkce" || val === "pkce") return "oauth2_pkce";
  return "oauth2";
}

export function normalizeScopes(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .map((s) => String(s ?? "").trim())
          .filter((s) => s.length > 0 && s.length <= 80 && !/\s/.test(s)),
      ),
    ).slice(0, 30);
  }
  if (typeof raw === "string") {
    return Array.from(
      new Set(
        raw
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0 && s.length <= 80),
      ),
    ).slice(0, 30);
  }
  return [];
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(48).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function createOutboundOAuthState(input: {
  userId: string;
  appId: string;
  gatewayId: string;
  label?: string;
  usePkce: boolean;
}): { state: string; nonce: string; codeChallenge: string | null } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) {
      pendingStates.delete(key);
    }
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  const pkce = input.usePkce ? generatePkcePair() : null;

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    userId: input.userId,
    appId: input.appId,
    gatewayId: input.gatewayId,
    label: (input.label || "Primary account").trim().slice(0, 60) || "Primary account",
    codeVerifier: pkce?.codeVerifier ?? "",
    expiresAt: now + STATE_TTL_MS,
  });

  return {
    state,
    nonce,
    codeChallenge: pkce?.codeChallenge ?? null,
  };
}

export function consumeOutboundOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): OutboundOAuthStateRecord | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  // Single-use: always delete before checking expiry/nonce.
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  if (expectedBuf.length !== actualBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) return null;

  return entry;
}

export interface ProviderRowLike {
  providerKey: string;
  providerKind: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  userinfoUrl: string;
  clientId: string;
  clientSecretCiphertext: string;
  envPrefix: string;
  defaultScopes: string[];
  usePkce: boolean;
  enabled: boolean;
}

export interface ResolvedOAuthProviderCredentials {
  clientId: string;
  clientSecret: string;
  configured: boolean;
  source: "database" | "env" | "unconfigured";
}

export function resolveOAuthProviderCredentials(row: ProviderRowLike): ResolvedOAuthProviderCredentials {
  const dbClientId = (row.clientId || "").trim();
  let dbSecret = "";
  if (row.clientSecretCiphertext && row.clientSecretCiphertext.trim()) {
    try {
      dbSecret = decryptSecret(getEncryptionKey(), row.clientSecretCiphertext).trim();
    } catch {
      dbSecret = "";
    }
  }
  if (dbClientId && dbSecret) {
    return {
      clientId: dbClientId,
      clientSecret: dbSecret,
      configured: true,
      source: "database",
    };
  }

  const prefix = (row.envPrefix || "").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "");
  if (prefix) {
    const envClientId = (process.env[`${prefix}_CLIENT_ID`] || "").trim();
    const envClientSecret = (process.env[`${prefix}_CLIENT_SECRET`] || "").trim();
    if (envClientId && envClientSecret) {
      return {
        clientId: envClientId,
        clientSecret: envClientSecret,
        configured: true,
        source: "env",
      };
    }
  }

  // Support public PKCE-only providers where clientId is configured without secret
  if (row.usePkce && row.providerKind === "oauth2_pkce" && dbClientId) {
    return {
      clientId: dbClientId,
      clientSecret: "",
      configured: true,
      source: "database",
    };
  }

  return {
    clientId: dbClientId,
    clientSecret: "",
    configured: false,
    source: "unconfigured",
  };
}

export function buildProviderAuthorizeUrl(input: {
  authorizeUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  providerKey: string;
  codeChallenge?: string | null;
}): string {
  const safeBase = validateOAuthEndpointUrl(input.authorizeUrl);
  const url = new URL(safeBase);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", input.state);
  if (input.scopes.length > 0) {
    const sep = input.providerKey === "slack" ? "," : " ";
    url.searchParams.set("scope", input.scopes.join(sep));
  }
  if (input.codeChallenge) {
    url.searchParams.set("code_challenge", input.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.toString();
}

export function isTokenExpiringSoon(expiresAt: string | null | undefined, bufferMs = 120_000): boolean {
  if (!expiresAt) return false;
  const ts = Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return false;
  return ts - Date.now() <= bufferMs;
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(value);
      } catch {
        out[key] = value;
      }
    }
  }
  return out;
}

export function renderOAuthPopupCallbackHtml(
  success: boolean,
  details?: {
    appId?: string;
    connectionId?: string;
    account?: string;
    error?: string;
  },
): string {
  const payload = success
    ? {
        type: "OAUTH_AUTH_SUCCESS",
        appId: details?.appId ?? "",
        connectionId: details?.connectionId ?? "",
        account: details?.account ?? "",
      }
    : {
        type: "OAUTH_AUTH_ERROR",
        error: details?.error || "Authorization failed",
      };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const title = success ? "Connected" : "Connection Failed";
  const heading = success
    ? "Account connected successfully."
    : "Unable to complete authorization.";
  const bodyText = success
    ? "This window will close automatically and return you to Momken Marketplace."
    : "You can close this window and retry from Momken Marketplace.";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${title} — Momken</title>
    <style>
      body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;}
      .card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;max-width:400px;padding:24px;text-align:center;}
      h1{font-size:16px;margin:0 0 8px;font-weight:600;}
      p{font-size:13px;color:#475569;margin:0;line-height:1.5;}
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${heading}</h1>
      <p>${bodyText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          setTimeout(function () { window.close(); }, 150);
        } else {
          window.location.href = '/marketplace';
        }
      })();
    </script>
  </body>
</html>`;
}
