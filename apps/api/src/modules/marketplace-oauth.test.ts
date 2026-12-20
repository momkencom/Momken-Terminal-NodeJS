import assert from "node:assert/strict";
import test from "node:test";
import { encryptSecret, getEncryptionKey } from "../common/secretbox";
import {
  buildProviderAuthorizeUrl,
  consumeOutboundOAuthState,
  createOutboundOAuthState,
  generatePkcePair,
  isTokenExpiringSoon,
  normalizeProviderKind,
  normalizeScopes,
  parseCookieHeader,
  renderOAuthPopupCallbackHtml,
  resolveOAuthProviderCredentials,
  validateOAuthEndpointUrl,
} from "./marketplace-oauth";

test("outbound OAuth state is single-use, browser-bound by nonce cookie, and supports PKCE", () => {
  const { state, nonce, codeChallenge } = createOutboundOAuthState({
    userId: "user-1",
    appId: "mkt_github_mcp",
    gatewayId: "gw-1",
    label: "Work GitHub",
    usePkce: true,
  });

  assert.ok(state.length >= 32);
  assert.ok(nonce.length >= 32);
  assert.ok(codeChallenge && codeChallenge.length >= 40);

  // Wrong cookie nonce fails and consumes state (single-use defense)
  const wrong = consumeOutboundOAuthState(state, "bad-nonce");
  assert.equal(wrong, null);

  // Replay with original nonce fails because state was deleted on first check
  const replay = consumeOutboundOAuthState(state, nonce);
  assert.equal(replay, null);

  // Valid fresh state succeeds once
  const fresh = createOutboundOAuthState({
    userId: "user-2",
    appId: "mkt_linear_mcp",
    gatewayId: "gw-2",
    usePkce: true,
  });
  const ok = consumeOutboundOAuthState(fresh.state, fresh.nonce);
  assert.ok(ok);
  assert.equal(ok.userId, "user-2");
  assert.equal(ok.appId, "mkt_linear_mcp");
  assert.equal(ok.gatewayId, "gw-2");
  assert.ok(ok.codeVerifier.length >= 40);
  assert.equal(consumeOutboundOAuthState(fresh.state, fresh.nonce), null);
});

test("buildProviderAuthorizeUrl sets PKCE, scope delimiter, and rejects non-HTTPS URLs", () => {
  const pkce = generatePkcePair();
  const ghUrl = buildProviderAuthorizeUrl({
    authorizeUrl: "https://github.com/login/oauth/authorize",
    clientId: "gh_client_123",
    redirectUri: "https://app.example.com/api/v1/marketplace/oauth/callback",
    scopes: ["read:user", "repo"],
    state: "st_abc",
    providerKey: "github",
    codeChallenge: pkce.codeChallenge,
  });
  const parsedGh = new URL(ghUrl);
  assert.equal(parsedGh.searchParams.get("client_id"), "gh_client_123");
  assert.equal(parsedGh.searchParams.get("scope"), "read:user repo");
  assert.equal(parsedGh.searchParams.get("code_challenge_method"), "S256");
  assert.equal(parsedGh.searchParams.get("state"), "st_abc");

  const slackUrl = buildProviderAuthorizeUrl({
    authorizeUrl: "https://slack.com/oauth/v2/authorize",
    clientId: "sl_123",
    redirectUri: "https://app.example.com/api/v1/marketplace/oauth/callback",
    scopes: ["channels:read", "chat:write"],
    state: "st_sl",
    providerKey: "slack",
  });
  assert.equal(new URL(slackUrl).searchParams.get("scope"), "channels:read,chat:write");

  assert.throws(() => validateOAuthEndpointUrl("http://insecure.example.com/oauth"));
  assert.throws(() => validateOAuthEndpointUrl("https://user:pass@github.com/oauth"));
});

test("resolveOAuthProviderCredentials prefers encrypted DB creds and falls back to env vars", () => {
  const prevId = process.env.TESTPROV_CLIENT_ID;
  const prevSecret = process.env.TESTPROV_CLIENT_SECRET;
  try {
    process.env.TESTPROV_CLIENT_ID = "env_id";
    process.env.TESTPROV_CLIENT_SECRET = "env_secret";

    const envResolved = resolveOAuthProviderCredentials({
      providerKey: "testprov",
      providerKind: "oauth2",
      authorizeUrl: "https://example.com/auth",
      tokenUrl: "https://example.com/token",
      revokeUrl: "",
      userinfoUrl: "",
      clientId: "",
      clientSecretCiphertext: "",
      envPrefix: "TESTPROV",
      defaultScopes: ["read"],
      usePkce: true,
      enabled: true,
    });
    assert.equal(envResolved.configured, true);
    assert.equal(envResolved.source, "env");
    assert.equal(envResolved.clientId, "env_id");

    const dbResolved = resolveOAuthProviderCredentials({
      providerKey: "testprov",
      providerKind: "oauth2",
      authorizeUrl: "https://example.com/auth",
      tokenUrl: "https://example.com/token",
      revokeUrl: "",
      userinfoUrl: "",
      clientId: "db_id",
      clientSecretCiphertext: encryptSecret(getEncryptionKey(), "db_secret"),
      envPrefix: "TESTPROV",
      defaultScopes: ["read"],
      usePkce: true,
      enabled: true,
    });
    assert.equal(dbResolved.configured, true);
    assert.equal(dbResolved.source, "database");
    assert.equal(dbResolved.clientId, "db_id");
    assert.equal(dbResolved.clientSecret, "db_secret");
  } finally {
    if (prevId === undefined) delete process.env.TESTPROV_CLIENT_ID;
    else process.env.TESTPROV_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.TESTPROV_CLIENT_SECRET;
    else process.env.TESTPROV_CLIENT_SECRET = prevSecret;
  }
});

test("utility helpers normalize scopes, provider kind, cookies, token expiry, and safe callback HTML", () => {
  assert.deepEqual(normalizeScopes("read:user, repo  repo"), ["read:user", "repo"]);
  assert.equal(normalizeProviderKind("github-app"), "github_app");
  assert.equal(normalizeProviderKind("pkce"), "oauth2_pkce");
  assert.deepEqual(parseCookieHeader("a=1; mkt_oauth_nonce=hello%20world"), {
    a: "1",
    mkt_oauth_nonce: "hello world",
  });
  assert.equal(isTokenExpiringSoon(new Date(Date.now() + 30_000).toISOString()), true);
  assert.equal(isTokenExpiringSoon(new Date(Date.now() + 3600_000).toISOString()), false);

  const html = renderOAuthPopupCallbackHtml(true, {
    appId: "mkt_github_mcp",
    connectionId: "conn_1",
    account: "@octocat<script>",
  });
  assert.ok(html.includes("window.opener.postMessage(msg, window.location.origin)"));
  assert.ok(!html.includes("<script>alert"));
  assert.ok(html.includes("\\u003cscript>"));
});
