import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import type * as NestHandlerMod from "../src/nest-handler";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "momken-nest-api-test-"));
const dbPath = path.join(tmpDir, "test.sqlite");
const signingKeyPath = path.join(tmpDir, "privileged-ed25519.pem");
const signingKeyPair = crypto.generateKeyPairSync("ed25519");
fs.writeFileSync(signingKeyPath, signingKeyPair.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
fs.chmodSync(signingKeyPath, 0o600);
process.env.PRIVILEGED_SIGNING_KEY_ID = "test-ed25519-key";
process.env.PRIVILEGED_SIGNING_PRIVATE_KEY_FILE = signingKeyPath;
process.env.SQLITE_DB_PATH = dbPath;
process.env.CREDENTIAL_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.REGISTRATION_MODE = "open";

const TEST_ADMIN_EMAIL = "admin@example.com";
const TEST_ADMIN_PASSWORD = "InitialAdminPass#2026!";
const TEST_OPERATOR_EMAIL = "operator@example.com";
const TEST_OPERATOR_PASSWORD = "SuperStrongPassword#2026!";

let server: http.Server;
let baseUrl = "";
let sessionCookie = "";

async function apiFetch(
  routePath: string,
  init: RequestInit & { cookie?: string; redirect?: RequestRedirect } = {},
) {
  const headers = new Headers(init.headers);
  if (init.cookie !== undefined) {
    if (init.cookie) headers.set("cookie", init.cookie);
  } else if (sessionCookie) {
    headers.set("cookie", sessionCookie);
  }
  return fetch(`${baseUrl}${routePath}`, {
    ...init,
    headers,
    redirect: init.redirect ?? "manual",
  });
}

function extractSessionCookie(res: Response): string {
  for (const line of res.headers.getSetCookie()) {
    const match = line.match(/^(momken_session=[^;]+)/);
    if (match) return match[1];
  }
  return "";
}

async function loginAs(email: string, password: string): Promise<string> {
  const res = await apiFetch("/api/v1/auth/login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  const cookie = extractSessionCookie(res);
  assert.ok(cookie.startsWith("momken_session="));
  return cookie;
}

async function getAdminCookie(): Promise<string> {
  return loginAs(TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD);
}

async function getOperatorCookie(): Promise<string> {
  return loginAs(TEST_OPERATOR_EMAIL, TEST_OPERATOR_PASSWORD);
}

before(async () => {
  // @ts-expect-error Compiled JS output has declarations disabled
  const handlerMod = (await import("../dist/nest-handler.js")) as typeof NestHandlerMod;
  const app = await handlerMod.getNestExpressHandler();
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("healthz and v1 status respond cleanly", async () => {
  const h = await apiFetch("/healthz", { cookie: "" });
  assert.equal(h.status, 200);
  const hJson = (await h.json()) as { status: string; engine: string; database: string };
  assert.equal(hJson.status, "ok");
  assert.equal(hJson.engine, "nestjs");
  assert.equal(hJson.database, "sqlite");

  const v1 = await apiFetch("/api/v1", { cookie: "" });
  assert.equal(v1.status, 200);
  const v1Json = (await v1.json()) as { status: string; service: string; database: string };
  assert.equal(v1Json.status, "ok");
  assert.equal(v1Json.service, "momken-terminal-api");
  assert.equal(v1Json.database, "sqlite");

  const publicCfg = await apiFetch("/api/v1/public/config", { cookie: "" });
  assert.equal(publicCfg.status, 200);
  const publicCfgJson = (await publicCfg.json()) as {
    app_name: string;
    app_slug: string;
    app_url: string;
    agent_binary_name: string;
    registration_mode: string;
  };
  assert.equal(publicCfgJson.app_name, "Momken Terminal");
  assert.equal(publicCfgJson.app_slug, "momken-terminal");
  assert.equal(publicCfgJson.agent_binary_name, "momken-terminal-agent");
  assert.equal(publicCfgJson.registration_mode, "open");
  assert.ok(typeof publicCfgJson.app_url === "string" && publicCfgJson.app_url.length > 0);
});

test("first-run admin setup locks after completion, demo routes return 404, and registration/login work", async () => {
  const unauth = await apiFetch("/api/v1/auth/me", { cookie: "" });
  assert.equal(unauth.status, 401);

  // Clean DB requires initial admin setup
  const statusBefore = await apiFetch("/api/v1/auth/setup/status", { cookie: "" });
  assert.equal(statusBefore.status, 200);
  const statusBeforeJson = (await statusBefore.json()) as {
    setup_required: boolean;
    admin_exists: boolean;
  };
  assert.equal(statusBeforeJson.setup_required, true);
  assert.equal(statusBeforeJson.admin_exists, false);

  // Demo routes are completely removed
  const demoList = await apiFetch("/api/v1/auth/demo-accounts", { cookie: "" });
  assert.equal(demoList.status, 404);
  const demoPost = await apiFetch("/api/demo-login", { method: "POST", cookie: "" });
  assert.equal(demoPost.status, 404);

  // Registration is disabled until first admin is configured
  const regConfigBefore = await apiFetch("/api/v1/auth/registration", { cookie: "" });
  assert.equal(regConfigBefore.status, 200);
  const regConfigBeforeJson = (await regConfigBefore.json()) as {
    enabled: boolean;
    setup_required: boolean;
  };
  assert.equal(regConfigBeforeJson.enabled, false);
  assert.equal(regConfigBeforeJson.setup_required, true);

  const regBeforeSetup = await apiFetch("/api/v1/auth/register", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: TEST_OPERATOR_EMAIL,
      display_name: "Operator",
      password: TEST_OPERATOR_PASSWORD,
    }),
  });
  assert.equal(regBeforeSetup.status, 403);

  // Validation rejects weak password, mismatched confirmation, and invalid email
  const weakPw = await apiFetch("/api/v1/auth/setup", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: TEST_ADMIN_EMAIL,
      display_name: "Root Admin",
      password: "short",
      confirm_password: "short",
    }),
  });
  assert.equal(weakPw.status, 400);

  const mismatchPw = await apiFetch("/api/v1/auth/setup", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: TEST_ADMIN_EMAIL,
      display_name: "Root Admin",
      password: TEST_ADMIN_PASSWORD,
      confirm_password: "DifferentPassword#2026!",
    }),
  });
  assert.equal(mismatchPw.status, 400);

  const badEmail = await apiFetch("/api/v1/auth/setup", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "not-an-email",
      display_name: "Root Admin",
      password: TEST_ADMIN_PASSWORD,
      confirm_password: TEST_ADMIN_PASSWORD,
    }),
  });
  assert.equal(badEmail.status, 400);

  // First setup succeeds and signs in as admin
  const setupRes = await apiFetch("/api/v1/auth/setup", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: TEST_ADMIN_EMAIL,
      display_name: "Workspace Admin",
      password: TEST_ADMIN_PASSWORD,
      confirm_password: TEST_ADMIN_PASSWORD,
    }),
  });
  assert.equal(setupRes.status, 201);
  const setupJson = (await setupRes.json()) as {
    email: string;
    role: string;
    authenticated: boolean;
  };
  assert.equal(setupJson.email, TEST_ADMIN_EMAIL);
  assert.equal(setupJson.role, "admin");
  assert.equal(setupJson.authenticated, true);
  sessionCookie = extractSessionCookie(setupRes);
  assert.ok(sessionCookie.startsWith("momken_session="));

  // Setup status is now locked and repeat setup returns 409
  const statusAfter = await apiFetch("/api/v1/auth/setup/status", { cookie: "" });
  assert.equal(statusAfter.status, 200);
  const statusAfterJson = (await statusAfter.json()) as {
    setup_required: boolean;
    admin_exists: boolean;
  };
  assert.equal(statusAfterJson.setup_required, false);
  assert.equal(statusAfterJson.admin_exists, true);

  const repeatSetup = await apiFetch("/api/v1/auth/setup", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "attacker@example.com",
      display_name: "Attacker",
      password: "AttackerPassword#2026!",
      confirm_password: "AttackerPassword#2026!",
    }),
  });
  assert.equal(repeatSetup.status, 409);

  // Login & /me work for the created admin
  const adminCookie = await getAdminCookie();
  const me = await apiFetch("/api/v1/auth/me", { cookie: adminCookie });
  assert.equal(me.status, 200);
  const meJson = (await me.json()) as { email: string; role: string; authenticated: boolean };
  assert.equal(meJson.authenticated, true);
  assert.equal(meJson.email, TEST_ADMIN_EMAIL);
  assert.equal(meJson.role, "admin");

  // Unset REGISTRATION_MODE defaults to closed after initial setup
  const prevRegMode = process.env.REGISTRATION_MODE;
  delete process.env.REGISTRATION_MODE;
  try {
    const defaultConfigRes = await apiFetch("/api/v1/auth/registration", { cookie: "" });
    assert.equal(defaultConfigRes.status, 200);
    const defaultConfig = (await defaultConfigRes.json()) as {
      mode: string;
      enabled: boolean;
      setup_required: boolean;
    };
    assert.equal(defaultConfig.mode, "closed");
    assert.equal(defaultConfig.enabled, false);
    assert.equal(defaultConfig.setup_required, false);

    const closedRegRes = await apiFetch("/api/v1/auth/register", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "blocked-by-default@example.com",
        display_name: "Blocked User",
        password: TEST_OPERATOR_PASSWORD,
      }),
    });
    assert.equal(closedRegRes.status, 403);
  } finally {
    process.env.REGISTRATION_MODE = prevRegMode;
  }

  // Standard registration works when REGISTRATION_MODE=open
  const reg = await apiFetch("/api/v1/auth/register", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: TEST_OPERATOR_EMAIL,
      display_name: "Operator",
      password: TEST_OPERATOR_PASSWORD,
    }),
  });
  assert.equal(reg.status, 201);
  const opCookie = extractSessionCookie(reg);
  assert.ok(opCookie.startsWith("momken_session="));

  const dup = await apiFetch("/api/v1/auth/register", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: TEST_OPERATOR_EMAIL,
      password: TEST_OPERATOR_PASSWORD,
    }),
  });
  assert.equal(dup.status, 409);
});

test("removed SSH host creation, host-key, diagnostics, and ssh-config endpoints return 404", async () => {
  const createRes = await apiFetch("/api/v1/hosts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "legacy-ssh",
      hostname: "10.10.0.10",
      port: 22,
      username: "ops",
      auth_type: "password",
      credential: "legacy-password-123",
    }),
  });
  assert.equal(createRes.status, 404);

  const parseRes = await apiFetch("/api/v1/ssh-config/parse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ config: "Host prod-web\n  HostName 192.0.2.50\n" }),
  });
  assert.equal(parseRes.status, 404);

  const exportRes = await apiFetch("/api/v1/ssh-config/export");
  assert.equal(exportRes.status, 404);

  const hostKeyRes = await apiFetch("/api/v1/hosts/any-id/host-key");
  assert.equal(hostKeyRes.status, 404);

  const diagRes = await apiFetch("/api/v1/hosts/any-id/diagnostics");
  assert.equal(diagRes.status, 404);

  const secEventsRes = await apiFetch("/api/v1/hosts/any-id/security-events");
  assert.equal(secEventsRes.status, 404);

  const dockerRes = await apiFetch("/api/v1/hosts/any-id/docker/action", { method: "POST" });
  assert.equal(dockerRes.status, 404);

  const procRes = await apiFetch("/api/v1/hosts/any-id/processes");
  assert.equal(procRes.status, 404);

  const sysRes = await apiFetch("/api/v1/hosts/any-id/systemd");
  assert.equal(sysRes.status, 404);

  const nginxRes = await apiFetch("/api/v1/hosts/any-id/nginx");
  assert.equal(nginxRes.status, 404);

  const coolifyRes = await apiFetch("/api/v1/hosts/any-id/coolify");
  assert.equal(coolifyRes.status, 404);

  const proxyRes = await apiFetch("/api/v1/hosts/any-id/proxy-hub/discovery");
  assert.equal(proxyRes.status, 404);
});

test("SSH key vault endpoints are removed (404), and secrets vault encrypts values", async () => {
  const keyRes = await apiFetch("/api/v1/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "ci-ed25519" }),
  });
  assert.equal(keyRes.status, 404);

  const listKeysRes = await apiFetch("/api/v1/keys");
  assert.equal(listKeysRes.status, 404);

  const secRes = await apiFetch("/api/v1/secrets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "STRIPE_TEST_SECRET",
      value: "sk_test_supersecret_value_12345",
      scope: "global",
      type: "api_key",
    }),
  });
  assert.equal(secRes.status, 201);
  const secJson = (await secRes.json()) as Record<string, unknown>;
  assert.equal(secJson.has_value, true);
  assert.equal("value" in secJson, false);
  assert.equal("ciphertext" in secJson, false);

  const rotRes = await apiFetch(`/api/v1/secrets/${secJson.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ value: "sk_test_rotated_value_67890" }),
  });
  assert.equal(rotRes.status, 200);
  const rotJson = (await rotRes.json()) as { version: number };
  assert.equal(rotJson.version, 2);
});

test("agent enrollment pairs outbound agent to existing host and authenticates heartbeats", async () => {
  const initialEnrollCreate = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "edge-agent-seed" }),
  });
  assert.equal(initialEnrollCreate.status, 201);
  const { code: initialCode } = (await initialEnrollCreate.json()) as { code: string };
  const initialRegister = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: initialCode,
      name: "edge-agent-seed",
      hostname: "edge-seed.internal",
      version: "0.3.0",
    }),
  });
  assert.equal(initialRegister.status, 200);
  const { host_id: targetHostId } = (await initialRegister.json()) as { host_id: string };

  const enrollCreate = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ host_id: targetHostId }),
  });
  assert.equal(enrollCreate.status, 201);
  const { code } = (await enrollCreate.json()) as { code: string };
  assert.ok(code);

  const register = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code,
      name: "edge-agent-01",
      hostname: "edge-01.internal",
      version: "0.3.0",
    }),
  });
  assert.equal(register.status, 200);
  const regJson = (await register.json()) as { host_id: string; token: string };
  assert.equal(regJson.host_id, targetHostId);
  assert.ok(regJson.token);

  const poll = await apiFetch("/agent/v1/next", {
    method: "GET",
    cookie: "",
    headers: {
      Authorization: `Bearer ${regJson.token}`,
    },
  });
  assert.equal(poll.status, 200);
});

test("standalone Connector Agent enrollment adds a new device without SSH", async () => {
  const badRes = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "   " }),
  });
  assert.equal(badRes.status, 400);

  const enrollCreate = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "connector-node-01" }),
  });
  assert.equal(enrollCreate.status, 201);
  const { code, name, host_id } = (await enrollCreate.json()) as {
    code: string;
    name: string;
    host_id?: string;
  };
  assert.ok(code);
  assert.equal(name, "connector-node-01");
  assert.equal(host_id, undefined);

  const register = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code,
      hostname: "node-01.internal",
      version: "0.3.1",
    }),
  });
  assert.equal(register.status, 200);
  const regJson = (await register.json()) as { host_id: string; token: string };
  assert.ok(regJson.host_id);
  assert.ok(regJson.token);

  const hostsRes = await apiFetch("/api/v1/hosts");
  const hosts = (await hostsRes.json()) as Array<{
    id: string;
    name: string;
    hostname: string;
    connection_type: string;
    auth_type: string;
  }>;
  const created = hosts.find((h) => h.id === regJson.host_id);
  assert.ok(created);
  assert.equal(created.name, "connector-node-01");
  assert.equal(created.hostname, "node-01.internal");
  assert.equal(created.connection_type, "agent");
  assert.equal(created.auth_type, "agent");

  // Enrollment codes are one-time credentials: replay and unknown codes are rejected.
  const replay = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  assert.equal(replay.status, 401);

  const unknown = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: "mtenroll_not-a-real-code" }),
  });
  assert.equal(unknown.status, 401);
});

test("agent enrollment code can only be claimed by one concurrent request", async () => {
  const create = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "connector-concurrency-01" }),
  });
  assert.equal(create.status, 201);
  const { code } = (await create.json()) as { code: string };

  const attempts = await Promise.all(
    Array.from({ length: 2 }, () =>
      apiFetch("/agent/v1/enroll", {
        method: "POST",
        cookie: "",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          hostname: "concurrency-01.internal",
          version: "0.3.1",
        }),
      }),
    ),
  );

  assert.deepEqual(
    attempts.map((response) => response.status).sort((a, b) => a - b),
    [200, 401],
  );
});

test("MCP tokens, /mcp JSON-RPC 2.0 scope checks, approvals, privileged envelopes, OAuth PKCE, and local MCP", async () => {
  const listHosts = await apiFetch("/api/v1/hosts");
  const hostsArr = (await listHosts.json()) as Array<{ id: string }>;
  const targetHostId = hostsArr[0].id;

  // Create read-only MCP token
  const tokRes = await apiFetch("/api/v1/mcp/tokens", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "readonly-agent",
      scopes: ["read"],
      host_ids: [targetHostId],
    }),
  });
  assert.equal(tokRes.status, 201);
  const { token: readToken } = (await tokRes.json()) as { token: string };

  // Unauthenticated /mcp returns 401 with WWW-Authenticate
  const unauthMcp = await apiFetch("/mcp", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
  });
  assert.equal(unauthMcp.status, 401);
  assert.ok(unauthMcp.headers.get("www-authenticate")?.includes("Bearer"));

  // initialize + tools/list + list_devices
  const initRes = await apiFetch("/mcp", {
    method: "POST",
    cookie: "",
    headers: {
      Authorization: `Bearer ${readToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25" },
    }),
  });
  assert.equal(initRes.status, 200);
  const mcpSessionId = initRes.headers.get("mcp-session-id") ?? "";
  assert.ok(mcpSessionId);

  const toolsRes = await apiFetch("/mcp", {
    method: "POST",
    cookie: "",
    headers: {
      Authorization: `Bearer ${readToken}`,
      "MCP-Session-Id": mcpSessionId,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  });
  assert.equal(toolsRes.status, 200);
  const toolsJson = (await toolsRes.json()) as { result: { tools: Array<{ name: string }> } };
  assert.ok(toolsJson.result.tools.length >= 35);
  assert.ok(toolsJson.result.tools.some((t) => t.name === "list_devices"));

  const callList = await apiFetch("/mcp", {
    method: "POST",
    cookie: "",
    headers: {
      Authorization: `Bearer ${readToken}`,
      "MCP-Session-Id": mcpSessionId,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_devices", arguments: {} },
    }),
  });
  assert.equal(callList.status, 200);
  const callListJson = (await callList.json()) as {
    result: { content: Array<{ text: string }>; structuredContent: { items: unknown[] } };
  };
  assert.equal(callListJson.result.structuredContent.items.length, 1);
  assert.equal((JSON.parse(callListJson.result.content[0].text) as unknown[]).length, 1);

  // Scope check failure for exec tool
  const callExec = await apiFetch("/mcp", {
    method: "POST",
    cookie: "",
    headers: {
      Authorization: `Bearer ${readToken}`,
      "MCP-Session-Id": mcpSessionId,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "run_command", arguments: { host_id: targetHostId, command: "uptime" } },
    }),
  });
  assert.equal(callExec.status, 200);
  const callExecJson = (await callExec.json()) as { result: { isError: boolean } };
  assert.equal(callExecJson.result.isError, true);

  // Privileged Policy + Ed25519 Signed Envelope
  const execTokRes = await apiFetch("/api/v1/mcp/tokens", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "exec-agent",
      scopes: ["read", "write", "exec"],
      host_ids: [targetHostId],
    }),
  });
  const execTokJson = (await execTokRes.json()) as { item: { id: string } };

  const putPolicy = await apiFetch(`/api/v1/hosts/${targetHostId}/privileged-policy`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      enabled: true,
      read_only_enabled: true,
      allowed_operations: ["agent.config.update"],
    }),
  });
  assert.equal(putPolicy.status, 200);
  const policyData = (await putPolicy.json()) as { signing_public_key_base64: string };

  const reqApproval = await apiFetch(`/api/v1/hosts/${targetHostId}/privileged-approvals`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actor_id: execTokJson.item.id,
      operation: "agent.config.update",
      arguments: { field: "server_url", value: "https://example.momken.dev" },
    }),
  });
  assert.equal(reqApproval.status, 201);
  const approval = (await reqApproval.json()) as { id: string };

  const approveRes = await apiFetch(`/api/v1/mcp/approvals/${approval.id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision: "approved", note: "Verified maintenance" }),
  });
  assert.equal(approveRes.status, 200);

  const envRes = await apiFetch(
    `/api/v1/hosts/${targetHostId}/privileged-approvals/${approval.id}/envelope`,
    { method: "POST" },
  );
  assert.ok(envRes.status === 200 || envRes.status === 201);
  const envPayload = (await envRes.json()) as {
    envelope: Record<string, unknown> & { signature: string };
  };
  const { signature, ...unsigned } = envPayload.envelope;
  const pubRaw = Buffer.from(policyData.signing_public_key_base64, "base64");
  const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
  const pubKey = crypto.createPublicKey({
    key: Buffer.concat([spkiPrefix, pubRaw]),
    format: "der",
    type: "spki",
  });
  assert.equal(
    crypto.verify(
      null,
      Buffer.from(JSON.stringify(unsigned), "utf8"),
      pubKey,
      Buffer.from(signature, "base64url"),
    ),
    true,
  );

  // OAuth 2.1 DCR + PKCE + refresh token reuse revocation
  const dcrRes = await apiFetch("/oauth/register", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Test Client",
      redirect_uris: ["http://127.0.0.1:49999/callback"],
    }),
  });
  assert.equal(dcrRes.status, 201);
  const { client_id } = (await dcrRes.json()) as { client_id: string };

  const verifier = "pkce-verifier-string-with-at-least-43-characters-012345";
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");

  const authPost = await apiFetch("/oauth/authorize", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id,
      redirect_uri: "http://127.0.0.1:49999/callback",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "xyz",
      scope: "read",
      decision: "approve",
      host_ids: targetHostId,
    }).toString(),
  });
  assert.equal(authPost.status, 302);
  const loc = new URL(authPost.headers.get("location")!);
  const authCode = loc.searchParams.get("code")!;
  assert.ok(authCode);

  const tokenEx = await apiFetch("/oauth/token", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id,
      code: authCode,
      redirect_uri: "http://127.0.0.1:49999/callback",
      code_verifier: verifier,
    }),
  });
  assert.equal(tokenEx.status, 200);
  const tokens = (await tokenEx.json()) as { access_token: string; refresh_token: string };
  assert.ok(tokens.access_token && tokens.refresh_token);

  const refreshed = await apiFetch("/oauth/token", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      client_id,
      refresh_token: tokens.refresh_token,
    }),
  });
  assert.equal(refreshed.status, 200);

  // Replaying old refresh token triggers reuse detection & family revocation
  const replay = await apiFetch("/oauth/token", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      client_id,
      refresh_token: tokens.refresh_token,
    }),
  });
  assert.equal(replay.status, 400);

  // Local MCP server CRUD
  const lmcpRes = await apiFetch("/api/v1/mcp/local-servers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "fs-helper",
      target: "terminal_host",
      command: "echo",
      args: ["ok"],
      approval_required: true,
    }),
  });
  assert.equal(lmcpRes.status, 201);
});

test("demo account endpoints remain disabled and removed security-events endpoint returns 404", async () => {
  const demoListRes = await apiFetch("/api/v1/auth/demo-accounts", { cookie: "" });
  assert.equal(demoListRes.status, 404);

  const demoLoginRes = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "admin" }),
  });
  assert.equal(demoLoginRes.status, 404);

  const opCookie = await getOperatorCookie();
  const opMe = await apiFetch("/api/v1/auth/me", { cookie: opCookie });
  assert.equal(opMe.status, 200);
  const opUser = (await opMe.json()) as { email: string; role: string };
  assert.equal(opUser.email, TEST_OPERATOR_EMAIL);
  assert.equal(opUser.role, "user");

  const keyHistory = await apiFetch("/api/v1/hosts/nonexistent/security-events", {
    cookie: opCookie,
  });
  assert.equal(keyHistory.status, 404);
});

test("parseSystemMetrics supports optional cpu_percent and validates range", async () => {
  // @ts-expect-error Compiled JS output has declarations disabled
  const { parseSystemMetrics } = (await import("../dist/modules/monitoring.service.js")) as typeof import("../src/modules/monitoring.service");
  const baseLines = [
    "hostname=node-01",
    "os=Ubuntu 24.04",
    "kernel=6.8.0",
    "uptime_seconds=3600",
    "load_1m=0.45",
    "load_5m=0.38",
    "load_15m=0.29",
    "memory_total_bytes=8589934592",
    "memory_available_bytes=4294967296",
    "disk_total_bytes=107374182400",
    "disk_used_bytes=21474836480",
    "disk_available_bytes=85899345920",
  ];

  const withoutCpu = parseSystemMetrics(baseLines.join("\n"));
  assert.equal(withoutCpu.cpu_percent, undefined);

  const withCpu = parseSystemMetrics([...baseLines, "cpu_percent=37.4"].join("\n"));
  assert.equal(withCpu.cpu_percent, 37.4);

  assert.throws(() => parseSystemMetrics([...baseLines, "cpu_percent=125"].join("\n")));
});

test("devicePowerCommand validates power action and removed custom service endpoints return 404", async () => {
  // @ts-expect-error Compiled JS output has declarations disabled
  const mod = (await import("../dist/modules/monitoring.service.js")) as typeof import("../src/modules/monitoring.service");

  assert.equal(mod.devicePowerCommand("reboot"), "systemctl reboot --no-wall || reboot");
  assert.throws(() => mod.devicePowerCommand("shutdown"));

  const cookie = await getAdminCookie();

  const dockerRes = await apiFetch("/api/v1/hosts/dummy-host/docker/action", { method: "POST", cookie });
  assert.equal(dockerRes.status, 404);

  const procRes = await apiFetch("/api/v1/hosts/dummy-host/processes", { cookie });
  assert.equal(procRes.status, 404);

  const sysRes = await apiFetch("/api/v1/hosts/dummy-host/systemd", { cookie });
  assert.equal(sysRes.status, 404);

  const nginxRes = await apiFetch("/api/v1/hosts/dummy-host/nginx", { cookie });
  assert.equal(nginxRes.status, 404);

  const coolifyRes = await apiFetch("/api/v1/hosts/dummy-host/coolify", { cookie });
  assert.equal(coolifyRes.status, 404);
});

test("webhooks API handles endpoint creation, secret masking, SSRF blocking, test dispatch, deliveries, and deletion", async () => {
  const cookie = await getAdminCookie();
  assert.ok(cookie);

  // 0. Reject private / loopback / metadata SSRF targets
  for (const blockedUrl of [
    "http://127.0.0.1:8080/hook",
    "http://localhost/hook",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5/hook",
    "http://192.168.1.1/hook",
    "http://[::1]:3000/hook",
    "https://user:pass@example.com/hook",
  ]) {
    const blockedRes = await apiFetch("/api/v1/webhooks", {
      method: "POST",
      cookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: blockedUrl }),
    });
    assert.equal(blockedRes.status, 400, `Expected 400 for ${blockedUrl}`);
  }

  // 1. Create webhook (secret returned once)
  const createRes = await apiFetch("/api/v1/webhooks", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: "https://httpbin.org/post",
      description: "DevOps Alert Channel",
      events: ["alert.cpu", "alert.memory", "alert.disk"],
    }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as {
    id: string;
    url: string;
    secret: string;
    secret_configured: boolean;
    secret_preview: string;
  };
  assert.ok(created.id);
  assert.equal(created.url, "https://httpbin.org/post");
  assert.ok(created.secret.startsWith("whsec_"));
  assert.equal(created.secret_configured, true);
  assert.ok(created.secret_preview.includes("••••"));

  // 2. List webhooks (raw secret must NEVER be returned)
  const listRes = await apiFetch("/api/v1/webhooks", { cookie });
  assert.equal(listRes.status, 200);
  const list = (await listRes.json()) as Array<{
    id: string;
    secret?: string;
    secret_configured: boolean;
    secret_preview: string;
  }>;
  const listed = list.find((w) => w.id === created.id);
  assert.ok(listed);
  assert.equal(listed.secret, undefined);
  assert.equal(listed.secret_configured, true);
  assert.ok(listed.secret_preview.includes("••••"));

  // 2b. Single GET also masks secret
  const getRes = await apiFetch(`/api/v1/webhooks/${created.id}`, { cookie });
  assert.equal(getRes.status, 200);
  const single = (await getRes.json()) as { secret?: string; secret_configured: boolean };
  assert.equal(single.secret, undefined);
  assert.equal(single.secret_configured, true);

  // 3. Update webhook (also rejects private URLs and keeps secret masked)
  const badUpdate = await apiFetch(`/api/v1/webhooks/${created.id}`, {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "http://127.0.0.1/evil" }),
  });
  assert.equal(badUpdate.status, 400);

  const updateRes = await apiFetch(`/api/v1/webhooks/${created.id}`, {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      description: "Updated Alert Channel",
      enabled: false,
    }),
  });
  assert.equal(updateRes.status, 200);
  const updated = (await updateRes.json()) as { description: string; enabled: boolean; secret?: string };
  assert.equal(updated.description, "Updated Alert Channel");
  assert.equal(updated.enabled, false);
  assert.equal(updated.secret, undefined);

  // 4. Test delivery
  const testRes = await apiFetch(`/api/v1/webhooks/${created.id}/test`, {
    method: "POST",
    cookie,
  });
  assert.equal(testRes.status, 200);
  const testJson = (await testRes.json()) as { delivery_id: string; status: string };
  assert.ok(testJson.delivery_id);

  // 5. Deliveries log
  const delivRes = await apiFetch(`/api/v1/webhooks/${created.id}/deliveries`, { cookie });
  assert.equal(delivRes.status, 200);
  const deliveries = (await delivRes.json()) as Array<{ id: string; event: string }>;
  assert.ok(deliveries.length >= 1);
  assert.equal(deliveries[0].event, "alert.test");

  // 6. Delete webhook
  const delRes = await apiFetch(`/api/v1/webhooks/${created.id}`, {
    method: "DELETE",
    cookie,
  });
  assert.equal(delRes.status, 200);

  const getDeleted = await apiFetch(`/api/v1/webhooks/${created.id}`, { cookie });
  assert.equal(getDeleted.status, 404);
});

test("alert thresholds API supports global defaults, validation, per-device overrides, and reset", async () => {
  const cookie = await getAdminCookie();

  // Reject out-of-range thresholds
  const badRes = await apiFetch("/api/v1/settings/alert-thresholds", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cpu_percent: 150 }),
  });
  assert.equal(badRes.status, 400);

  const badLoad = await apiFetch("/api/v1/settings/alert-thresholds", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ load_1m: 0 }),
  });
  assert.equal(badLoad.status, 400);

  // Set global defaults
  const globalPut = await apiFetch("/api/v1/settings/alert-thresholds", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cpu_percent: 78, memory_percent: 80, disk_percent: 90, load_1m: 3.5 }),
  });
  assert.equal(globalPut.status, 200);
  const globalJson = (await globalPut.json()) as {
    effective: { cpu_percent: number; memory_percent: number; disk_percent: number; load_1m: number };
  };
  assert.deepEqual(globalJson.effective, {
    cpu_percent: 78,
    memory_percent: 80,
    disk_percent: 90,
    load_1m: 3.5,
  });

  // Override a single field on a host and confirm precedence
  const hostsRes = await apiFetch("/api/v1/hosts", { cookie });
  const hostsList = (await hostsRes.json()) as Array<{ id: string }>;
  assert.ok(hostsList.length >= 1);
  const hostId = hostsList[0].id;

  const hostPut = await apiFetch(`/api/v1/hosts/${hostId}/alert-thresholds`, {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cpu_percent: 62 }),
  });
  assert.equal(hostPut.status, 200);
  const hostJson = (await hostPut.json()) as {
    effective: { cpu_percent: number; memory_percent: number; disk_percent: number; load_1m: number };
  };
  assert.deepEqual(hostJson.effective, {
    cpu_percent: 62,
    memory_percent: 80,
    disk_percent: 90,
    load_1m: 3.5,
  });

  // Reset host override reverts to global defaults
  const resetRes = await apiFetch(`/api/v1/hosts/${hostId}/alert-thresholds`, {
    method: "DELETE",
    cookie,
  });
  assert.equal(resetRes.status, 200);
  const resetJson = (await resetRes.json()) as { effective: { cpu_percent: number } };
  assert.equal(resetJson.effective.cpu_percent, 78);
});

test("proxy hub endpoints return 404 as custom proxy-hub services are removed", async () => {
  const cookie = await getAdminCookie();

  const deployRes = await apiFetch("/api/v1/hosts/dummy-host/proxy-hub/deploy", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domain: "app.example.com", port: 3000 }),
  });
  assert.equal(deployRes.status, 404);

  const discoveryRes = await apiFetch("/api/v1/hosts/dummy-host/proxy-hub/discovery", { cookie });
  assert.equal(discoveryRes.status, 404);
});

test("unified audit endpoint filters results and omits sensitive fields", async () => {
  const cookie = await getAdminCookie();

  const res = await apiFetch("/api/v1/audit?limit=100", { cookie });
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    items: Array<{ id: string; category: string; action: string; details: Record<string, unknown> }>;
    total: number;
    categories: string[];
  };
  assert.ok(Array.isArray(body.items));
  assert.ok(body.total >= 1);
  assert.ok(body.categories.includes("settings"));

  // Filter by settings category (created by alert thresholds test above)
  const settingsRes = await apiFetch("/api/v1/audit?category=settings", { cookie });
  assert.equal(settingsRes.status, 200);
  const settingsBody = (await settingsRes.json()) as {
    items: Array<{ category: string; action: string }>;
  };
  assert.ok(settingsBody.items.every((item) => item.category === "settings"));
  assert.ok(settingsBody.items.some((item) => item.action === "alert_thresholds.global_updated"));
});

test("host folders CRUD and host organization normalize tags and enforce ownership", async () => {
  const adminCookie = await getAdminCookie();
  const operatorCookie = await getOperatorCookie();

  // Create folder
  const createRes = await apiFetch("/api/v1/host-folders", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Production EU" }),
  });
  assert.equal(createRes.status, 201);
  const folder = (await createRes.json()) as { id: string; name: string };
  assert.equal(folder.name, "Production EU");

  // Duplicate name rejected (case-insensitive)
  const dupRes = await apiFetch("/api/v1/host-folders", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "production eu" }),
  });
  assert.equal(dupRes.status, 400);

  // Rename folder
  const renameRes = await apiFetch(`/api/v1/host-folders/${folder.id}`, {
    method: "PUT",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Prod Europe" }),
  });
  assert.equal(renameRes.status, 200);
  const renamed = (await renameRes.json()) as { name: string };
  assert.equal(renamed.name, "Prod Europe");

  // Enroll an admin host and an operator host for ownership testing
  const adminEnrollCodeRes = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "admin-folder-node" }),
  });
  assert.equal(adminEnrollCodeRes.status, 201);
  const adminEnrollCode = (await adminEnrollCodeRes.json()) as { code: string };
  const adminEnrollRes = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: adminEnrollCode.code, version: "0.4.2", hostname: "admin-folder.internal" }),
  });
  assert.equal(adminEnrollRes.status, 200);
  const adminEnrolled = (await adminEnrollRes.json()) as { host_id: string };
  const hostId = adminEnrolled.host_id;

  const opEnrollCodeRes = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    cookie: operatorCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "op-folder-node" }),
  });
  assert.equal(opEnrollCodeRes.status, 201);
  const opEnrollCode = (await opEnrollCodeRes.json()) as { code: string };
  const opEnrollRes = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: opEnrollCode.code, version: "0.4.2", hostname: "op-folder.internal" }),
  });
  assert.equal(opEnrollRes.status, 200);
  const opEnrolled = (await opEnrollRes.json()) as { host_id: string };

  const orgRes = await apiFetch(`/api/v1/hosts/${hostId}/organization`, {
    method: "PUT",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      folder_id: folder.id,
      tags: [" Prod ", "prod", "EU West", "", "Docker"],
    }),
  });
  assert.equal(orgRes.status, 200);
  const organized = (await orgRes.json()) as { folder_id: string | null; tags: string[] };
  assert.equal(organized.folder_id, folder.id);
  assert.deepEqual(organized.tags, ["prod", "eu-west", "docker"]);

  // Cross-user folder assignment rejected
  const crossRes = await apiFetch(`/api/v1/hosts/${opEnrolled.host_id}/organization`, {
    method: "PUT",
    cookie: operatorCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folder_id: folder.id }),
  });
  assert.equal(crossRes.status, 400);

  // Delete folder unassigns host cleanly
  const delRes = await apiFetch(`/api/v1/host-folders/${folder.id}`, {
    method: "DELETE",
    cookie: adminCookie,
  });
  assert.equal(delRes.status, 200);

  const afterHostsRes = await apiFetch("/api/v1/hosts", { cookie: adminCookie });
  const afterHosts = (await afterHostsRes.json()) as Array<{ id: string; folder_id: string | null }>;
  const afterHost = afterHosts.find((h) => h.id === hostId);
  assert.ok(afterHost);
  assert.equal(afterHost.folder_id, null);

  await apiFetch(`/api/v1/agents/${hostId}`, { method: "DELETE", cookie: adminCookie });
  await apiFetch(`/api/v1/agents/${opEnrolled.host_id}`, { method: "DELETE", cookie: operatorCookie });
});

test("job templates CRUD and batch job validation enforce safety and ownership", async () => {
  const cookie = await getAdminCookie();

  // Reject empty or NUL-byte command
  const emptyRes = await apiFetch("/api/v1/job-templates", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Empty", command: "   " }),
  });
  assert.equal(emptyRes.status, 400);

  const nulRes = await apiFetch("/api/v1/job-templates", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Bad", command: "ls\0rm" }),
  });
  assert.equal(nulRes.status, 400);

  // Create template
  const createRes = await apiFetch("/api/v1/job-templates", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Disk Check",
      description: "Check mount usage",
      command: "df -h",
      tags: ["Health", "health", "Disk Usage"],
      default_environment: "production",
    }),
  });
  assert.equal(createRes.status, 201);
  const tpl = (await createRes.json()) as {
    id: string;
    name: string;
    tags: string[];
    default_environment: string;
  };
  assert.deepEqual(tpl.tags, ["health", "disk-usage"]);
  assert.equal(tpl.default_environment, "production");

  // Update template
  const updateRes = await apiFetch(`/api/v1/job-templates/${tpl.id}`, {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Disk & Memory Check",
      description: "Updated",
      command: "df -h && free -m",
      tags: ["ops"],
      default_environment: "staging",
    }),
  });
  assert.equal(updateRes.status, 200);
  const updated = (await updateRes.json()) as { name: string; tags: string[]; default_environment: string };
  assert.equal(updated.name, "Disk & Memory Check");
  assert.deepEqual(updated.tags, ["ops"]);
  assert.equal(updated.default_environment, "staging");

  // Batch jobs validation: empty, >20 hosts, unknown host
  const batchEmpty = await apiFetch("/api/v1/jobs/batch", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ host_ids: [], command: "uptime" }),
  });
  assert.equal(batchEmpty.status, 400);

  const batchTooMany = await apiFetch("/api/v1/jobs/batch", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      host_ids: Array.from({ length: 21 }, (_, i) => `host-${i}`),
      command: "uptime",
    }),
  });
  assert.equal(batchTooMany.status, 400);

  const batchUnknown = await apiFetch("/api/v1/jobs/batch", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ host_ids: ["nonexistent-host-id"], command: "uptime" }),
  });
  assert.equal(batchUnknown.status, 404);

  // Delete template
  const delRes = await apiFetch(`/api/v1/job-templates/${tpl.id}`, {
    method: "DELETE",
    cookie,
  });
  assert.equal(delRes.status, 200);
});

test("Agent lifecycle: pending list/revoke, folder+tags enrollment, token rotation, and fleet overview", async () => {
  const cookie = await getAdminCookie();

  // Create a folder for enrollment assignment
  const folderRes = await apiFetch("/api/v1/host-folders", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Edge-Fleet" }),
  });
  assert.equal(folderRes.status, 201);
  const folder = (await folderRes.json()) as { id: string; name: string };

  // Create pending enrollment that will be revoked
  const revokableRes = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "revokable-node", folder_id: folder.id, tags: ["staging"] }),
  });
  assert.equal(revokableRes.status, 201);
  const revokable = (await revokableRes.json()) as { id: string; code: string };

  // Pending list must include it without exposing code or codeHash
  const pendingListRes = await apiFetch("/api/v1/agents/enrollments", { cookie });
  assert.equal(pendingListRes.status, 200);
  const pendingList = (await pendingListRes.json()) as Array<Record<string, unknown>>;
  const listed = pendingList.find((item) => item.id === revokable.id);
  assert.ok(listed);
  assert.equal("code" in listed, false);
  assert.equal("code_hash" in listed, false);
  assert.equal("codeHash" in listed, false);
  assert.equal(listed.folder_id, folder.id);
  assert.deepEqual(listed.tags, ["staging"]);

  // Revoke pending enrollment and verify it cannot enroll
  const revokeRes = await apiFetch(`/api/v1/agents/enrollments/${revokable.id}`, {
    method: "DELETE",
    cookie,
  });
  assert.equal(revokeRes.status, 200);
  const revokedEnrollTry = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: revokable.code, version: "0.4.0" }),
  });
  assert.equal(revokedEnrollTry.status, 401);

  // Create enrollment with folder and tags and complete enrollment
  const createRes = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "edge-01", folder_id: folder.id, tags: ["Prod", "api"] }),
  });
  assert.equal(createRes.status, 201);
  const enrollment = (await createRes.json()) as { id: string; code: string };

  const enrollRes = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: enrollment.code, version: "0.4.2", hostname: "edge-01.internal" }),
  });
  assert.equal(enrollRes.status, 200);
  const enrolled = (await enrollRes.json()) as { host_id: string; token: string };

  // Verify folder and normalized tags were applied to the new host
  const hostsRes = await apiFetch("/api/v1/hosts", { cookie });
  assert.equal(hostsRes.status, 200);
  const hostList = (await hostsRes.json()) as Array<{
    id: string;
    folder_id: string | null;
    tags: string[];
    agent_version?: string;
    agent_online?: boolean;
  }>;
  const edgeHost = hostList.find((h) => h.id === enrolled.host_id);
  assert.ok(edgeHost);
  assert.equal(edgeHost.folder_id, folder.id);
  assert.deepEqual(edgeHost.tags, ["prod", "api"]);
  assert.equal(edgeHost.agent_version, "0.4.2");
  assert.equal(edgeHost.agent_online, true);

  // Token rotation invalidates old token and issues a valid re-enrollment code
  const rotateRes = await apiFetch(`/api/v1/agents/${enrolled.host_id}/rotate-token`, {
    method: "POST",
    cookie,
  });
  assert.equal(rotateRes.status, 200);
  const rotated = (await rotateRes.json()) as { code: string; host_id: string };
  assert.equal(rotated.host_id, enrolled.host_id);

  const oldTokenPoll = await apiFetch("/agent/v1/next", {
    headers: { Authorization: `Bearer ${enrolled.token}` },
  });
  assert.equal(oldTokenPoll.status, 401);

  const reEnrollRes = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: rotated.code, version: "0.4.3" }),
  });
  assert.equal(reEnrollRes.status, 200);
  const reEnrolled = (await reEnrollRes.json()) as { host_id: string; token: string };
  assert.equal(reEnrolled.host_id, enrolled.host_id);

  const newTokenPoll = await apiFetch("/agent/v1/next", {
    headers: { Authorization: `Bearer ${reEnrolled.token}` },
  });
  assert.equal(newTokenPoll.status, 200);

  // Fleet overview returns real summary and devices
  const fleetRes = await apiFetch("/api/v1/fleet/overview", { cookie });
  assert.equal(fleetRes.status, 200);
  const fleet = (await fleetRes.json()) as {
    summary: { total: number; online: number; offline: number; active_alerts: number };
    devices: Array<{ id: string; folder_id: string | null; tags: string[]; agent_version: string | null }>;
  };
  assert.ok(fleet.summary.total >= 1);
  assert.ok(fleet.summary.online >= 1);
  const fleetEdge = fleet.devices.find((d) => d.id === enrolled.host_id);
  assert.ok(fleetEdge);
  assert.equal(fleetEdge.folder_id, folder.id);
  assert.deepEqual(fleetEdge.tags, ["prod", "api"]);
  assert.equal(fleetEdge.agent_version, "0.4.3");

  // Simulate stale heartbeat (>90s) and verify agent.offline alert is created, then resolved on heartbeat
  // @ts-expect-error Compiled JS output has declarations disabled
  const { getDatabase } = (await import("../dist/db/index.js")) as typeof import("../src/db");
  const { sqlite } = getDatabase();
  const staleIso = new Date(Date.now() - 180_000).toISOString();
  sqlite.prepare("UPDATE hosts SET agent_last_seen_at = ? WHERE id = ?").run(staleIso, enrolled.host_id);

  const offlineFleetRes = await apiFetch("/api/v1/fleet/overview", { cookie });
  assert.equal(offlineFleetRes.status, 200);
  const alertsActiveRes = await apiFetch(`/api/v1/hosts/${enrolled.host_id}/alerts`, { cookie });
  assert.equal(alertsActiveRes.status, 200);
  const alertsActive = (await alertsActiveRes.json()) as Array<{ key: string; metric: string; status: string }>;
  const offlineAlert = alertsActive.find((a) => a.key === "agent.offline");
  assert.ok(offlineAlert);
  assert.equal(offlineAlert.metric, "agent_offline");
  assert.equal(offlineAlert.status, "active");

  // Resume heartbeat and verify alert resolves automatically
  const recoverPoll = await apiFetch("/agent/v1/next", {
    headers: { Authorization: `Bearer ${reEnrolled.token}` },
  });
  assert.equal(recoverPoll.status, 200);
  await apiFetch("/api/v1/fleet/overview", { cookie });
  const alertsResolvedRes = await apiFetch(`/api/v1/hosts/${enrolled.host_id}/alerts`, { cookie });
  assert.equal(alertsResolvedRes.status, 200);
  const alertsResolved = (await alertsResolvedRes.json()) as Array<{ key: string; status: string }>;
  const resolvedOffline = alertsResolved.find((a) => a.key === "agent.offline");
  assert.ok(resolvedOffline);
  assert.equal(resolvedOffline.status, "resolved");

  // Clean up test device & folder
  await apiFetch(`/api/v1/agents/${enrolled.host_id}`, { method: "DELETE", cookie });
  await apiFetch(`/api/v1/host-folders/${folder.id}`, { method: "DELETE", cookie });
});

test("Pass 5: monitoring scheduler settings, bulk organization, alerts ack/resolve, and job schedules", async () => {
  const cookie = await getAdminCookie();

  // 1. Monitoring scheduler settings validation & persistence
  const badThreshold = await apiFetch("/api/v1/settings/monitoring", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ offline_threshold_sec: 10 }),
  });
  assert.equal(badThreshold.status, 400);

  const badInterval = await apiFetch("/api/v1/settings/monitoring", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ offline_check_interval_sec: 7 }),
  });
  assert.equal(badInterval.status, 400);

  const putSettings = await apiFetch("/api/v1/settings/monitoring", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scheduler_enabled: true,
      offline_check_interval_sec: 30,
      offline_threshold_sec: 120,
    }),
  });
  assert.equal(putSettings.status, 200);
  const savedSettings = (await putSettings.json()) as {
    scheduler_enabled: boolean;
    offline_check_interval_sec: number;
    offline_threshold_sec: number;
  };
  assert.equal(savedSettings.scheduler_enabled, true);
  assert.equal(savedSettings.offline_check_interval_sec, 30);
  assert.equal(savedSettings.offline_threshold_sec, 120);

  const getSettings = await apiFetch("/api/v1/settings/monitoring", { cookie });
  assert.equal(getSettings.status, 200);
  const readSettings = (await getSettings.json()) as { offline_threshold_sec: number };
  assert.equal(readSettings.offline_threshold_sec, 120);

  // 2. Enroll a test agent & create a folder for bulk organization
  const folderRes = await apiFetch("/api/v1/host-folders", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Bulk-Ops-Folder" }),
  });
  assert.equal(folderRes.status, 201);
  const folder = (await folderRes.json()) as { id: string };

  const enrollCreate = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "bulk-node-01", tags: ["initial"] }),
  });
  assert.equal(enrollCreate.status, 201);
  const { code } = (await enrollCreate.json()) as { code: string };

  const enrollRes = await apiFetch("/agent/v1/enroll", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, hostname: "bulk-01.internal", version: "0.5.0" }),
  });
  assert.equal(enrollRes.status, 200);
  const enrolled = (await enrollRes.json()) as { host_id: string; token: string };

  // Bulk org: add tags + folder
  const bulkAdd = await apiFetch("/api/v1/hosts/organization/batch", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      host_ids: [enrolled.host_id],
      folder_id: folder.id,
      tags_mode: "add",
      tags: ["Edge", "prod"],
    }),
  });
  assert.equal(bulkAdd.status, 200);
  const bulkAddJson = (await bulkAdd.json()) as {
    updated: number;
    hosts: Array<{ folder_id: string | null; tags: string[] }>;
  };
  assert.equal(bulkAddJson.updated, 1);
  assert.equal(bulkAddJson.hosts[0].folder_id, folder.id);
  assert.deepEqual(bulkAddJson.hosts[0].tags, ["initial", "edge", "prod"]);

  // Bulk org: remove tag
  const bulkRemove = await apiFetch("/api/v1/hosts/organization/batch", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      host_ids: [enrolled.host_id],
      tags_mode: "remove",
      tags: ["initial"],
    }),
  });
  assert.equal(bulkRemove.status, 200);
  const bulkRemoveJson = (await bulkRemove.json()) as {
    hosts: Array<{ tags: string[] }>;
  };
  assert.deepEqual(bulkRemoveJson.hosts[0].tags, ["edge", "prod"]);

  // Bulk org: replace tags & unfile folder
  const bulkReplace = await apiFetch("/api/v1/hosts/organization/batch", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      host_ids: [enrolled.host_id],
      folder_id: null,
      tags_mode: "replace",
      tags: ["final"],
    }),
  });
  assert.equal(bulkReplace.status, 200);
  const bulkReplaceJson = (await bulkReplace.json()) as {
    hosts: Array<{ folder_id: string | null; tags: string[] }>;
  };
  assert.equal(bulkReplaceJson.hosts[0].folder_id, null);
  assert.deepEqual(bulkReplaceJson.hosts[0].tags, ["final"]);

  // Bulk org: rejects unknown host IDs
  const bulkMissing = await apiFetch("/api/v1/hosts/organization/batch", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ host_ids: ["does-not-exist"], tags: ["x"] }),
  });
  assert.equal(bulkMissing.status, 404);

  // 3. Alerts center: offline alert stays acknowledged across checks, then auto-resolves on recovery
  // @ts-expect-error Compiled JS output has declarations disabled
  const { getDatabase } = (await import("../dist/db/index.js")) as typeof import("../src/db");
  const { sqlite } = getDatabase();
  const staleIso = new Date(Date.now() - 240_000).toISOString();
  sqlite.prepare("UPDATE hosts SET agent_last_seen_at = ? WHERE id = ?").run(staleIso, enrolled.host_id);

  await apiFetch("/api/v1/fleet/overview", { cookie });

  const alertsRes = await apiFetch(`/api/v1/alerts?host_id=${encodeURIComponent(enrolled.host_id)}`, {
    cookie,
  });
  assert.equal(alertsRes.status, 200);
  const alertsBody = (await alertsRes.json()) as {
    items: Array<{ id: number; status: string; metric: string }>;
  };
  const offlineAlert = alertsBody.items.find((item) => item.metric === "agent_offline");
  assert.ok(offlineAlert);
  assert.equal(offlineAlert.status, "active");

  const ackRes = await apiFetch(`/api/v1/alerts/${offlineAlert.id}/acknowledge`, {
    method: "POST",
    cookie,
  });
  assert.equal(ackRes.status, 200);
  const acked = (await ackRes.json()) as { status: string; acknowledged_by: string | null };
  assert.equal(acked.status, "acknowledged");
  assert.ok(acked.acknowledged_by);

  // Trigger offline check again — acknowledged status must be preserved
  await apiFetch("/api/v1/fleet/overview", { cookie });
  const afterRecheck = await apiFetch(
    `/api/v1/alerts?host_id=${encodeURIComponent(enrolled.host_id)}&status=acknowledged`,
    { cookie },
  );
  assert.equal(afterRecheck.status, 200);
  const afterRecheckBody = (await afterRecheck.json()) as {
    items: Array<{ id: number; status: string }>;
  };
  assert.ok(afterRecheckBody.items.some((item) => item.id === offlineAlert.id));

  // Manual resolve also works
  const resolveRes = await apiFetch(`/api/v1/alerts/${offlineAlert.id}/resolve`, {
    method: "POST",
    cookie,
  });
  assert.equal(resolveRes.status, 200);
  const resolved = (await resolveRes.json()) as { status: string };
  assert.equal(resolved.status, "resolved");

  // 4. Job schedules CRUD + manual run + history
  const badSched = await apiFetch("/api/v1/job-schedules", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Bad",
      command: "uptime",
      host_ids: [enrolled.host_id],
      cadence_type: "interval_minutes",
      interval_minutes: 1,
    }),
  });
  assert.equal(badSched.status, 400);

  const createSched = await apiFetch("/api/v1/job-schedules", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Heartbeat Check",
      command: "uptime",
      host_ids: [enrolled.host_id],
      cadence_type: "interval_minutes",
      interval_minutes: 30,
      environment: "development",
      enabled: true,
    }),
  });
  assert.equal(createSched.status, 201);
  const sched = (await createSched.json()) as {
    id: string;
    name: string;
    next_run_at: string | null;
    enabled: boolean;
  };
  assert.equal(sched.name, "Heartbeat Check");
  assert.equal(sched.enabled, true);
  assert.ok(sched.next_run_at);

  const updateSched = await apiFetch(`/api/v1/job-schedules/${sched.id}`, {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Updated Check", enabled: false }),
  });
  assert.equal(updateSched.status, 200);
  const updatedSched = (await updateSched.json()) as { name: string; enabled: boolean };
  assert.equal(updatedSched.name, "Updated Check");
  assert.equal(updatedSched.enabled, false);

  const runSched = await apiFetch(`/api/v1/job-schedules/${sched.id}/run`, {
    method: "POST",
    cookie,
  });
  assert.equal(runSched.status, 200);

  const runsRes = await apiFetch(`/api/v1/job-schedules/${sched.id}/runs`, { cookie });
  assert.equal(runsRes.status, 200);
  const runs = (await runsRes.json()) as Array<{ host_id: string; command: string }>;
  assert.ok(runs.length >= 1);
  assert.equal(runs[0].host_id, enrolled.host_id);
  assert.equal(runs[0].command, "uptime");

  const delSched = await apiFetch(`/api/v1/job-schedules/${sched.id}`, {
    method: "DELETE",
    cookie,
  });
  assert.equal(delSched.status, 200);

  // Restore default monitoring threshold & clean up
  await apiFetch("/api/v1/settings/monitoring", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ offline_threshold_sec: 90 }),
  });
  await apiFetch(`/api/v1/agents/${enrolled.host_id}`, { method: "DELETE", cookie });
  await apiFetch(`/api/v1/host-folders/${folder.id}`, { method: "DELETE", cookie });
});

test("User preferences persist in SQLite and hydrate on auth/me", async () => {
  const cookie = await getOperatorCookie();

  // Unauthenticated access rejected
  const unauth = await apiFetch("/api/v1/settings/preferences", { cookie: "" });
  assert.equal(unauth.status, 401);

  // Initial defaults
  const initialRes = await apiFetch("/api/v1/settings/preferences", { cookie });
  assert.equal(initialRes.status, 200);
  const initial = (await initialRes.json()) as {
    locale: string;
    theme: string;
    density: string;
    updated_at: string;
  };
  assert.equal(initial.locale, "ar");
  assert.equal(initial.theme, "system");
  assert.equal(initial.density, "comfortable");

  // Reject invalid values
  const invalidLocale = await apiFetch("/api/v1/settings/preferences", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ locale: "fr" }),
  });
  assert.equal(invalidLocale.status, 400);

  const invalidTheme = await apiFetch("/api/v1/settings/preferences", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme: "neon" }),
  });
  assert.equal(invalidTheme.status, 400);

  // Save valid preferences
  const updateRes = await apiFetch("/api/v1/settings/preferences", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ locale: "en", theme: "dark", density: "compact" }),
  });
  assert.equal(updateRes.status, 200);
  const updated = (await updateRes.json()) as {
    locale: string;
    theme: string;
    density: string;
    updated_at: string;
  };
  assert.equal(updated.locale, "en");
  assert.equal(updated.theme, "dark");
  assert.equal(updated.density, "compact");
  assert.ok(updated.updated_at);

  // Partial update preserves remaining fields
  const partialRes = await apiFetch("/api/v1/settings/preferences", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme: "light" }),
  });
  assert.equal(partialRes.status, 200);
  const partial = (await partialRes.json()) as {
    locale: string;
    theme: string;
    density: string;
  };
  assert.equal(partial.locale, "en");
  assert.equal(partial.theme, "light");
  assert.equal(partial.density, "compact");

  // /api/v1/auth/me includes persisted preferences
  const meRes = await apiFetch("/api/v1/auth/me", { cookie });
  assert.equal(meRes.status, 200);
  const me = (await meRes.json()) as {
    preferences?: { locale: string; theme: string; density: string };
  };
  assert.equal(me.preferences?.locale, "en");
  assert.equal(me.preferences?.theme, "light");
  assert.equal(me.preferences?.density, "compact");

  // Reset back to defaults
  await apiFetch("/api/v1/settings/preferences", {
    method: "PUT",
    cookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ locale: "ar", theme: "system", density: "comfortable" }),
  });
});

test("MCP Gateway routes single-endpoint calls, injects upstream auth, enforces policies/approvals, blocks SSRF, and records audit logs", async () => {
  // 0. Unauthenticated requests are rejected
  const unauthOverview = await apiFetch("/api/v1/mcp/gateway/overview", { cookie: "" });
  assert.equal(unauthOverview.status, 401);
  const unauthPublic = await apiFetch("/mcp", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(unauthPublic.status, 401);

  const apiMcpMissing = await apiFetch("/api/mcp", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(apiMcpMissing.status, 404);

  const cookie = await getAdminCookie();
  assert.ok(cookie);

  // 1. Default gateway is auto-provisioned with built-in Momken upstream
  const overviewRes = await apiFetch("/api/v1/mcp/gateway/overview", { cookie });
  assert.equal(overviewRes.status, 200);
  const overview = (await overviewRes.json()) as {
    active_gateway: { id: string; slug: string; endpoint_path: string };
    upstreams: Array<{ id: string; slug: string; transport: string; tool_count: number }>;
    aggregated_tools: Array<{ namespaced_name: string }>;
  };
  assert.equal(overview.active_gateway.slug, "default");
  assert.equal(overview.active_gateway.endpoint_path, "/mcp");
  const builtinUpstream = overview.upstreams.find((u) => u.transport === "builtin");
  assert.ok(builtinUpstream);
  assert.ok(builtinUpstream.tool_count >= 50);
  assert.ok(overview.aggregated_tools.some((t) => t.namespaced_name === "momken__list_devices"));
  assert.ok(overview.aggregated_tools.some((t) => t.namespaced_name === "momken__fleet_overview"));
  assert.ok(overview.aggregated_tools.some((t) => t.namespaced_name === "momken__billing_quota_status"));

  // 2. Reject SSRF private / metadata upstream targets by default
  for (const badUrl of [
    "http://127.0.0.1:9999/mcp",
    "http://169.254.169.254/latest/meta-data/",
    "http://localhost:4000/mcp",
  ]) {
    const ssrfRes = await apiFetch("/api/v1/mcp/gateway/upstreams", {
      method: "POST",
      cookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Blocked Target",
        slug: "blocked-ssrf",
        transport: "streamable_http",
        endpoint_url: badUrl,
        gateway_id: overview.active_gateway.id,
      }),
    });
    assert.equal(ssrfRes.status, 400, `Expected SSRF 400 for ${badUrl}`);
  }

  // 3. Spin up real temporary HTTP MCP upstream server to test discovery, auth injection & routing
  let observedUpstreamAuth = "";
  const upstreamHttpServer = http.createServer((req, res) => {
    let rawBody = "";
    req.on("data", (chunk) => {
      rawBody += chunk.toString("utf8");
    });
    req.on("end", () => {
      observedUpstreamAuth = String(req.headers.authorization ?? "");
      if (observedUpstreamAuth !== "Bearer upstream_secret_xyz_999") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "missing upstream bearer token" }));
        return;
      }
      const rpc = JSON.parse(rawBody || "{}") as {
        id?: number | string;
        method?: string;
        params?: { name?: string; uri?: string; arguments?: Record<string, unknown> };
      };
      if (rpc.method === "initialize") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Mcp-Session-Id": "upstream-sess-1",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              protocolVersion: "2024-11-05",
              serverInfo: { name: "github-fixture", version: "1.0.0" },
              capabilities: { tools: {}, resources: {} },
            },
          }),
        );
        return;
      }
      if (rpc.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              tools: [
                {
                  name: "search_issues",
                  title: "Search Issues",
                  description: "Search GitHub repository issues",
                  annotations: { readOnlyHint: true },
                  inputSchema: {
                    type: "object",
                    properties: { query: { type: "string" } },
                  },
                },
                {
                  name: "close_issue",
                  title: "Close Issue",
                  description: "Close a GitHub issue",
                  annotations: { readOnlyHint: false },
                  inputSchema: {
                    type: "object",
                    properties: { issue_number: { type: "number" } },
                  },
                },
              ],
            },
          }),
        );
        return;
      }
      if (rpc.method === "resources/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              resources: [
                {
                  uri: "github://repo/readme",
                  name: "Repo README",
                  description: "Repository readme document",
                  mimeType: "text/markdown",
                },
              ],
            },
          }),
        );
        return;
      }
      if (rpc.method === "resources/read") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              contents: [
                {
                  uri: rpc.params?.uri ?? "github://repo/readme",
                  mimeType: "text/markdown",
                  text: "Token inside readme: ghp_abcdefghijklmnopqrstuvwxyz0123456789",
                },
              ],
            },
          }),
        );
        return;
      }
      if (rpc.method === "tools/call") {
        if (rpc.params?.arguments?.trigger_error === true) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end("Upstream synthetic outage");
          return;
        }
        const secretSuffix =
          rpc.params?.arguments?.return_secret === true
            ? " leak=ghp_abcdefghijklmnopqrstuvwxyz0123456789"
            : "";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [
                {
                  type: "text",
                  text: `Executed ${rpc.params?.name} with ${JSON.stringify(rpc.params?.arguments ?? {})}${secretSuffix}`,
                },
              ],
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }));
    });
  });

  await new Promise<void>((resolve) => {
    upstreamHttpServer.listen(0, "127.0.0.1", () => resolve());
  });
  const upstreamPort = (upstreamHttpServer.address() as { port: number }).port;
  const upstreamEndpoint = `http://127.0.0.1:${upstreamPort}/mcp`;

  const prevAllowLocal = process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS;
  process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS = "true";

  try {
    const createUpRes = await apiFetch("/api/v1/mcp/gateway/upstreams", {
      method: "POST",
      cookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "GitHub Issues Server",
        slug: "github",
        transport: "streamable_http",
        endpoint_url: upstreamEndpoint,
        auth_type: "bearer",
        auth_token: "upstream_secret_xyz_999",
        gateway_id: overview.active_gateway.id,
      }),
    });
    assert.equal(createUpRes.status, 201);
    const createdUp = (await createUpRes.json()) as {
      id: string;
      slug: string;
      auth_configured: boolean;
      auth_token?: string;
      credentialsCiphertext?: string;
    };
    assert.equal(createdUp.slug, "github");
    assert.equal(createdUp.auth_configured, true);
    assert.equal(createdUp.auth_token, undefined);
    assert.equal(createdUp.credentialsCiphertext, undefined);

    const syncRes = await apiFetch(`/api/v1/mcp/gateway/upstreams/${createdUp.id}/sync`, {
      method: "POST",
      cookie,
    });
    assert.equal(syncRes.status, 201);
    const syncedUp = (await syncRes.json()) as {
      health_status: string;
      tool_count: number;
    };
    assert.equal(syncedUp.health_status, "healthy");
    assert.equal(syncedUp.tool_count, 2);

    const denyPolicyRes = await apiFetch(
      `/api/v1/mcp/gateway/gateways/${overview.active_gateway.id}/policies`,
      {
        method: "POST",
        cookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Block closing issues via AI agents",
          upstream_id: createdUp.id,
          tool_pattern: "close_*",
          effect: "deny",
          priority: 5,
        }),
      },
    );
    assert.equal(denyPolicyRes.status, 201);

    const approvalPolicyRes = await apiFetch(
      `/api/v1/mcp/gateway/gateways/${overview.active_gateway.id}/policies`,
      {
        method: "POST",
        cookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Require approval for search_issues with sensitive queries",
          upstream_id: createdUp.id,
          tool_pattern: "search_issues",
          effect: "require_approval",
          priority: 15,
        }),
      },
    );
    assert.equal(approvalPolicyRes.status, 201);
    const approvalPolicy = (await approvalPolicyRes.json()) as { id: string };

    const keyRes = await apiFetch(
      `/api/v1/mcp/gateway/gateways/${overview.active_gateway.id}/keys`,
      {
        method: "POST",
        cookie,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Claude Desktop Agent",
          scopes: ["read", "write"],
        }),
      },
    );
    assert.equal(keyRes.status, 201);
    const keyData = (await keyRes.json()) as { id: string; key: string };
    assert.ok(keyData.key.startsWith("mgw_"));

    const initRes = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${keyData.key}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(initRes.status, 200);
    assert.ok(initRes.headers.get("mcp-session-id"));

    const listRes = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${keyData.key}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    assert.equal(listRes.status, 200);
    const listRpc = (await listRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    assert.ok(listRpc.result.tools.some((t) => t.name === "github__search_issues"));
    assert.ok(listRpc.result.tools.some((t) => t.name === "momken__list_devices"));
    assert.ok(listRpc.result.tools.some((t) => t.name === "momken__fleet_overview"));
    assert.ok(listRpc.result.tools.some((t) => t.name === "momken__gateway_list"));

    const promptsListRes = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 201, method: "prompts/list" }),
    });
    assert.equal(promptsListRes.status, 200);
    const promptsListJson = (await promptsListRes.json()) as {
      result: { prompts: Array<{ name: string }> };
    };
    assert.ok(promptsListJson.result.prompts.some((p) => p.name === "incident_triage"));

    const promptGetRes = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 202,
        method: "prompts/get",
        params: { name: "gateway_policy_check", arguments: { gateway_slug: "default" } },
      }),
    });
    assert.equal(promptGetRes.status, 200);
    const promptGetJson = (await promptGetRes.json()) as {
      result: { messages: Array<{ content: { text: string } }> };
    };
    assert.ok(promptGetJson.result.messages[0].content.text.includes("/mcp"));

    const deniedCall = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${keyData.key}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "github__close_issue",
          arguments: { issue_number: 42 },
        },
      }),
    });
    assert.equal(deniedCall.status, 200);
    const deniedJson = (await deniedCall.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    assert.equal(deniedJson.result.isError, true);
    assert.ok(deniedJson.result.content[0].text.includes("Blocked by policy"));

    const pendingCall = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${keyData.key}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "github__search_issues",
          arguments: { query: "is:open label:bug" },
        },
      }),
    });
    assert.equal(pendingCall.status, 200);
    const pendingJson = (await pendingCall.json()) as {
      result: { isError: boolean; _meta?: { approval_id?: string } };
    };
    assert.equal(pendingJson.result.isError, true);
    const approvalId = pendingJson.result._meta?.approval_id;
    assert.ok(approvalId);

    const approveRes = await apiFetch(`/api/v1/mcp/gateway/approvals/${approvalId}/decide`, {
      method: "POST",
      cookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "approved", note: "Approved in test" }),
    });
    assert.equal(approveRes.status, 200);

    const approvedCall = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${keyData.key}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "github__search_issues",
          arguments: {
            query: "is:open label:bug",
            __approval_id: approvalId,
          },
        },
      }),
    });
    assert.equal(approvedCall.status, 200);
    const approvedJson = (await approvedCall.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    assert.notEqual(approvedJson.result.isError, true);
    assert.ok(approvedJson.result.content[0].text.includes("Executed search_issues"));
    assert.equal(observedUpstreamAuth, "Bearer upstream_secret_xyz_999");

    const builtinCall = await apiFetch("/mcp/g/default", {
      method: "POST",
      cookie: "",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${keyData.key}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "momken__list_devices", arguments: {} },
      }),
    });
    assert.equal(builtinCall.status, 200);
    const builtinJson = (await builtinCall.json()) as {
      result: { isError?: boolean; structuredContent?: { items?: unknown[] } };
    };
    assert.notEqual(builtinJson.result.isError, true);
    assert.ok(Array.isArray(builtinJson.result.structuredContent?.items));

    const auditRes = await apiFetch(
      `/api/v1/mcp/gateway/audit?gateway_id=${overview.active_gateway.id}`,
      { cookie },
    );
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as {
      items: Array<{
        trace_id: string;
        namespaced_tool: string;
        status: string;
        verdict: string;
        firewall_flags: string[];
        args_summary: Record<string, unknown>;
      }>;
    };
    assert.ok(auditJson.items.some((e) => e.namespaced_tool === "github__close_issue" && e.status === "denied"));
    assert.ok(
      auditJson.items.some(
        (e) =>
          e.namespaced_tool === "github__search_issues" &&
          e.status === "success" &&
          e.verdict === "allowed" &&
          e.trace_id.startsWith("tr_"),
      ),
    );
    assert.ok(auditJson.items.some((e) => e.namespaced_tool === "momken__list_devices" && e.status === "success"));

    // 4. Edit upstream (preserving encrypted auth token when omitted) + set circuit breaker threshold = 2
    const editUpRes = await apiFetch(`/api/v1/mcp/gateway/upstreams/${createdUp.id}`, {
      method: "PUT",
      cookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "GitHub Issues Edited",
        rate_limit_per_min: 50,
        circuit_breaker_threshold: 2,
      }),
    });
    assert.equal(editUpRes.status, 200);
    const editedUp = (await editUpRes.json()) as {
      name: string;
      auth_configured: boolean;
      rate_limit_per_min: number;
      circuit_breaker_threshold: number;
    };
    assert.equal(editedUp.name, "GitHub Issues Edited");
    assert.equal(editedUp.auth_configured, true);
    assert.equal(editedUp.rate_limit_per_min, 50);
    assert.equal(editedUp.circuit_breaker_threshold, 2);

    // 5. Payload Firewall blocks outbound credential leak and SSRF target in tool arguments
    const fwLeakCall = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "github__search_issues",
          arguments: {
            query: "sk-live-secret-token-should-trigger-firewall-1234567890",
            api_token: "super_secret_should_redact",
          },
        },
      }),
    });
    const fwLeakJson = (await fwLeakCall.json()) as {
      result: { isError: boolean; _meta?: { gateway_decision?: string } };
    };
    assert.equal(fwLeakJson.result.isError, true);
    assert.equal(fwLeakJson.result._meta?.gateway_decision, "blocked_firewall");

    const fwSsrfCall = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: {
          name: "github__search_issues",
          arguments: { callback_url: "http://169.254.169.254/latest/meta-data/" },
        },
      }),
    });
    const fwSsrfJson = (await fwSsrfCall.json()) as {
      result: { isError: boolean; _meta?: { gateway_decision?: string; firewall_flags?: string[] } };
    };
    assert.equal(fwSsrfJson.result.isError, true);
    assert.equal(fwSsrfJson.result._meta?.gateway_decision, "blocked_firewall");
    assert.ok(fwSsrfJson.result._meta?.firewall_flags?.some((f) => f.includes("ssrf")));

    // 6. Edit policy -> convert search_issues approval rule to client-targeted allow rule for OAuth2 PKCE testing
    // Also test OAuth2 Protected Resource metadata & OAuth2 PKCE token on /mcp + legacy /mcp/gateway alias
    const metaRes = await apiFetch("/.well-known/oauth-protected-resource/mcp", { cookie: "" });
    assert.equal(metaRes.status, 200);
    const metaJson = (await metaRes.json()) as { resource: string; authorization_servers: string[] };
    assert.ok(metaJson.resource.endsWith("/mcp"));
    assert.ok(metaJson.authorization_servers.length >= 1);

    const dcrGw = await apiFetch("/oauth/register", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Gateway PKCE Client",
        redirect_uris: ["http://127.0.0.1:49998/callback"],
      }),
    });
    assert.equal(dcrGw.status, 201);
    const { client_id: gwOauthClientId } = (await dcrGw.json()) as { client_id: string };
    const gwVerifier = "gateway-pkce-verifier-string-with-sufficient-entropy-012345";
    const gwChallenge = crypto.createHash("sha256").update(gwVerifier).digest("base64url");
    const gwAuthRes = await apiFetch("/oauth/authorize", {
      method: "POST",
      cookie,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: gwOauthClientId,
        redirect_uri: "http://127.0.0.1:49998/callback",
        code_challenge: gwChallenge,
        code_challenge_method: "S256",
        state: "gw",
        scope: "read write",
        decision: "approve",
      }).toString(),
    });
    assert.equal(gwAuthRes.status, 302);
    const gwAuthCode = new URL(gwAuthRes.headers.get("location")!).searchParams.get("code")!;
    const gwTokenRes = await apiFetch("/oauth/token", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: gwOauthClientId,
        code: gwAuthCode,
        redirect_uri: "http://127.0.0.1:49998/callback",
        code_verifier: gwVerifier,
      }),
    });
    assert.equal(gwTokenRes.status, 200);
    const { access_token: gwOauthAccessToken } = (await gwTokenRes.json()) as { access_token: string };
    assert.ok(gwOauthAccessToken.startsWith("mcp_"));

    // Edit approvalPolicy to deny ONLY the OAuth client at priority 12, and add allow for keyData
    const editPolRes = await apiFetch(`/api/v1/mcp/gateway/policies/${approvalPolicy.id}`, {
      method: "PUT",
      cookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Deny search_issues for PKCE client",
        client_target: `oauth:${gwOauthClientId}`,
        effect: "deny",
        priority: 12,
      }),
    });
    assert.equal(editPolRes.status, 200);
    const editedPol = (await editPolRes.json()) as { client_target: string; effect: string };
    assert.equal(editedPol.client_target, `oauth:${gwOauthClientId}`);
    assert.equal(editedPol.effect, "deny");

    // PKCE client can call tools/list and resources/list, is blocked on search_issues by client-targeted rule
    const oauthDeniedCall = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${gwOauthAccessToken}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: { name: "github__search_issues", arguments: { query: "ok" } },
      }),
    });
    const oauthDeniedJson = (await oauthDeniedCall.json()) as {
      result: { isError: boolean; _meta?: { gateway_decision?: string } };
    };
    assert.equal(oauthDeniedJson.result.isError, true);
    assert.equal(oauthDeniedJson.result._meta?.gateway_decision, "deny");

    // 7. Federated resources/list & resources/read (including inbound response secret redaction + billing/quotas!)
    const resListCall = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "resources/list" }),
    });
    const resListJson = (await resListCall.json()) as {
      result: { resources: Array<{ uri: string }> };
    };
    assert.ok(resListJson.result.resources.some((r) => r.uri.startsWith("gw://momken/")));
    assert.ok(resListJson.result.resources.some((r) => r.uri.includes("billing")));
    assert.ok(resListJson.result.resources.some((r) => r.uri.startsWith("gw://github/")));

    const githubResUri = resListJson.result.resources.find((r) => r.uri.startsWith("gw://github/"))!.uri;
    const resReadCall = await apiFetch("/mcp", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "resources/read",
        params: { uri: githubResUri },
      }),
    });
    const resReadJson = (await resReadCall.json()) as {
      result: { contents: Array<{ text: string }> };
    };
    assert.ok(resReadJson.result.contents[0].text.includes("[REDACTED_GITHUB_TOKEN]"));
    assert.ok(!resReadJson.result.contents[0].text.includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"));

    // 8. Virtual per-server endpoint (/mcp/s/github) exposes unprefixed tools and redacts responses
    const virtualListCall = await apiFetch("/mcp/s/github", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 12, method: "tools/list" }),
    });
    const virtualListJson = (await virtualListCall.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    assert.ok(virtualListJson.result.tools.some((t) => t.name === "search_issues"));
    assert.ok(!virtualListJson.result.tools.some((t) => t.name.startsWith("momken__")));

    const virtualCall = await apiFetch("/mcp/s/github", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: { name: "search_issues", arguments: { query: "status", return_secret: true } },
      }),
    });
    const virtualCallJson = (await virtualCall.json()) as {
      result: { content: Array<{ text: string }> };
    };
    assert.ok(virtualCallJson.result.content[0].text.includes("Executed search_issues"));
    assert.ok(virtualCallJson.result.content[0].text.includes("[REDACTED_GITHUB_TOKEN]"));

    // Legacy /mcp/gateway backward-compatibility alias still routes cleanly
    const legacyAliasCall = await apiFetch("/mcp/gateway", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 131, method: "ping" }),
    });
    assert.equal(legacyAliasCall.status, 200);

    // 9. Circuit breaker opens after threshold failures and recovers via reset-circuit endpoint
    for (let attempt = 0; attempt < 2; attempt++) {
      await apiFetch("/mcp/s/github", {
        method: "POST",
        cookie: "",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 14 + attempt,
          method: "tools/call",
          params: { name: "search_issues", arguments: { trigger_error: true } },
        }),
      });
    }
    const circuitBlockedCall = await apiFetch("/mcp/s/github", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 16,
        method: "tools/call",
        params: { name: "search_issues", arguments: { query: "after-trip" } },
      }),
    });
    const circuitBlockedJson = (await circuitBlockedCall.json()) as {
      result: { isError: boolean; _meta?: { gateway_decision?: string; circuit_state?: string } };
    };
    assert.equal(circuitBlockedJson.result.isError, true);
    assert.equal(circuitBlockedJson.result._meta?.gateway_decision, "circuit_open");
    assert.equal(circuitBlockedJson.result._meta?.circuit_state, "open");

    const resetCircuitRes = await apiFetch(`/api/v1/mcp/gateway/upstreams/${createdUp.id}/reset-circuit`, {
      method: "POST",
      cookie,
    });
    assert.equal(resetCircuitRes.status, 200);
    const resetCircuitJson = (await resetCircuitRes.json()) as { circuit_state: string; consecutive_failures: number };
    assert.equal(resetCircuitJson.circuit_state, "closed");
    assert.equal(resetCircuitJson.consecutive_failures, 0);

    // Filter audit logs by verdict=blocked_firewall and verify args_summary redacted secret key
    const fwAuditRes = await apiFetch(
      `/api/v1/mcp/gateway/audit?gateway_id=${overview.active_gateway.id}&verdict=blocked_firewall`,
      { cookie },
    );
    assert.equal(fwAuditRes.status, 200);
    const fwAuditJson = (await fwAuditRes.json()) as {
      items: Array<{ verdict: string; args_summary: Record<string, unknown> }>;
    };
    assert.ok(fwAuditJson.items.length >= 2);
    assert.ok(fwAuditJson.items.every((item) => item.verdict === "blocked_firewall"));
    assert.ok(fwAuditJson.items.some((item) => item.args_summary.api_token === "[REDACTED]"));

    await apiFetch(`/api/v1/oauth/connections/${gwOauthClientId}`, { method: "DELETE", cookie });
    await apiFetch(`/api/v1/mcp/gateway/keys/${keyData.id}`, { method: "DELETE", cookie });
    await apiFetch(`/api/v1/mcp/gateway/policies/${approvalPolicy.id}`, { method: "DELETE", cookie });
    await apiFetch(`/api/v1/mcp/gateway/upstreams/${createdUp.id}`, { method: "DELETE", cookie });
  } finally {
    if (prevAllowLocal === undefined) {
      delete process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS;
    } else {
      process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS = prevAllowLocal;
    }
    await new Promise<void>((resolve) => upstreamHttpServer.close(() => resolve()));
  }
});

test("Marketplace catalog, OpenAPI scan-register, multi-auth install/unbind, and Admin RBAC/CRUD work end-to-end", async () => {
  // Login as admin and non-admin (operator)
  const adminCookie = await getAdminCookie();
  const operatorCookie = await getOperatorCookie();

  // 1. Admin RBAC: 401 unauthenticated, 403 non-admin, 200 admin
  const unauthAdmin = await apiFetch("/api/v1/admin/overview", { cookie: "" });
  assert.equal(unauthAdmin.status, 401);

  const forbiddenAdmin = await apiFetch("/api/v1/admin/overview", { cookie: operatorCookie });
  assert.equal(forbiddenAdmin.status, 403);

  const okAdmin = await apiFetch("/api/v1/admin/overview", { cookie: adminCookie });
  assert.equal(okAdmin.status, 200);
  const overview = (await okAdmin.json()) as {
    users_total: number;
    plans_count: number;
    marketplace_apps_total: number;
    gateways_total: number;
  };
  assert.ok(overview.users_total >= 2);
  assert.ok(overview.plans_count >= 3);
  assert.ok(overview.marketplace_apps_total >= 5);

  // 2. Admin Plans CRUD
  const createPlanRes = await apiFetch("/api/v1/admin/plans", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Scale Test",
      slug: "scale-test",
      description: "Temporary scale plan",
      monthly_price_cents: 4900,
      max_gateways: 10,
      max_upstreams: 40,
      max_keys: 25,
      is_active: true,
    }),
  });
  assert.equal(createPlanRes.status, 201);
  const createdPlan = (await createPlanRes.json()) as { id: string; slug: string; monthly_price_cents: number };
  assert.equal(createdPlan.slug, "scale-test");
  assert.equal(createdPlan.monthly_price_cents, 4900);

  const updatePlanRes = await apiFetch(`/api/v1/admin/plans/${createdPlan.id}`, {
    method: "PUT",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ monthly_price_cents: 5900, max_upstreams: 50 }),
  });
  assert.equal(updatePlanRes.status, 200);
  const updatedPlan = (await updatePlanRes.json()) as { monthly_price_cents: number; max_upstreams: number };
  assert.equal(updatedPlan.monthly_price_cents, 5900);
  assert.equal(updatedPlan.max_upstreams, 50);

  // 3. Admin Users list & role/plan/status update
  const usersRes = await apiFetch("/api/v1/admin/users", { cookie: adminCookie });
  assert.equal(usersRes.status, 200);
  const usersList = (await usersRes.json()) as Array<{
    id: string;
    email: string;
    role: string;
    is_active: boolean;
    plan_id: string | null;
  }>;
  const devopsUser = usersList.find((u) => u.email === TEST_OPERATOR_EMAIL);
  assert.ok(devopsUser);

  const patchUserRes = await apiFetch(`/api/v1/admin/users/${devopsUser.id}`, {
    method: "PUT",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan_id: createdPlan.id }),
  });
  assert.equal(patchUserRes.status, 200);

  // Restore devops plan back to free before deleting temp plan
  await apiFetch(`/api/v1/admin/users/${devopsUser.id}`, {
    method: "PUT",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan_id: "plan_free" }),
  });

  const delPlanRes = await apiFetch(`/api/v1/admin/plans/${createdPlan.id}`, {
    method: "DELETE",
    cookie: adminCookie,
  });
  assert.equal(delPlanRes.status, 200);

  // Admin gateways and audit list
  const adminGwRes = await apiFetch("/api/v1/admin/gateways", { cookie: adminCookie });
  assert.equal(adminGwRes.status, 200);
  const adminAuditRes = await apiFetch("/api/v1/admin/audit", { cookie: adminCookie });
  assert.equal(adminAuditRes.status, 200);

  // 4. Admin Marketplace CRUD
  const adminMktCreate = await apiFetch("/api/v1/admin/marketplace", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Admin Test API",
      slug: "admin-test-api",
      category: "Utilities",
      app_type: "openapi",
      endpoint_url: "https://api.example.com/v1",
      auth_type: "api_key",
      auth_header_name: "X-API-Key",
      is_public: true,
    }),
  });
  assert.equal(adminMktCreate.status, 201);
  const adminMktApp = (await adminMktCreate.json()) as { id: string; slug: string };

  const adminMktDel = await apiFetch(`/api/v1/admin/marketplace/${adminMktApp.id}`, {
    method: "DELETE",
    cookie: adminCookie,
  });
  assert.equal(adminMktDel.status, 200);

  // 5. Marketplace seeded catalog + OpenAPI 3.0 scan-preview & scan-register
  const mktListRes = await apiFetch("/api/v1/marketplace/apps", { cookie: adminCookie });
  assert.equal(mktListRes.status, 200);
  const mktList = (await mktListRes.json()) as {
    apps: Array<{ id: string; slug: string; auth_type: string; app_type: string }>;
  };
  assert.ok(mktList.apps.length >= 5);
  assert.ok(mktList.apps.some((a) => a.id === "mkt_github_mcp"));

  const openapiSpec = {
    openapi: "3.0.3",
    info: { title: "Acme Billing API", version: "1.0.0" },
    servers: [{ url: "https://billing.example.com" }],
    paths: {
      "/invoices": {
        get: {
          operationId: "listInvoices",
          summary: "List billing invoices",
          parameters: [
            { name: "status", in: "query", schema: { type: "string" } },
          ],
        },
      },
      "/invoices/{id}": {
        delete: {
          summary: "Delete invoice",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
        },
      },
    },
  };

  const previewRes = await apiFetch("/api/v1/marketplace/scan-preview", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      app_type: "openapi",
      endpoint_url: "https://billing.example.com",
      openapi_spec: JSON.stringify(openapiSpec),
    }),
  });
  assert.equal(previewRes.status, 201);
  const previewJson = (await previewRes.json()) as {
    tools: Array<{ name: string }>;
    tool_count: number;
  };
  assert.equal(previewJson.tool_count, 2);
  assert.ok(previewJson.tools.some((t) => t.name === "listinvoices"));

  const regRes = await apiFetch("/api/v1/marketplace/scan-register", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Acme Billing",
      category: "Finance",
      app_type: "openapi",
      auth_type: "basic",
      endpoint_url: "https://billing.example.com",
      openapi_spec: JSON.stringify(openapiSpec),
    }),
  });
  assert.equal(regRes.status, 201);
  const regJson = (await regRes.json()) as {
    app: { id: string; slug: string; auth_type: string; app_type: string; tool_count: number };
    upstream: { id: string };
    gateway_id: string;
  };
  assert.equal(regJson.app.auth_type, "basic");
  assert.equal(regJson.app.app_type, "openapi");
  assert.equal(regJson.app.tool_count, 2);
  assert.ok(regJson.upstream.id);

  // 6. Re-install with Basic auth & bind to gateway, plus OAuth2 auth type install on a seeded app
  const installBasicRes = await apiFetch(`/api/v1/marketplace/apps/${regJson.app.id}/install`, {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      auth_type: "basic",
      username: "billing_svc",
      password: "super-secret-password",
      bind_to_gateway: true,
    }),
  });
  assert.equal(installBasicRes.status, 201);
  const installedBasic = (await installBasicRes.json()) as {
    installed: boolean;
    upstream: { id: string };
    gateway_id: string;
  };
  assert.equal(installedBasic.installed, true);
  assert.ok(installedBasic.upstream.id);
  assert.ok(installedBasic.gateway_id);

  const installOauthRes = await apiFetch("/api/v1/marketplace/apps/mkt_linear_mcp/install", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      auth_type: "oauth2",
      oauth_access_token: "oauth_access_token_xyz_123",
      manual_override: true,
      bind_to_gateway: true,
    }),
  });
  assert.equal(installOauthRes.status, 201);
  const installedOauth = (await installOauthRes.json()) as { installed: boolean; upstream: { id: string } };
  assert.equal(installedOauth.installed, true);
  assert.ok(installedOauth.upstream.id);

  // 7. Unified /mcp endpoint accepts mgw_ Gateway API keys and returns aggregated gateway tools
  const gwOverviewRes = await apiFetch("/api/v1/mcp/gateway/overview", { cookie: adminCookie });
  assert.equal(gwOverviewRes.status, 200);
  const gwOverview = (await gwOverviewRes.json()) as { active_gateway: { id: string } };

  const keyCreateRes = await apiFetch(`/api/v1/mcp/gateway/gateways/${gwOverview.active_gateway.id}/keys`, {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Unified /mcp Key",
      scopes: ["read", "write"],
    }),
  });
  assert.equal(keyCreateRes.status, 201);
  const keyData = (await keyCreateRes.json()) as { id: string; key: string };
  assert.ok(keyData.key.startsWith("mgw_"));

  const unifiedToolsRes = await apiFetch("/mcp", {
    method: "POST",
    cookie: "",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${keyData.key}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(unifiedToolsRes.status, 200);
  const unifiedToolsJson = (await unifiedToolsRes.json()) as {
    result: { tools: Array<{ name: string }> };
  };
  assert.ok(unifiedToolsJson.result.tools.some((t) => t.name.startsWith("momken__")));
  assert.ok(unifiedToolsJson.result.tools.some((t) => t.name.includes("__listinvoices")));

  // Cleanup
  await apiFetch(`/api/v1/mcp/gateway/keys/${keyData.id}`, { method: "DELETE", cookie: adminCookie });
  await apiFetch("/api/v1/marketplace/apps/mkt_linear_mcp/install", { method: "DELETE", cookie: adminCookie });
  await apiFetch(`/api/v1/marketplace/apps/${regJson.app.id}/install`, { method: "DELETE", cookie: adminCookie });
  await apiFetch(`/api/v1/marketplace/apps/${regJson.app.id}`, { method: "DELETE", cookie: adminCookie });
});

test("Platform-managed Official OAuth Apps flow: admin registry, 1-click install, PKCE popup callback, bind, and revoke", async () => {
  const prevAllowLocal = process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS;
  const prevAppUrl = process.env.APP_URL;
  process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS = "true";

  let revokeCalledWith = "";
  let capturedCodeChallenge = "";
  const mockOAuthServer = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "POST" && reqUrl.pathname === "/oauth/token") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const bodyStr = Buffer.concat(chunks).toString("utf8");
      const params = new URLSearchParams(bodyStr);
      const verifier = params.get("code_verifier") ?? "";
      const expectedChallenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      if (!verifier || (capturedCodeChallenge && expectedChallenge !== capturedCodeChallenge)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_grant", error_description: "PKCE mismatch" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          access_token: "gho_test_access_token_secret_999",
          refresh_token: "ghr_test_refresh_token_secret_888",
          expires_in: 3600,
          scope: "read:user repo",
          token_type: "bearer",
        }),
      );
      return;
    }
    if (req.method === "GET" && reqUrl.pathname === "/user") {
      const auth = req.headers.authorization ?? "";
      if (auth !== "Bearer gho_test_access_token_secret_999") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "42001", login: "octo-operator" }));
      return;
    }
    if (req.method === "POST" && reqUrl.pathname === "/oauth/revoke") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      revokeCalledWith = Buffer.concat(chunks).toString("utf8");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ revoked: true }));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise<void>((resolve) => mockOAuthServer.listen(0, "127.0.0.1", () => resolve()));
  const oauthAddr = mockOAuthServer.address() as { port: number };
  const oauthBase = `http://127.0.0.1:${oauthAddr.port}`;
  process.env.APP_URL = baseUrl;

  try {
    const adminCookie = await getAdminCookie();

    // 1. Seeded OAuth providers exist and never expose client_secret
    const listProvRes = await apiFetch("/api/v1/admin/oauth-providers", { cookie: adminCookie });
    assert.equal(listProvRes.status, 200);
    const providers = (await listProvRes.json()) as Array<{
      app_id: string;
      provider_key: string;
      provider_kind: string;
      callback_url: string;
      client_secret?: string;
    }>;
    assert.ok(providers.some((p) => p.app_id === "mkt_github_mcp" && p.provider_kind === "github_app"));
    assert.ok(providers.some((p) => p.app_id === "mkt_slack_mcp"));
    assert.ok(providers.some((p) => p.app_id === "mkt_linear_mcp"));
    assert.ok(providers.every((p) => p.client_secret === undefined));

    const origGithub = providers.find((p) => p.app_id === "mkt_github_mcp")!;

    // 2. Admin configures GitHub provider with encrypted secret pointing at local mock OAuth server
    const putProvRes = await apiFetch("/api/v1/admin/oauth-providers/mkt_github_mcp", {
      method: "PUT",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider_kind: "github_app",
        client_id: "Iv1.test_github_client_id",
        client_secret: "gh_client_secret_never_returned",
        authorize_url: `${oauthBase}/login/oauth/authorize`,
        token_url: `${oauthBase}/oauth/token`,
        userinfo_url: `${oauthBase}/user`,
        revoke_url: `${oauthBase}/oauth/revoke`,
        default_scopes: ["read:user", "repo"],
        use_pkce: true,
        enabled: true,
      }),
    });
    assert.equal(putProvRes.status, 200);
    const savedProv = (await putProvRes.json()) as {
      configured: boolean;
      source: string;
      has_client_secret: boolean;
      client_secret?: string;
      callback_url: string;
    };
    assert.equal(savedProv.configured, true);
    assert.equal(savedProv.source, "database");
    assert.equal(savedProv.has_client_secret, true);
    assert.equal(savedProv.client_secret, undefined);
    assert.equal(savedProv.callback_url, `${baseUrl}/api/v1/marketplace/oauth/callback`);

    // 3. Official app 1-click install works WITHOUT manual credentials
    const installRes = await apiFetch("/api/v1/marketplace/apps/mkt_github_mcp/install", {
      method: "POST",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(installRes.status, 201);
    const installJson = (await installRes.json()) as {
      installed: boolean;
      status: string;
      auth_mode: string;
    };
    assert.equal(installJson.installed, true);
    assert.equal(installJson.status, "installed");
    assert.equal(installJson.auth_mode, "managed_oauth");

    // 4. Start OAuth popup flow -> returns authorize URL with PKCE & sets nonce cookie
    const startRes = await apiFetch("/api/v1/marketplace/apps/mkt_github_mcp/oauth/start", {
      method: "POST",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 201);
    const startJson = (await startRes.json()) as { url: string; callback_url: string };
    const authUrl = new URL(startJson.url);
    const oauthState = authUrl.searchParams.get("state") ?? "";
    assert.ok(oauthState.length > 10);
    assert.equal(authUrl.origin, oauthBase);
    assert.equal(authUrl.searchParams.get("client_id"), "Iv1.test_github_client_id");
    assert.equal(authUrl.searchParams.get("redirect_uri"), `${baseUrl}/api/v1/marketplace/oauth/callback`);
    capturedCodeChallenge = authUrl.searchParams.get("code_challenge") ?? "";
    assert.ok(capturedCodeChallenge.length > 20);
    const nonceCookieLine = startRes.headers.getSetCookie().find((c) => c.startsWith("mkt_oauth_nonce="));
    assert.ok(nonceCookieLine);
    const nonceCookie = nonceCookieLine.split(";")[0];

    // 5. Reject callback without matching browser nonce cookie (returns 400 HTML error)
    const badCb = await apiFetch(
      `/api/v1/marketplace/oauth/callback?code=fake&state=${encodeURIComponent(oauthState)}`,
      { cookie: "" },
    );
    assert.equal(badCb.status, 400);
    const badHtml = await badCb.text();
    assert.ok(badHtml.includes("OAUTH_AUTH_ERROR"));

    // 6. Valid callback exchanges code with PKCE, fetches userinfo, creates connection, binds upstream, never leaks tokens
    const okCb = await apiFetch(
      `/api/v1/marketplace/oauth/callback?code=valid_code_123&state=${encodeURIComponent(oauthState)}`,
      { cookie: nonceCookie },
    );
    assert.equal(okCb.status, 200);
    assert.ok(okCb.headers.get("content-type")?.includes("text/html"));
    const okHtml = await okCb.text();
    assert.ok(okHtml.includes("OAUTH_AUTH_SUCCESS"));
    assert.equal(okHtml.includes("gho_test_access_token_secret_999"), false);
    assert.equal(okHtml.includes("ghr_test_refresh_token_secret_888"), false);

    // 7. Catalog reflects connected GitHub account (no secret tokens exposed)
    const catalogRes = await apiFetch("/api/v1/marketplace/apps", { cookie: adminCookie });
    assert.equal(catalogRes.status, 200);
    const catalog = (await catalogRes.json()) as {
      apps: Array<{
        id: string;
        source_type: string;
        auth_mode: string;
        install_status: string;
        connections: Array<{
          id: string;
          external_account_label: string;
          status: string;
          access_token?: string;
        }>;
      }>;
    };
    const ghApp = catalog.apps.find((a) => a.id === "mkt_github_mcp");
    assert.ok(ghApp);
    assert.equal(ghApp.source_type, "official");
    assert.equal(ghApp.auth_mode, "managed_oauth");
    assert.equal(ghApp.install_status, "connected");
    assert.equal(ghApp.connections.length, 1);
    assert.equal(ghApp.connections[0].external_account_label, "@octo-operator");
    assert.equal(ghApp.connections[0].status, "active");
    assert.equal(ghApp.connections[0].access_token, undefined);

    // 8. Disconnect revokes token remotely and removes connection
    const connId = ghApp.connections[0].id;
    const discRes = await apiFetch(`/api/v1/marketplace/apps/mkt_github_mcp/connections/${connId}`, {
      method: "DELETE",
      cookie: adminCookie,
    });
    assert.equal(discRes.status, 200);
    assert.ok(revokeCalledWith.includes("gho_test_access_token_secret_999"));

    // 9. Reset secret clears stored ciphertext
    const resetRes = await apiFetch("/api/v1/admin/oauth-providers/mkt_github_mcp/reset-secret", {
      method: "POST",
      cookie: adminCookie,
    });
    assert.ok(resetRes.status === 200 || resetRes.status === 201);
    const resetProv = (await resetRes.json()) as { has_client_secret: boolean; configured: boolean };
    assert.equal(resetProv.has_client_secret, false);
    assert.equal(resetProv.configured, false);

    // Restore original GitHub provider URLs and uninstall
    await apiFetch("/api/v1/admin/oauth-providers/mkt_github_mcp", {
      method: "PUT",
      cookie: adminCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider_kind: origGithub.provider_kind,
        client_id: "",
        authorize_url: "https://github.com/login/oauth/authorize",
        token_url: "https://github.com/login/oauth/access_token",
        userinfo_url: "https://api.github.com/user",
        revoke_url: "",
        default_scopes: ["read:user", "repo"],
        use_pkce: true,
        enabled: true,
      }),
    });
    await apiFetch("/api/v1/marketplace/apps/mkt_github_mcp/install", {
      method: "DELETE",
      cookie: adminCookie,
    });
  } finally {
    if (prevAllowLocal === undefined) {
      delete process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS;
    } else {
      process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS = prevAllowLocal;
    }
    if (prevAppUrl === undefined) {
      delete process.env.APP_URL;
    } else {
      process.env.APP_URL = prevAppUrl;
    }
    await new Promise<void>((resolve) => mockOAuthServer.close(() => resolve()));
  }
});

test("Quotas enforce hard blocks, billing APIs work, new official OAuth apps exist, admin creates users & force-disconnects, and test-tool executes", async () => {
  const adminCookie = await getAdminCookie();

  // 1. Newly seeded official OAuth apps exist in marketplace & admin OAuth providers
  const provRes = await apiFetch("/api/v1/admin/oauth-providers", { cookie: adminCookie });
  assert.equal(provRes.status, 200);
  const providers = (await provRes.json()) as Array<{ app_id: string; env_prefix: string }>;
  for (const appId of [
    "mkt_github_mcp",
    "mkt_slack_mcp",
    "mkt_linear_mcp",
    "mkt_notion_mcp",
    "mkt_jira_mcp",
    "mkt_google_mcp",
    "mkt_figma_mcp",
  ]) {
    assert.ok(providers.some((p) => p.app_id === appId), `Missing seeded OAuth provider for ${appId}`);
  }

  // 2. Admin overview includes real 7-day usage_series and plan_distribution
  const ovRes = await apiFetch("/api/v1/admin/overview", { cookie: adminCookie });
  assert.equal(ovRes.status, 200);
  const ov = (await ovRes.json()) as {
    usage_series: Array<{ date: string; calls: number; blocked: number }>;
    plan_distribution: Array<{ plan_id: string; subscribers: number }>;
  };
  assert.equal(ov.usage_series.length, 7);
  assert.ok(ov.plan_distribution.length >= 1);

  // 3. Create a fresh user on the Free plan via Admin API
  const testEmail = `quota-test-${Date.now()}@example.com`;
  const testPass = "QuotaTestPass!123";
  const createUserRes = await apiFetch("/api/v1/admin/users", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Quota Tester",
      email: testEmail,
      password: testPass,
      role: "user",
      plan_id: "plan_free",
    }),
  });
  assert.equal(createUserRes.status, 201);
  const createdUser = (await createUserRes.json()) as { id: string; email: string; plan_id: string };
  assert.equal(createdUser.plan_id, "plan_free");

  // Sign in as the Free user
  const userLogin = await apiFetch("/api/v1/auth/login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, password: testPass }),
  });
  assert.equal(userLogin.status, 200);
  const userCookie = extractSessionCookie(userLogin);
  assert.ok(userCookie);

  // 4. Billing endpoints return real Free plan limits, plans list, connections, and upgrade request
  const sumRes = await apiFetch("/api/v1/billing/summary", { cookie: userCookie });
  assert.equal(sumRes.status, 200);
  const summary = (await sumRes.json()) as {
    plan: { plan_id: string; max_devices: number; max_gateways: number; max_upstreams: number };
    usage_series: Array<{ date: string }>;
  };
  assert.equal(summary.plan.plan_id, "plan_free");
  assert.equal(summary.plan.max_devices, 3);
  assert.equal(summary.plan.max_gateways, 1);
  assert.equal(summary.plan.max_upstreams, 3);
  assert.equal(summary.usage_series.length, 7);

  const plansRes = await apiFetch("/api/v1/billing/plans", { cookie: userCookie });
  assert.equal(plansRes.status, 200);
  const plans = (await plansRes.json()) as Array<{ id: string }>;
  assert.ok(plans.length >= 2);

  const upgReqRes = await apiFetch("/api/v1/billing/request-upgrade", {
    method: "POST",
    cookie: userCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan_id: plans.find((p) => p.id !== "plan_free")?.id ?? "plan_pro" }),
  });
  assert.equal(upgReqRes.status, 200);

  // 5. Hard block: Free user has max_gateways = 1 (auto-provisioned default gateway counts as 1)
  const gwOverRes = await apiFetch("/api/v1/mcp/gateway/gateways", {
    method: "POST",
    cookie: userCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Second Gateway", slug: "second-gw" }),
  });
  assert.equal(gwOverRes.status, 403);
  const gwOver = (await gwOverRes.json()) as { code?: string; upgrade_url?: string };
  assert.equal(gwOver.code, "PLAN_QUOTA_EXCEEDED");
  assert.equal(gwOver.upgrade_url, "/settings/billing");

  // 6. Live MCP Tool Tester executes built-in momken__list_devices
  const gwOverviewRes = await apiFetch("/api/v1/mcp/gateway/overview", { cookie: userCookie });
  assert.equal(gwOverviewRes.status, 200);
  const gwOverview = (await gwOverviewRes.json()) as { active_gateway: { id: string } };
  const testToolRes = await apiFetch(
    `/api/v1/mcp/gateway/gateways/${gwOverview.active_gateway.id}/test-tool`,
    {
      method: "POST",
      cookie: userCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tool_name: "momken__list_devices",
        arguments: {},
        scopes: ["read"],
      }),
    },
  );
  assert.ok(testToolRes.status === 200 || testToolRes.status === 201);
  const toolResult = (await testToolRes.json()) as {
    http_status: number;
    latency_ms: number;
    trace_id: string | null;
    verdict: string;
  };
  assert.equal(toolResult.http_status, 200);
  assert.ok(toolResult.latency_ms >= 0);
  assert.ok(toolResult.trace_id);
  assert.ok(toolResult.verdict);

  // 7. Hard block: Free user max_devices = 3
  // @ts-expect-error Compiled JS output has declarations disabled
  const { getDatabase } = (await import("../dist/db/index.js")) as typeof import("../src/db");
  const { sqlite } = getDatabase();
  const nowIso = new Date().toISOString();
  for (let i = 1; i <= 3; i += 1) {
    sqlite
      .prepare(
        "INSERT INTO hosts (id, user_id, name, hostname, port, username, auth_type, notes, created_at, updated_at) VALUES (?, ?, ?, ?, 22, 'root', 'agent', '', ?, ?)",
      )
      .run(`qhost_${Date.now()}_${i}`, createdUser.id, `Node ${i}`, `n${i}.example.com`, nowIso, nowIso);
  }
  const devOverRes = await apiFetch("/api/v1/agents/enrollments", {
    method: "POST",
    cookie: userCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "fourth-device" }),
  });
  assert.equal(devOverRes.status, 403);
  const devOver = (await devOverRes.json()) as { code?: string; upgrade_url?: string };
  assert.equal(devOver.code, "PLAN_QUOTA_EXCEEDED");
  assert.equal(devOver.upgrade_url, "/settings/billing");

  // 8. Hard block: Free user max_upstreams = 3 (builtin excluded)
  for (let i = 1; i <= 3; i += 1) {
    sqlite
      .prepare(
        "INSERT INTO mcp_gateway_upstreams (id, user_id, name, slug, transport, endpoint_url, auth_type, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, 'streamable_http', ?, 'none', 1, ?, ?)",
      )
      .run(
        `qup_${Date.now()}_${i}`,
        createdUser.id,
        `Ext ${i}`,
        `ext-${i}`,
        `https://example-${i}.com/mcp`,
        nowIso,
        nowIso,
      );
  }
  const upOverRes = await apiFetch("/api/v1/mcp/gateway/upstreams", {
    method: "POST",
    cookie: userCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Fourth Upstream",
      slug: "ext-4",
      transport: "streamable_http",
      endpoint_url: "https://example-4.com/mcp",
      gateway_id: gwOverview.active_gateway.id,
    }),
  });
  assert.equal(upOverRes.status, 403);
  const upOver = (await upOverRes.json()) as { code?: string; upgrade_url?: string };
  assert.equal(upOver.code, "PLAN_QUOTA_EXCEEDED");
  assert.equal(upOver.upgrade_url, "/settings/billing");

  // 9. Admin list + force-disconnect OAuth connection
  const fakeConnId = `conn_force_${Date.now()}`;
  sqlite
    .prepare(
      "INSERT INTO app_connections (id, user_id, app_id, label, external_account_id, external_account_label, granted_scopes, access_token_ciphertext, refresh_token_ciphertext, status, last_error, created_at, updated_at) VALUES (?, ?, 'mkt_github_mcp', 'Test', '123', '@temp-acct', '[]', 'enc', '', 'active', '', ?, ?)",
    )
    .run(fakeConnId, createdUser.id, nowIso, nowIso);

  const listConnsRes = await apiFetch("/api/v1/admin/oauth-connections", { cookie: adminCookie });
  assert.equal(listConnsRes.status, 200);
  const adminConns = (await listConnsRes.json()) as Array<{ id: string }>;
  assert.ok(adminConns.some((c) => c.id === fakeConnId));

  const forceDiscRes = await apiFetch(`/api/v1/admin/oauth-connections/${fakeConnId}`, {
    method: "DELETE",
    cookie: adminCookie,
  });
  assert.equal(forceDiscRes.status, 200);
  const afterConnsRes = await apiFetch("/api/v1/admin/oauth-connections", { cookie: adminCookie });
  const afterConns = (await afterConnsRes.json()) as Array<{ id: string }>;
  assert.ok(!afterConns.some((c) => c.id === fakeConnId));

  // Cleanup synthetic test records
  sqlite.prepare("DELETE FROM mcp_gateway_upstreams WHERE user_id = ?").run(createdUser.id);
  sqlite.prepare("DELETE FROM hosts WHERE user_id = ?").run(createdUser.id);
  sqlite.prepare("DELETE FROM users WHERE id = ?").run(createdUser.id);
});

test("admin system-status enforces RBAC and reports live uptime, sqlite latency, and redis state", async () => {
  const adminCookie = await getAdminCookie();
  const unauthRes = await apiFetch("/api/v1/admin/system-status", { cookie: "" });
  assert.equal(unauthRes.status, 401);

  const nonAdminEmail = `status-user-${Date.now()}@example.com`;
  const createRes = await apiFetch("/api/v1/admin/users", {
    method: "POST",
    cookie: adminCookie,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Status Operator",
      email: nonAdminEmail,
      password: "OperatorPassword#2026!",
      role: "user",
    }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { id: string };

  const loginRes = await apiFetch("/api/v1/auth/login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: nonAdminEmail,
      password: "OperatorPassword#2026!",
    }),
  });
  assert.equal(loginRes.status, 200);
  const setCookie = loginRes.headers.get("set-cookie") ?? "";
  const operatorCookie = setCookie.split(";")[0] ?? "";

  const forbiddenRes = await apiFetch("/api/v1/admin/system-status", { cookie: operatorCookie });
  assert.equal(forbiddenRes.status, 403);

  const prevRedisUrl = process.env.REDIS_URL;
  delete process.env.REDIS_URL;
  try {
    const okRes = await apiFetch("/api/v1/admin/system-status", { cookie: adminCookie });
    assert.equal(okRes.status, 200);
    const body = (await okRes.json()) as {
      overall_status: string;
      checked_at: string;
      uptime_seconds: number;
      started_at: string;
      database: { engine: string; status: string; latency_ms: number | null };
      redis: { configured: boolean; status: string; latency_ms: number | null; error_code: string | null };
    };
    assert.equal(body.overall_status, "healthy");
    assert.ok(body.uptime_seconds >= 0);
    assert.ok(Date.parse(body.checked_at) > 0);
    assert.ok(Date.parse(body.started_at) > 0);
    assert.equal(body.database.engine, "sqlite");
    assert.equal(body.database.status, "connected");
    assert.equal(typeof body.database.latency_ms, "number");
    assert.ok((body.database.latency_ms ?? -1) >= 0);
    assert.equal(body.redis.configured, false);
    assert.equal(body.redis.status, "not_configured");
    assert.equal(body.redis.latency_ms, null);
    assert.equal(body.redis.error_code, null);
  } finally {
    if (prevRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = prevRedisUrl;
    // @ts-expect-error Compiled JS output has declarations disabled
    const { getDatabase } = (await import("../dist/db/index.js")) as typeof import("../src/db");
    const { sqlite } = getDatabase();
    sqlite.prepare("DELETE FROM users WHERE id = ?").run(created.id);
  }
});
