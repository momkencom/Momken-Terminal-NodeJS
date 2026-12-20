import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGatewayAuditCsv,
  buildGatewayClientConfig,
  buildGatewayEndpointUrl,
  filterAggregatedResources,
  filterAggregatedTools,
  UPSTREAM_STARTER_PRESETS,
  type AggregatedGatewayResourceDto,
  type AggregatedGatewayToolDto,
  type McpGatewayAuditLogDto,
} from "./mcp-gateway-types.ts";

test("buildGatewayEndpointUrl formats default, custom slug, and virtual per-server URLs", () => {
  assert.equal(
    buildGatewayEndpointUrl("https://momken.example.com/", "default"),
    "https://momken.example.com/mcp",
  );
  assert.equal(
    buildGatewayEndpointUrl("https://momken.example.com", "prod-ops"),
    "https://momken.example.com/mcp/g/prod-ops",
  );
  assert.equal(
    buildGatewayEndpointUrl("https://momken.example.com", "default", "github"),
    "https://momken.example.com/mcp/s/github",
  );
  assert.equal(
    buildGatewayEndpointUrl("https://momken.example.com", "prod-ops", "github"),
    "https://momken.example.com/mcp/g/prod-ops/s/github",
  );
  assert.equal(buildGatewayEndpointUrl("", "default"), "/mcp");
});

test("buildGatewayClientConfig emits valid Cursor JSON and CLI snippets", () => {
  const cursorJson = buildGatewayClientConfig(
    "cursor",
    "https://app.test/mcp",
    "default",
    "mgw_demo123",
  );
  const parsed = JSON.parse(cursorJson) as {
    mcpServers: Record<string, { url: string; headers: { Authorization: string } }>;
  };
  assert.equal(parsed.mcpServers["momken-gateway-default"].url, "https://app.test/mcp");
  assert.equal(
    parsed.mcpServers["momken-gateway-default"].headers.Authorization,
    "Bearer mgw_demo123",
  );

  const claudeCmd = buildGatewayClientConfig("claude", "https://app.test/mcp", "default");
  assert.match(claudeCmd, /claude mcp add --transport http/);
});

test("filterAggregatedTools and filterAggregatedResources filter cleanly", () => {
  const tools: AggregatedGatewayToolDto[] = [
    {
      namespaced_name: "momken__list_devices",
      upstream_tool: "list_devices",
      upstream_id: "u1",
      upstream_name: "Momken Core",
      upstream_slug: "momken",
      transport: "builtin",
      title: "List Devices",
      description: "List enrolled Linux servers",
      read_only: true,
      required_scope: "read",
      input_schema: {},
    },
    {
      namespaced_name: "github__create_issue",
      upstream_tool: "create_issue",
      upstream_id: "u2",
      upstream_name: "GitHub MCP",
      upstream_slug: "github",
      transport: "streamable_http",
      title: "Create Issue",
      description: "Open a new repository issue",
      read_only: false,
      required_scope: "write",
      input_schema: {},
    },
  ];

  assert.equal(filterAggregatedTools(tools, "", "u2", "all").length, 1);
  assert.equal(filterAggregatedTools(tools, "", "all", "read_only").length, 1);
  assert.equal(filterAggregatedTools(tools, "issue", "all", "mutating")[0]?.namespaced_name, "github__create_issue");

  const resources: AggregatedGatewayResourceDto[] = [
    {
      namespaced_uri: "gw://momken/momken%3A%2F%2Ffleet%2Fdevices",
      raw_uri: "momken://fleet/devices",
      upstream_id: "u1",
      upstream_name: "Momken Core",
      upstream_slug: "momken",
      name: "Fleet Devices",
      description: "Connected servers",
      mime_type: "application/json",
    },
  ];
  assert.equal(filterAggregatedResources(resources, "fleet", "u1").length, 1);
  assert.equal(filterAggregatedResources(resources, "", "u2").length, 0);
  assert.ok(UPSTREAM_STARTER_PRESETS.some((p) => p.id === "github"));
});

test("buildGatewayAuditCsv escapes CSV formula injection and includes trace & verdict", () => {
  const logs: McpGatewayAuditLogDto[] = [
    {
      id: 7,
      trace_id: "tr_abc123",
      gateway_id: "g1",
      key_id: "k1",
      actor_label: "=CMD()",
      method: "tools/call",
      upstream_id: "u1",
      upstream_name: "Momken Core",
      namespaced_tool: "momken__list_devices",
      upstream_tool: "list_devices",
      policy_decision: "allow",
      verdict: "blocked_firewall",
      matched_policy_id: null,
      matched_policy_name: "",
      status: "denied",
      latency_ms: 14,
      request_sha256: "abc",
      args_summary: {},
      firewall_flags: ["credential:api_key"],
      error_message: "",
      created_at: "2026-12-18T00:00:00.000Z",
    },
  ];
  const csv = buildGatewayAuditCsv(logs);
  assert.match(csv, /'=CMD\(\)/);
  assert.match(csv, /tr_abc123/);
  assert.match(csv, /blocked_firewall/);
});
