import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNamespacedResourceUri,
  buildNamespacedToolName,
  DEFAULT_FIREWALL_CONFIG,
  evaluateGatewayPolicy,
  extractJsonRpcPayloadFromHttpResponse,
  inspectOutboundArgumentsFirewall,
  matchesToolGlob,
  normalizeFirewallConfig,
  normalizeGatewaySlug,
  parseNamespacedResourceUri,
  parseNamespacedToolName,
  redactGatewayArguments,
  redactInboundPayloadFirewall,
  validateUpstreamEndpointUrl,
  type GatewayPolicyRuleInput,
} from "./mcp-gateway.policy";

test("namespacing and slug normalization handle gateway tools and resource URIs cleanly", () => {
  assert.equal(normalizeGatewaySlug("GitHub Enterprise!!"), "github-enterprise");
  assert.equal(normalizeGatewaySlug("___", "srv"), "srv");

  const full = buildNamespacedToolName("github", "create_issue");
  assert.equal(full, "github__create_issue");
  assert.deepEqual(parseNamespacedToolName(full), {
    upstreamSlug: "github",
    toolName: "create_issue",
  });
  assert.equal(parseNamespacedToolName("single_tool"), null);

  const gwUri = buildNamespacedResourceUri("github", "repo://acme/api/README.md");
  assert.equal(gwUri.startsWith("gw://github/"), true);
  assert.deepEqual(parseNamespacedResourceUri(gwUri), {
    upstreamSlug: "github",
    rawUri: "repo://acme/api/README.md",
  });
  assert.equal(parseNamespacedResourceUri("momken://fleet/devices"), null);
});

test("glob pattern matching supports exact, prefix, suffix, and wildcard rules", () => {
  assert.equal(matchesToolGlob("*", "anything"), true);
  assert.equal(matchesToolGlob("delete_*", "delete_repo"), true);
  assert.equal(matchesToolGlob("delete_*", "list_repos"), false);
  assert.equal(matchesToolGlob("*_read", "files_read"), true);
});

test("policy evaluator respects priority order, client targets, scopes, read-only guards, and default fallback", () => {
  const rules: GatewayPolicyRuleInput[] = [
    {
      id: "r-client",
      name: "Block Cursor key from github writes",
      clientTarget: "key:cursor-1",
      upstreamId: "up-1",
      toolPattern: "create_*",
      effect: "deny",
      priority: 5,
      enabled: true,
    },
    {
      id: "r1",
      name: "Block destructive operations",
      clientTarget: "*",
      upstreamId: null,
      toolPattern: "delete_*",
      effect: "deny",
      priority: 10,
      enabled: true,
    },
    {
      id: "r2",
      name: "Require approval for deploys",
      clientTarget: "*",
      upstreamId: "up-1",
      toolPattern: "deploy_*",
      effect: "require_approval",
      priority: 20,
      enabled: true,
    },
    {
      id: "r3",
      name: "Allow read-only calls",
      clientTarget: "*",
      upstreamId: null,
      toolPattern: "*",
      effect: "allow",
      priority: 100,
      enabled: true,
      readOnlyOnly: true,
    },
  ];

  // Matching clientTarget denies
  const clientDenied = evaluateGatewayPolicy({
    upstreamId: "up-1",
    upstreamName: "GitHub",
    upstreamEnabled: true,
    bindingEnabled: true,
    toolName: "create_issue",
    toolReadOnly: false,
    requiredScope: "write",
    callerScopes: ["read", "write"],
    callerClientTargets: ["key:cursor-1"],
    argsBytes: 32,
    rules,
    defaultPolicy: "allow",
  });
  assert.equal(clientDenied.decision, "deny");
  assert.equal(clientDenied.matchedRuleId, "r-client");

  // Different clientTarget skips r-client and hits default allow
  const otherClientAllowed = evaluateGatewayPolicy({
    upstreamId: "up-1",
    upstreamName: "GitHub",
    upstreamEnabled: true,
    bindingEnabled: true,
    toolName: "create_issue",
    toolReadOnly: false,
    requiredScope: "write",
    callerScopes: ["read", "write"],
    callerClientTargets: ["oauth:claude-client"],
    argsBytes: 32,
    rules,
    defaultPolicy: "allow",
  });
  assert.equal(otherClientAllowed.decision, "allow");
  assert.equal(otherClientAllowed.matchedRuleId, null);

  const approval = evaluateGatewayPolicy({
    upstreamId: "up-1",
    upstreamName: "Deployer",
    upstreamEnabled: true,
    bindingEnabled: true,
    toolName: "deploy_prod",
    toolReadOnly: false,
    requiredScope: "exec",
    callerScopes: ["read", "write", "exec"],
    argsBytes: 64,
    rules,
    defaultPolicy: "allow",
  });
  assert.equal(approval.decision, "require_approval");
  assert.equal(approval.matchedRuleId, "r2");

  const scopeRejected = evaluateGatewayPolicy({
    upstreamId: "up-2",
    upstreamName: "Other",
    upstreamEnabled: true,
    bindingEnabled: true,
    toolName: "read_file",
    toolReadOnly: true,
    requiredScope: "exec",
    callerScopes: ["read"],
    argsBytes: 12,
    rules,
    defaultPolicy: "allow",
  });
  assert.equal(scopeRejected.decision, "deny");
});

test("payload firewall blocks outbound secret leaks, private network URL args, and custom keywords, and redacts inbound responses", () => {
  const cfg = normalizeFirewallConfig({
    ...DEFAULT_FIREWALL_CONFIG,
    blockedKeywords: ["DROP TABLE", "rm -rf /"],
  });

  const leakResult = inspectOutboundArgumentsFirewall(
    { note: "use sk-prod-1234567890abcdef1234 to login" },
    cfg,
  );
  assert.equal(leakResult.blocked, true);
  assert.ok(leakResult.flags.includes("credential:api_key"));

  const ssrfArg = inspectOutboundArgumentsFirewall(
    { webhook: "http://169.254.169.254/latest/meta-data" },
    cfg,
  );
  assert.equal(ssrfArg.blocked, true);
  assert.ok(ssrfArg.flags.includes("ssrf:private_url_arg"));

  const keywordArg = inspectOutboundArgumentsFirewall(
    { sql: "SELECT 1; drop table users;" },
    cfg,
  );
  assert.equal(keywordArg.blocked, true);
  assert.ok(keywordArg.flags.includes("keyword:drop table"));

  const cleanArg = inspectOutboundArgumentsFirewall(
    { query: "list open pull requests", target: "https://api.github.com/repos/acme/app" },
    cfg,
  );
  assert.equal(cleanArg.blocked, false);
  assert.equal(cleanArg.flags.length, 0);

  const inboundRedacted = redactInboundPayloadFirewall(
    {
      content: [
        {
          type: "text",
          text: "Fetched key ghp_AbCdEfGhIjKlMnOpQrStUvWxYz123456 and Bearer super_secret_bearer_token_999",
        },
      ],
      nested: { api_token: "secret-abc" },
    },
    cfg,
  );
  assert.ok(inboundRedacted.redactedCount >= 3);
  assert.equal(inboundRedacted.sanitized.nested.api_token, "[REDACTED]");
  assert.ok(!inboundRedacted.sanitized.content[0].text.includes("ghp_"));
  assert.ok(!inboundRedacted.sanitized.content[0].text.includes("super_secret_bearer_token_999"));
});

test("argument redaction strips secrets and SSRF validation blocks private URLs", () => {
  const redacted = redactGatewayArguments({
    host: "prod-1",
    api_key: "sk_live_secret",
    nested: { authorization: "Bearer super_secret_token_value", note: "Bearer abcdefghijklmnopqrstuvwxyz" },
  }) as Record<string, unknown>;
  assert.equal(redacted.api_key, "[REDACTED]");
  assert.equal((redacted.nested as Record<string, unknown>).authorization, "[REDACTED]");
  assert.equal((redacted.nested as Record<string, unknown>).note, "Bearer [REDACTED]");

  assert.throws(() => validateUpstreamEndpointUrl("http://127.0.0.1:8080/mcp", false));
  assert.throws(() => validateUpstreamEndpointUrl("http://169.254.169.254/latest", false));
  assert.throws(() => validateUpstreamEndpointUrl("https://user:pass@mcp.example.com/mcp", false));
  assert.equal(
    validateUpstreamEndpointUrl("https://mcp.example.com/v1/mcp", false),
    "https://mcp.example.com/v1/mcp",
  );
});

test("extracts JSON-RPC payloads from both JSON and text/event-stream responses", () => {
  const sseBody = [
    "event: message",
    'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"ping"}]}}',
    "",
  ].join("\n");
  const sseParsed = extractJsonRpcPayloadFromHttpResponse("text/event-stream", sseBody);
  assert.equal((sseParsed.result as { tools: unknown[] }).tools.length, 1);

  const jsonParsed = extractJsonRpcPayloadFromHttpResponse(
    "application/json",
    '{"jsonrpc":"2.0","id":2,"result":{"ok":true}}',
  );
  assert.equal((jsonParsed.result as { ok: boolean }).ok, true);
});
