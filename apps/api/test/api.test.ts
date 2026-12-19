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
process.env.SQLITE_DB_PATH = dbPath;
process.env.CREDENTIAL_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.DEMO_LOGIN_ENABLED = "true";
process.env.REGISTRATION_MODE = "open";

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
});

test("registration, login, me, and demo-login set authenticated SQLite sessions", async () => {
  const unauth = await apiFetch("/api/v1/auth/me", { cookie: "" });
  assert.equal(unauth.status, 401);

  const reg = await apiFetch("/api/v1/auth/register", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "operator@example.com",
      display_name: "Operator",
      password: "SuperStrongPassword#2026!",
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
      email: "operator@example.com",
      password: "SuperStrongPassword#2026!",
    }),
  });
  assert.equal(dup.status, 409);

  const demo = await apiFetch("/api/demo-login", { method: "POST", cookie: "" });
  assert.equal(demo.status, 200);
  sessionCookie = extractSessionCookie(demo);
  assert.ok(sessionCookie.startsWith("momken_session="));

  const me = await apiFetch("/api/v1/auth/me");
  assert.equal(me.status, 200);
  const meJson = (await me.json()) as { email: string; authenticated: boolean };
  assert.equal(meJson.authenticated, true);
  assert.equal(meJson.email, "admin@momken.local");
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
  const hostListRes = await apiFetch("/api/v1/hosts");
  const existingHosts = (await hostListRes.json()) as Array<{ id: string }>;
  const targetHostId = existingHosts[0].id;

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
  assert.ok(toolsJson.result.tools.length >= 60);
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
      allowed_operations: ["systemd.unit.restart"],
    }),
  });
  assert.equal(putPolicy.status, 200);
  const policyData = (await putPolicy.json()) as { signing_public_key_base64: string };

  const reqApproval = await apiFetch(`/api/v1/hosts/${targetHostId}/privileged-approvals`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actor_id: execTokJson.item.id,
      operation: "systemd.unit.restart",
      arguments: { unit: "momken-terminal-agent.service" },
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

test("demo accounts list and multi-account login flow", async () => {
  // 1. GET /api/v1/auth/demo-accounts returns 3 seeded accounts
  const demoListRes = await apiFetch("/api/v1/auth/demo-accounts", { cookie: "" });
  assert.equal(demoListRes.status, 200);
  const demoListData = (await demoListRes.json()) as {
    enabled: boolean;
    accounts: Array<{ id: string; email: string; role: string }>;
  };
  assert.equal(demoListData.enabled, true);
  assert.equal(demoListData.accounts.length, 3);
  assert.equal(demoListData.accounts[0].id, "admin");
  assert.equal(demoListData.accounts[1].id, "devops");
  assert.equal(demoListData.accounts[2].id, "auditor");

  // 2. Demo login as DevOps
  const devopsLogin = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "devops" }),
  });
  assert.equal(devopsLogin.status, 200);
  const devopsCookie = extractSessionCookie(devopsLogin);
  assert.ok(devopsCookie);
  const devopsMe = await apiFetch("/api/v1/auth/me", { cookie: devopsCookie });
  assert.equal(devopsMe.status, 200);
  const devopsUser = (await devopsMe.json()) as { email: string; role: string };
  assert.equal(devopsUser.email, "devops@momken.local");

  // DevOps has seeded remote jobs and hosts
  const devopsJobs = await apiFetch("/api/v1/jobs", { cookie: devopsCookie });
  assert.equal(devopsJobs.status, 200);
  const devopsJobsData = (await devopsJobs.json()) as unknown[];
  assert.ok(devopsJobsData.length >= 1);

  // 3. Demo login as Auditor
  const auditorLogin = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "auditor" }),
  });
  assert.equal(auditorLogin.status, 200);
  const auditorCookie = extractSessionCookie(auditorLogin);
  assert.ok(auditorCookie);
  const auditorMe = await apiFetch("/api/v1/auth/me", { cookie: auditorCookie });
  assert.equal(auditorMe.status, 200);
  const auditorUser = (await auditorMe.json()) as { email: string; role: string };
  assert.equal(auditorUser.email, "auditor@momken.local");
  assert.equal(auditorUser.role, "auditor");

  // Auditor has seeded hosts and host-key history
  const auditorHosts = await apiFetch("/api/v1/hosts", { cookie: auditorCookie });
  assert.equal(auditorHosts.status, 200);
  const auditorHostsData = (await auditorHosts.json()) as Array<{ id: string; name: string }>;
  assert.ok(auditorHostsData.length >= 1);

  const complianceHost = auditorHostsData.find((h) => h.name.includes("compliance"));
  assert.ok(complianceHost);
  const keyHistory = await apiFetch(`/api/v1/hosts/${complianceHost.id}/security-events`, {
    cookie: auditorCookie,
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

test("extended process, systemd, nginx, coolify parsers and command validators enforce safety", async () => {
  // @ts-expect-error Compiled JS output has declarations disabled
  const mod = (await import("../dist/modules/monitoring.service.js")) as typeof import("../src/modules/monitoring.service");

  const procs = mod.parseExtendedProcessList(
    "  142     1 www-data S    12.5  3.1 04:12 nginx: worker process\n  991   142 postgres Ss    4.0  8.4 10:00 /usr/lib/postgresql/16/bin/postgres\n",
  );
  assert.equal(procs.length, 2);
  assert.equal(procs[0].pid, 142);
  assert.equal(procs[0].elapsed, "04:12");
  assert.equal(procs[0].command, "nginx: worker process");

  assert.equal(mod.processSignalCommand(142, "SIGTERM"), "kill -s SIGTERM 142");
  assert.throws(() => mod.processSignalCommand(1, "SIGTERM"));
  assert.throws(() => mod.processSignalCommand(0, "SIGTERM"));
  assert.throws(() => mod.processSignalCommand(142, "SIGKILL"));

  assert.equal(mod.validateSystemdUnit("nginx"), "nginx.service");
  assert.equal(mod.hostSystemdActionCommand("nginx", "reload"), "systemctl reload --no-block -- 'nginx.service'");
  assert.throws(() => mod.validateSystemdUnit("-bad-flag"));
  assert.throws(() => mod.validateSystemdUnit("nginx;rm -rf /"));
  assert.throws(() => mod.hostSystemdActionCommand("nginx", "mask"));

  const nginx = mod.parseNginxInspection(
    [
      "__NGINX_META__",
      "installed=true",
      "version=nginx version: nginx/1.24.0",
      "service_status=active",
      "__NGINX_TEST__",
      "nginx: configuration file /etc/nginx/nginx.conf test is successful",
      "__TEST_EXIT__=0",
      "__NGINX_SITES__",
      "momken.conf\t/etc/nginx/sites-available/momken.conf\ttrue\tmomken.local www.momken.local\t80,443 ssl\thttp://127.0.0.1:3000",
      "__NGINX_LOGS__",
      "2026/12/17 10:00:00 [warn] upstream delayed",
    ].join("\n"),
  );
  assert.equal(nginx.installed, true);
  assert.equal(nginx.config_valid, true);
  assert.equal(nginx.sites.length, 1);
  assert.deepEqual(nginx.sites[0].server_names, ["momken.local", "www.momken.local"]);
  assert.deepEqual(nginx.sites[0].upstreams, ["http://127.0.0.1:3000"]);
  assert.equal(mod.nginxActionCommand("reload"), "nginx -t 2>&1 && systemctl reload nginx");
  assert.throws(() => mod.nginxActionCommand("purge"));

  const coolify = mod.parseCoolifyInspection(
    [
      "__COOLIFY_META__",
      "data_dir=true",
      "__COOLIFY_CONTAINERS__",
      "c1\tghcr.io/coollabsio/coolify:latest\tcoolify\tUp 4 hours\t8000->8080/tcp\t\t\t",
      "c2\ttraefik:v3.0\tcoolify-proxy\tUp 4 hours\t80,443/tcp\t\t\t",
      "c3\tnode:22-alpine\tmy-web-app\tUp 1 hour\t3000/tcp\ttrue\tapp-42\tapplication",
    ].join("\n"),
  );
  assert.equal(coolify.installed, true);
  assert.equal(coolify.proxy_running, true);
  assert.equal(coolify.core_containers.length, 2);
  assert.equal(coolify.managed_containers.length, 1);
  assert.equal(coolify.managed_containers[0].application_id, "app-42");

  assert.equal(mod.devicePowerCommand("reboot"), "systemctl reboot --no-wall || reboot");
  assert.throws(() => mod.devicePowerCommand("shutdown"));
});

test("proxy hub discovery parser and nginx reverse proxy generator enforce safety", async () => {
  // @ts-expect-error Compiled JS output has declarations disabled
  const proxyMod = (await import("../dist/modules/proxy-hub.service.js")) as typeof import("../src/modules/proxy-hub.service");

  const sampleRaw = [
    "__DISCOVER_PORTS__",
    "LISTEN 0 128 0.0.0.0:3000 0.0.0.0:* users:((\"node\",pid=4100,fd=18))",
    "LISTEN 0 128 127.0.0.1:5432 0.0.0.0:* users:((\"postgres\",pid=1020,fd=5))",
    "LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:((\"sshd\",pid=800,fd=3))",
    "__DISCOVER_DOCKER__",
    "c1\tcoolify-web\tnode:22\t0.0.0.0:3000->3000/tcp\tUp 2 hours",
    "c2\tredis-cache\tredis:7\t6379/tcp\tUp 2 hours",
    "__DISCOVER_NGINX__",
    "app.conf\t/etc/nginx/sites-available/app.conf\ttrue\tapp.momken.dev\t80\thttp://127.0.0.1:3000",
  ].join("\n");

  const parsed = proxyMod.parseProxyHubDiscovery(sampleRaw);
  assert.equal(parsed.total_listening >= 3, true);

  const nodeSrv = parsed.services.find((s) => s.port === 3000);
  assert.ok(nodeSrv);
  assert.equal(nodeSrv.is_proxied, true);
  assert.equal(nodeSrv.proxy_domain, "app.momken.dev");
  assert.equal(nodeSrv.category, "control_plane");

  const pgSrv = parsed.services.find((s) => s.port === 5432);
  assert.ok(pgSrv);
  assert.equal(pgSrv.is_proxied, false);
  assert.equal(pgSrv.category, "database");

  const snippet = proxyMod.generateNginxReverseProxyConfig({
    domain: "portal.example.com",
    port: 3000,
    websocket: true,
  });
  assert.ok(snippet.config.includes("server_name portal.example.com;"));
  assert.ok(snippet.config.includes("proxy_pass http://127.0.0.1:3000;"));
  assert.ok(snippet.config.includes("proxy_set_header Upgrade $http_upgrade;"));

  assert.throws(() =>
    proxyMod.generateNginxReverseProxyConfig({ domain: "", port: 3000 }),
  );
  assert.throws(() =>
    proxyMod.generateNginxReverseProxyConfig({ domain: "test.com", port: 99999 }),
  );
  assert.throws(() =>
    proxyMod.generateNginxReverseProxyConfig({ domain: "test.com; return 200;", port: 3000 }),
  );
  assert.throws(() =>
    proxyMod.generateNginxReverseProxyConfig({ domain: "test.com", port: 3000, upstreamHost: "127.0.0.1; include /etc/passwd;" }),
  );
  assert.throws(() =>
    proxyMod.generateNginxReverseProxyConfig({ domain: "test.com", port: 3000, maxBodySize: "50M;\nadd_header X 1" }),
  );
});

test("webhooks API handles endpoint creation, secret masking, SSRF blocking, test dispatch, deliveries, and deletion", async () => {
  const demoLogin = await apiFetch("/api/demo-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: "admin" }),
  });
  assert.equal(demoLogin.status, 200);
  const cookie = extractSessionCookie(demoLogin);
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
  const login = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "admin" }),
  });
  const cookie = extractSessionCookie(login);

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

test("proxy hub deploy script enforces validation, base64 staging, nginx -t, and rollback", async () => {
  // @ts-expect-error Compiled JS output has declarations disabled
  const proxyHub = (await import("../dist/modules/proxy-hub.service.js")) as typeof import("../src/modules/proxy-hub.service");

  const built = proxyHub.buildNginxDeployScript({
    domain: "app.example.com",
    port: 3000,
    upstreamHost: "127.0.0.1",
    websocket: true,
    maxBodySize: "25M",
    nonce: "abc123",
  });
  assert.equal(built.filePath, "/etc/nginx/sites-available/app.example.com.conf");
  assert.equal(built.enabledPath, "/etc/nginx/sites-enabled/app.example.com.conf");
  assert.ok(built.script.includes("base64 -d"));
  assert.ok(built.script.includes("nginx -t"));
  assert.ok(built.script.includes("__DEPLOY_STATUS__=rolled_back"));
  assert.ok(built.script.includes("__DEPLOY_STATUS__=deployed"));

  // Rejects path traversal / injection attempts
  assert.throws(() =>
    proxyHub.buildNginxDeployScript({
      domain: "../evil.conf",
      port: 3000,
    }),
  );
  assert.throws(() =>
    proxyHub.buildNginxDeployScript({
      domain: "ok.example.com; id",
      port: 3000,
    }),
  );

  // Output parser accurately reports rollback vs deployed
  const rb = proxyHub.parseNginxDeployOutput("__DEPLOY_STATUS__=rolled_back\nsyntax error", 1);
  assert.equal(rb.status, "rolled_back");
  assert.equal(rb.rolled_back, true);
  assert.equal(rb.output, "syntax error");

  const ok = proxyHub.parseNginxDeployOutput("__DEPLOY_STATUS__=deployed\nnginx: configuration file ok", 0);
  assert.equal(ok.status, "deployed");
  assert.equal(ok.rolled_back, false);
});

test("unified audit endpoint filters results and omits sensitive fields", async () => {
  const login = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "admin" }),
  });
  const cookie = extractSessionCookie(login);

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
  const adminLogin = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "admin" }),
  });
  const adminCookie = extractSessionCookie(adminLogin);

  const devopsLogin = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "devops" }),
  });
  const devopsCookie = extractSessionCookie(devopsLogin);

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

  // Fetch an admin host and assign folder + tags (with normalization & dedupe)
  const hostsRes = await apiFetch("/api/v1/hosts", { cookie: adminCookie });
  const hostsList = (await hostsRes.json()) as Array<{ id: string }>;
  assert.ok(hostsList.length >= 1);
  const hostId = hostsList[0].id;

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
  const devopsHostsRes = await apiFetch("/api/v1/hosts", { cookie: devopsCookie });
  const devopsHosts = (await devopsHostsRes.json()) as Array<{ id: string }>;
  if (devopsHosts.length > 0) {
    const crossRes = await apiFetch(`/api/v1/hosts/${devopsHosts[0].id}/organization`, {
      method: "PUT",
      cookie: devopsCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder_id: folder.id }),
    });
    assert.equal(crossRes.status, 400);
  }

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
});

test("job templates CRUD and batch job validation enforce safety and ownership", async () => {
  const login = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "admin" }),
  });
  const cookie = extractSessionCookie(login);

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
  const login = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "admin" }),
  });
  assert.equal(login.status, 200);
  const cookie = extractSessionCookie(login);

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
  const login = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "admin" }),
  });
  assert.equal(login.status, 200);
  const cookie = extractSessionCookie(login);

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
  const login = await apiFetch("/api/demo-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "devops" }),
  });
  assert.equal(login.status, 200);
  const cookie = extractSessionCookie(login);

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
  const unauthPublic = await apiFetch("/mcp/gateway", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(unauthPublic.status, 401);

  const login = await apiFetch("/api/demo-login", {
    method: "POST",
    cookie: "",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account: "admin" }),
  });
  assert.equal(login.status, 200);
  const cookie = extractSessionCookie(login);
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
  assert.equal(overview.active_gateway.endpoint_path, "/mcp/gateway");
  const builtinUpstream = overview.upstreams.find((u) => u.transport === "builtin");
  assert.ok(builtinUpstream);
  assert.ok(builtinUpstream.tool_count >= 10);
  assert.ok(overview.aggregated_tools.some((t) => t.namespaced_name === "momken__list_devices"));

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

    const initRes = await apiFetch("/mcp/gateway", {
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

    const listRes = await apiFetch("/mcp/gateway", {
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

    const deniedCall = await apiFetch("/mcp/gateway", {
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

    const pendingCall = await apiFetch("/mcp/gateway", {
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

    const approvedCall = await apiFetch("/mcp/gateway", {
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

    const builtinCall = await apiFetch("/mcp/gateway/default", {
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
    const fwLeakCall = await apiFetch("/mcp/gateway", {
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

    const fwSsrfCall = await apiFetch("/mcp/gateway", {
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
    // Also test OAuth2 Protected Resource metadata & OAuth2 PKCE token on /mcp/gateway + per-client policy
    const metaRes = await apiFetch("/.well-known/oauth-protected-resource/mcp/gateway", { cookie: "" });
    assert.equal(metaRes.status, 200);
    const metaJson = (await metaRes.json()) as { resource: string; authorization_servers: string[] };
    assert.ok(metaJson.resource.endsWith("/mcp/gateway"));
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
    const oauthDeniedCall = await apiFetch("/mcp/gateway", {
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

    // 7. Federated resources/list & resources/read (including inbound response secret redaction!)
    const resListCall = await apiFetch("/mcp/gateway", {
      method: "POST",
      cookie: "",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyData.key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "resources/list" }),
    });
    const resListJson = (await resListCall.json()) as {
      result: { resources: Array<{ uri: string }> };
    };
    assert.ok(resListJson.result.resources.some((r) => r.uri.startsWith("gw://momken/")));
    assert.ok(resListJson.result.resources.some((r) => r.uri.startsWith("gw://github/")));

    const githubResUri = resListJson.result.resources.find((r) => r.uri.startsWith("gw://github/"))!.uri;
    const resReadCall = await apiFetch("/mcp/gateway", {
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

    // 8. Virtual per-server endpoint (/mcp/gateway/default/s/github) exposes unprefixed tools and redacts responses
    const virtualListCall = await apiFetch("/mcp/gateway/default/s/github", {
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

    const virtualCall = await apiFetch("/mcp/gateway/default/s/github", {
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

    // 9. Circuit breaker opens after threshold failures and recovers via reset-circuit endpoint
    for (let attempt = 0; attempt < 2; attempt++) {
      await apiFetch("/mcp/gateway/default/s/github", {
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
    const circuitBlockedCall = await apiFetch("/mcp/gateway/default/s/github", {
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





