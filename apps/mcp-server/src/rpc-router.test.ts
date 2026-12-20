import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import Database from "better-sqlite3";
// @ts-expect-error Compiled JS output
import {
  MomkenMcpRpcRouter,
  SqliteMcpPlatformDataSource,
  createMcpHttpServer,
} from "../dist/index.js";
import type { McpCallerContext } from "./types.ts";

function createTestSqlite() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, name TEXT);
    CREATE TABLE hosts (
      id TEXT PRIMARY KEY, user_id TEXT, name TEXT, hostname TEXT,
      connection_type TEXT, agent_last_seen_at TEXT, agent_version TEXT, tags TEXT
    );
    CREATE TABLE remote_jobs (id TEXT PRIMARY KEY, user_id TEXT, started_at TEXT);
    CREATE TABLE resource_alert_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, host_id TEXT, alert_key TEXT,
      metric TEXT, severity TEXT, value REAL, threshold REAL, message TEXT, status TEXT,
      first_seen_at TEXT, last_seen_at TEXT, acknowledged_at TEXT, acknowledged_by TEXT, resolved_at TEXT
    );
    CREATE TABLE app_marketplace_items (
      id TEXT PRIMARY KEY, publisher_id TEXT, name TEXT, slug TEXT, category TEXT,
      app_type TEXT, source_type TEXT, auth_mode TEXT, description TEXT, endpoint_url TEXT,
      requested_scopes TEXT, discovered_tools TEXT, verified INTEGER, is_public INTEGER, downloads_count INTEGER
    );
    CREATE TABLE app_marketplace_installs (
      id TEXT PRIMARY KEY, user_id TEXT, app_id TEXT, upstream_id TEXT, gateway_id TEXT, connection_id TEXT, status TEXT
    );
    CREATE TABLE app_connections (
      id TEXT PRIMARY KEY, user_id TEXT, app_id TEXT, label TEXT, external_account_label TEXT,
      status TEXT, granted_scopes TEXT, expires_at TEXT, created_at TEXT
    );
    CREATE TABLE mcp_gateways (
      id TEXT PRIMARY KEY, user_id TEXT, name TEXT, slug TEXT, default_policy TEXT,
      include_builtin_tools INTEGER, rate_limit_per_min INTEGER, enabled INTEGER, firewall_config TEXT, created_at TEXT
    );
    CREATE TABLE mcp_gateway_upstreams (
      id TEXT PRIMARY KEY, user_id TEXT, name TEXT, slug TEXT, transport TEXT, endpoint_url TEXT,
      auth_type TEXT, enabled INTEGER, health_status TEXT, circuit_state TEXT, circuit_opened_at TEXT,
      consecutive_failures INTEGER, circuit_breaker_threshold INTEGER, rate_limit_per_min INTEGER,
      discovered_tools TEXT, discovered_resources TEXT, last_error TEXT, last_synced_at TEXT, created_at TEXT, updated_at TEXT
    );
    CREATE TABLE mcp_gateway_policies (
      id TEXT PRIMARY KEY, gateway_id TEXT, user_id TEXT, name TEXT, client_target TEXT,
      upstream_id TEXT, tool_pattern TEXT, effect TEXT, priority INTEGER, enabled INTEGER,
      read_only_only INTEGER, max_args_bytes INTEGER, created_at TEXT
    );
    CREATE TABLE mcp_gateway_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, trace_id TEXT, gateway_id TEXT, user_id TEXT,
      actor_label TEXT, method TEXT, upstream_name TEXT, namespaced_tool TEXT, policy_decision TEXT,
      verdict TEXT, status TEXT, latency_ms INTEGER, firewall_flags TEXT, error_message TEXT, created_at TEXT
    );
    CREATE TABLE mcp_gateway_approvals (
      id TEXT PRIMARY KEY, gateway_id TEXT, user_id TEXT, upstream_id TEXT, namespaced_tool TEXT,
      status TEXT, args_summary TEXT, requested_at TEXT, expires_at TEXT
    );
    CREATE TABLE mcp_gateway_keys (
      id TEXT PRIMARY KEY, gateway_id TEXT, user_id TEXT, name TEXT, key_hash TEXT,
      scopes TEXT, last_used_at TEXT, expires_at TEXT, revoked_at TEXT
    );
    CREATE TABLE mcp_tokens (
      id TEXT PRIMARY KEY, user_id TEXT, name TEXT, token_hash TEXT, scopes TEXT,
      host_restrictions_enabled INTEGER, require_approval INTEGER, last_used_at TEXT, expires_at TEXT, revoked_at TEXT
    );
    CREATE TABLE mcp_token_hosts (token_id TEXT, host_id TEXT);
    CREATE TABLE subscription_plans (
      id TEXT PRIMARY KEY, slug TEXT, name TEXT, monthly_price_cents INTEGER,
      max_devices INTEGER, max_gateways INTEGER, max_upstreams INTEGER, max_calls_per_min INTEGER
    );
    CREATE TABLE user_subscriptions (user_id TEXT PRIMARY KEY, plan_id TEXT, status TEXT);
    CREATE TABLE secrets (
      id TEXT PRIMARY KEY, user_id TEXT, name TEXT, description TEXT, type TEXT,
      scope TEXT, scope_ref TEXT, environment TEXT, value_ciphertext TEXT, version INTEGER, updated_at TEXT
    );
    CREATE TABLE job_templates (
      id TEXT PRIMARY KEY, user_id TEXT, name TEXT, description TEXT, command TEXT,
      tags TEXT, default_environment TEXT, updated_at TEXT
    );
    CREATE TABLE job_schedules (
      id TEXT PRIMARY KEY, user_id TEXT, name TEXT, command TEXT, host_ids TEXT,
      cadence_type TEXT, interval_minutes INTEGER, enabled INTEGER, last_status TEXT, last_run_at TEXT, next_run_at TEXT
    );
    CREATE TABLE audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, actor_type TEXT, action TEXT,
      resource_type TEXT, resource_id TEXT, metadata TEXT, created_at TEXT
    );
  `);

  const now = new Date().toISOString();
  db.prepare(`INSERT INTO users VALUES ('u1', 'ops@momken.local', 'Ops Admin')`).run();
  db.prepare(
    `INSERT INTO hosts VALUES ('h1', 'u1', 'prod-node-1', '10.0.1.10', 'agent', ?, '0.4.0', '["prod"]')`,
  ).run(now);
  db.prepare(`INSERT INTO hosts VALUES ('h2', 'u1', 'edge-node-2', '10.0.1.11', 'agent', NULL, '0.4.0', '["edge"]')`).run();
  db.prepare(`INSERT INTO remote_jobs VALUES ('j1', 'u1', ?)`).run(now);
  db.prepare(
    `INSERT INTO resource_alert_events (user_id, host_id, alert_key, metric, severity, value, threshold, message, status, first_seen_at, last_seen_at)
     VALUES ('u1', 'h1', 'cpu:h1', 'cpu_percent', 'critical', 92.4, 85, 'CPU high', 'active', ?, ?)`,
  ).run(now, now);
  db.prepare(
    `INSERT INTO app_marketplace_items VALUES ('app1', 'u1', 'GitHub', 'github', 'developer_tools', 'mcp', 'official', 'managed_oauth', 'GitHub official', 'https://api.githubcopilot.com/mcp/', '["repo"]', '[{"name":"list_repos"}]', 1, 1, 42)`,
  ).run();
  db.prepare(`INSERT INTO app_marketplace_installs VALUES ('inst1', 'u1', 'app1', 'up1', 'gw1', 'conn1', 'connected')`).run();
  db.prepare(`INSERT INTO app_connections VALUES ('conn1', 'u1', 'app1', 'Primary', 'octocat', 'active', '["repo"]', NULL, ?)`).run(now);
  db.prepare(
    `INSERT INTO mcp_gateways VALUES ('gw1', 'u1', 'Primary Gateway', 'default', 'allow', 1, 120, 1, '{"enabled":true}', ?)`,
  ).run(now);
  db.prepare(
    `INSERT INTO mcp_gateway_upstreams VALUES ('up1', 'u1', 'GitHub', 'github', 'streamable_http', 'https://api.githubcopilot.com/mcp/', 'oauth2', 1, 'error', 'open', ?, 5, 5, 60, '[{"name":"list_repos"}]', '[]', 'timeout', NULL, ?, ?)`,
  ).run(now, now, now);
  db.prepare(
    `INSERT INTO mcp_gateway_policies VALUES ('pol1', 'gw1', 'u1', 'Require exec approval', '*', 'up1', 'delete_*', 'require_approval', 10, 1, 0, 16384, ?)`,
  ).run(now);
  db.prepare(
    `INSERT INTO mcp_gateway_audit_logs (trace_id, gateway_id, user_id, actor_label, method, upstream_name, namespaced_tool, policy_decision, verdict, status, latency_ms, firewall_flags, error_message, created_at)
     VALUES ('tr_1', 'gw1', 'u1', 'agent-1', 'tools/call', 'GitHub', 'github__list_repos', 'allow', 'allowed', 'success', 24, '[]', '', ?)`,
  ).run(now);
  db.prepare(
    `INSERT INTO mcp_gateway_approvals VALUES ('apr1', 'gw1', 'u1', 'up1', 'github__delete_repo', 'pending', '{"repo":"demo"}', ?, ?)`,
  ).run(now, now);
  db.prepare(`INSERT INTO subscription_plans VALUES ('plan_pro', 'pro', 'Pro', 4900, 25, 5, 20, 300)`).run();
  db.prepare(`INSERT INTO user_subscriptions VALUES ('u1', 'plan_pro', 'active')`).run();
  db.prepare(
    `INSERT INTO secrets VALUES ('sec1', 'u1', 'STRIPE_KEY', 'Billing secret', 'api_key', 'global', '', 'production', 'SECRET_CIPHERTEXT_MUST_NEVER_LEAK', 3, ?)`,
  ).run(now);
  db.prepare(
    `INSERT INTO job_templates VALUES ('tpl1', 'u1', 'Disk cleanup', 'Prune docker', 'docker system prune -f', '["maintenance"]', 'production', ?)`,
  ).run(now);
  db.prepare(
    `INSERT INTO job_schedules VALUES ('sch1', 'u1', 'Nightly prune', 'docker system prune -f', '["h1"]', 'interval_minutes', 1440, 1, 'succeeded', ?, ?)`,
  ).run(now, now);

  const readToken = "mcp_test_read_token";
  const writeToken = "mgw_test_write_key";
  const hash = (v: string) => crypto.createHash("sha256").update(v, "utf8").digest("hex");

  db.prepare(
    `INSERT INTO mcp_tokens VALUES ('tok1', 'u1', 'readonly-cli', ?, '["read"]', 0, 0, NULL, NULL, NULL)`,
  ).run(hash(readToken));
  db.prepare(
    `INSERT INTO mcp_gateway_keys VALUES ('gk1', 'gw1', 'u1', 'ops-gateway-key', ?, '["read","write"]', NULL, NULL, NULL)`,
  ).run(hash(writeToken));

  return { db, readToken, writeToken };
}

test("MomkenMcpRpcRouter exposes enhanced tools, resources, prompts, enforces scopes, and masks secrets", async () => {
  const { db } = createTestSqlite();
  const ds = new SqliteMcpPlatformDataSource(db);
  const router = new MomkenMcpRpcRouter({ dataSource: ds });

  const readCaller: McpCallerContext = {
    tokenId: "tok1",
    userId: "u1",
    actorLabel: "readonly-cli",
    scopes: ["read"],
    hostRestrictionsEnabled: false,
    allowedHostIds: [],
    requireApproval: false,
  };
  const writeCaller: McpCallerContext = { ...readCaller, scopes: ["read", "write"] };

  const init = await router.handleRpc({
    caller: readCaller,
    rpcBody: { jsonrpc: "2.0", id: 1, method: "initialize" },
    origin: "https://terminal.momken.test",
  });
  assert.equal(init.status, 200);
  const caps = ((init.body as { result: { capabilities: Record<string, unknown> } }).result).capabilities;
  assert.ok(caps.tools);
  assert.ok(caps.resources);
  assert.ok(caps.prompts);

  const list = await router.handleRpc({
    caller: readCaller,
    rpcBody: { jsonrpc: "2.0", id: 2, method: "tools/list" },
    origin: "https://terminal.momken.test",
  });
  const tools = (list.body as { result: { tools: Array<{ name: string }> } }).result.tools;
  assert.equal(tools.length, 17);
  assert.ok(tools.some((t) => t.name === "fleet_overview"));
  assert.ok(tools.some((t) => t.name === "secrets_list_metadata"));

  // Check fleet_overview output
  const fleetCall = await router.handleRpc({
    caller: readCaller,
    rpcBody: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "fleet_overview", arguments: {} } },
    origin: "https://terminal.momken.test",
  });
  const fleetRes = (fleetCall.body as { result: { structuredContent: { online_devices: number; active_alerts: number } } })
    .result.structuredContent;
  assert.equal(fleetRes.online_devices, 1);
  assert.equal(fleetRes.active_alerts, 1);

  // Check secrets_list_metadata NEVER exposes ciphertext
  const secretsCall = await router.handleRpc({
    caller: readCaller,
    rpcBody: {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "secrets_list_metadata", arguments: {} },
    },
    origin: "https://terminal.momken.test",
  });
  const secretsRawText = JSON.stringify(secretsCall.body);
  assert.equal(secretsRawText.includes("SECRET_CIPHERTEXT_MUST_NEVER_LEAK"), false);
  assert.match(secretsRawText, /STRIPE_KEY/);

  // Scope check blocks write tool for read-only token
  const deniedAck = await router.handleRpc({
    caller: readCaller,
    rpcBody: {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "device_alert_acknowledge", arguments: { alert_id: 1 } },
    },
    origin: "https://terminal.momken.test",
  });
  assert.equal((deniedAck.body as { result: { isError: boolean } }).result.isError, true);

  // Write token acknowledges alert & resets circuit breaker
  const okAck = await router.handleRpc({
    caller: writeCaller,
    rpcBody: {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "device_alert_acknowledge", arguments: { alert_id: 1 } },
    },
    origin: "https://terminal.momken.test",
  });
  const ackData = (okAck.body as { result: { structuredContent: { status: string } } }).result.structuredContent;
  assert.equal(ackData.status, "acknowledged");

  const okReset = await router.handleRpc({
    caller: writeCaller,
    rpcBody: {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "gateway_reset_circuit", arguments: { upstream_id: "up1" } },
    },
    origin: "https://terminal.momken.test",
  });
  const okResetPayload = okReset.body as {
    result: { isError?: boolean; content?: Array<{ text: string }>; structuredContent?: { circuitState: string } };
  };
  assert.notEqual(okResetPayload.result.isError, true, okResetPayload.result.content?.[0]?.text);
  assert.equal(okResetPayload.result.structuredContent?.circuitState, "closed");

  // Resources & Prompts
  const resRead = await router.handleRpc({
    caller: readCaller,
    rpcBody: {
      jsonrpc: "2.0",
      id: 8,
      method: "resources/read",
      params: { uri: "momken://billing/quotas" },
    },
    origin: "https://terminal.momken.test",
  });
  const resText = (resRead.body as { result: { contents: Array<{ text: string }> } }).result.contents[0].text;
  assert.match(resText, /"planSlug": "pro"/);

  const promptGet = await router.handleRpc({
    caller: readCaller,
    rpcBody: {
      jsonrpc: "2.0",
      id: 9,
      method: "prompts/get",
      params: { name: "incident_triage", arguments: { host_id: "h1" } },
    },
    origin: "https://terminal.momken.test",
  });
  const promptText = (promptGet.body as { result: { messages: Array<{ content: { text: string } }> } }).result.messages[0]
    .content.text;
  assert.match(promptText, /device "h1"/);
});

test("Standalone HTTP MCP Server serves /mcp, /healthz, and rejects /api/mcp with 404", async () => {
  const { db, readToken } = createTestSqlite();
  const ds = new SqliteMcpPlatformDataSource(db);
  const server = createMcpHttpServer({ dataSource: ds });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const health = await fetch(`${baseUrl}/healthz`);
    assert.equal(health.status, 200);
    const hJson = (await health.json()) as { mcp_endpoint: string; tools_count: number };
    assert.equal(hJson.mcp_endpoint, "/mcp");
    assert.equal(hJson.tools_count, 17);

    // /api/mcp must NEVER be exposed
    const legacyApiMcp = await fetch(`${baseUrl}/api/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${readToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(legacyApiMcp.status, 404);

    // Unauthenticated POST /mcp returns 401 with resource metadata
    const unauth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(unauth.status, 401);
    assert.match(unauth.headers.get("www-authenticate") ?? "", /oauth-protected-resource\/mcp/);

    // Authenticated POST /mcp serves JSON-RPC tools
    const rpc = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${readToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "gateway_list", arguments: {} },
      }),
    });
    assert.equal(rpc.status, 200);
    const rpcJson = (await rpc.json()) as {
      result: { structuredContent: { gateways: Array<{ endpointPath: string }> } };
    };
    assert.equal(rpcJson.result.structuredContent.gateways[0].endpointPath, "/mcp");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
