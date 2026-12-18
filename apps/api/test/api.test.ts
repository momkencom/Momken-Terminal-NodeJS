import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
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

test("hosts CRUD, jump-host validation, and SSH config parse/export", async () => {
  const createJump = await apiFetch("/api/v1/hosts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "bastion",
      hostname: "10.10.0.10",
      port: 22,
      username: "ops",
      auth_type: "password",
      credential: "bastion-password-123",
    }),
  });
  assert.equal(createJump.status, 201);
  const bastion = (await createJump.json()) as { id: string; has_credential?: boolean };
  assert.ok(bastion.id);

  const createTarget = await apiFetch("/api/v1/hosts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "app-node",
      hostname: "10.10.0.20",
      port: 22,
      username: "deploy",
      auth_type: "password",
      credential: "app-password-123",
      jump_host_id: bastion.id,
    }),
  });
  assert.equal(createTarget.status, 201);
  const appNode = (await createTarget.json()) as { id: string };
  assert.ok(appNode.id);

  // Reject unknown jump_host_id
  const badJumpRes = await apiFetch("/api/v1/hosts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "bad-hop",
      hostname: "10.10.0.30",
      port: 22,
      username: "ops",
      auth_type: "password",
      credential: "bad-password-123",
      jump_host_id: "non-existent-host-id",
    }),
  });
  assert.equal(badJumpRes.status, 400);

  // Parse SSH config
  const parsedRes = await apiFetch("/api/v1/ssh-config/parse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      config: "Host prod-web\n  HostName 192.0.2.50\n  Port 2222\n  User ubuntu\n",
    }),
  });
  assert.equal(parsedRes.status, 200);
  const parsed = (await parsedRes.json()) as Array<{ alias: string; port: number }>;
  assert.equal(parsed[0].alias, "prod-web");
  assert.equal(parsed[0].port, 2222);

  // Export SSH config
  const exported = await apiFetch("/api/v1/ssh-config/export");
  assert.equal(exported.status, 200);
  const exportedText = await exported.text();
  assert.match(exportedText, /Host bastion/);
  assert.match(exportedText, /ProxyJump bastion/);
});

test("SSH keys generate Ed25519 without leaking private keys on list, and secrets vault encrypts values", async () => {
  const keyRes = await apiFetch("/api/v1/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "ci-ed25519" }),
  });
  assert.equal(keyRes.status, 201);
  const keyJson = (await keyRes.json()) as {
    key: { id: string; key_type: string };
    private_key?: string;
  };
  assert.equal(keyJson.key.key_type, "ssh-ed25519");
  assert.ok(keyJson.private_key?.includes("OPENSSH PRIVATE KEY"));

  const listKeysRes = await apiFetch("/api/v1/keys");
  assert.equal(listKeysRes.status, 200);
  const keyList = (await listKeysRes.json()) as Array<Record<string, unknown>>;
  assert.ok(keyList.length >= 1);
  assert.equal("private_key" in keyList[0], false);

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
  assert.equal(keyHistory.status, 200);
  const keyHistoryData = (await keyHistory.json()) as { key_history?: unknown[] };
  assert.ok(keyHistoryData);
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
});

test("webhooks API handles endpoint creation, test dispatch, deliveries, and deletion", async () => {
  const demoLogin = await apiFetch("/api/demo-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: "admin" }),
  });
  assert.equal(demoLogin.status, 200);
  const cookie = extractSessionCookie(demoLogin);
  assert.ok(cookie);

  // 1. Create webhook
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
  const created = (await createRes.json()) as { id: string; url: string; secret: string };
  assert.ok(created.id);
  assert.equal(created.url, "https://httpbin.org/post");
  assert.ok(created.secret.startsWith("whsec_"));

  // 2. List webhooks
  const listRes = await apiFetch("/api/v1/webhooks", { cookie });
  assert.equal(listRes.status, 200);
  const list = (await listRes.json()) as Array<{ id: string }>;
  assert.ok(list.some((w) => w.id === created.id));

  // 3. Update webhook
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
  const updated = (await updateRes.json()) as { description: string; enabled: boolean };
  assert.equal(updated.description, "Updated Alert Channel");
  assert.equal(updated.enabled, false);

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


