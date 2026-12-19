export type GatewayDefaultPolicy = "allow" | "deny" | "require_approval";
export type GatewayPolicyEffect = "allow" | "deny" | "require_approval";
export type UpstreamTransport = "streamable_http" | "local_stdio" | "builtin";
export type UpstreamAuthType = "none" | "bearer" | "api_key" | "custom_headers";
export type GatewayScope = "read" | "write" | "exec";
export type GatewayVerdict =
  | "allowed"
  | "blocked_policy"
  | "blocked_firewall"
  | "pending_approval"
  | "rate_limited"
  | "upstream_error";

export interface GatewayFirewallConfigDto {
  enabled: boolean;
  block_credential_patterns: boolean;
  block_private_network_args: boolean;
  redact_secrets_in_responses: boolean;
  redact_secrets_in_audit: boolean;
  blocked_keywords: string[];
}

export interface McpGatewayDto {
  id: string;
  name: string;
  slug: string;
  description: string;
  default_policy: GatewayDefaultPolicy;
  include_builtin_tools: boolean;
  rate_limit_per_min: number;
  enabled: boolean;
  firewall_config: GatewayFirewallConfigDto;
  endpoint_path: string;
  slug_endpoint_path: string;
  created_at: string;
  updated_at: string;
}

export interface UpstreamDiscoveredToolDto {
  name: string;
  title: string;
  description: string;
  read_only: boolean;
  required_scope: GatewayScope;
}

export interface UpstreamDiscoveredResourceDto {
  uri: string;
  name: string;
  description: string;
  mime_type: string;
}

export interface McpGatewayUpstreamDto {
  id: string;
  name: string;
  slug: string;
  description: string;
  transport: UpstreamTransport;
  endpoint_url: string;
  local_server_id: string | null;
  auth_type: UpstreamAuthType;
  auth_header_name: string;
  auth_configured: boolean;
  enabled: boolean;
  health_status: string;
  last_error: string;
  last_synced_at: string | null;
  rate_limit_per_min: number;
  circuit_breaker_threshold: number;
  consecutive_failures: number;
  circuit_state: "closed" | "open";
  circuit_opened_at: string | null;
  tool_count: number;
  resource_count: number;
  discovered_tools: UpstreamDiscoveredToolDto[];
  discovered_resources: UpstreamDiscoveredResourceDto[];
  created_at: string;
  updated_at: string;
  bound: boolean;
  binding_enabled: boolean;
  tool_prefix: string;
}

export interface McpGatewayPolicyDto {
  id: string;
  gateway_id: string;
  name: string;
  client_target: string;
  client_label: string | null;
  upstream_id: string | null;
  upstream_name: string | null;
  tool_pattern: string;
  effect: GatewayPolicyEffect;
  priority: number;
  enabled: boolean;
  read_only_only: boolean;
  max_args_bytes: number | null;
  created_at: string;
  updated_at: string;
}

export interface McpGatewayKeyDto {
  id: string;
  gateway_id: string;
  name: string;
  key_prefix: string;
  scopes: GatewayScope[];
  rate_limit_per_min: number | null;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface OAuthClientOptionDto {
  client_id: string;
  client_name: string;
  scopes: string[];
  connected_at: string;
}

export interface McpGatewayApprovalDto {
  id: string;
  gateway_id: string;
  upstream_id: string;
  namespaced_tool: string;
  status: string;
  args_summary: Record<string, unknown>;
  requested_at: string;
  expires_at: string;
  decided_at: string | null;
  decision_note: string;
  consumed_at: string | null;
}

export interface McpGatewayAuditLogDto {
  id: number;
  trace_id: string;
  gateway_id: string;
  key_id: string | null;
  actor_label: string;
  method: string;
  upstream_id: string | null;
  upstream_name: string;
  namespaced_tool: string;
  upstream_tool: string;
  policy_decision: string;
  verdict: GatewayVerdict | string;
  matched_policy_id: string | null;
  matched_policy_name: string;
  status: string;
  latency_ms: number;
  request_sha256: string;
  args_summary: Record<string, unknown>;
  firewall_flags: string[];
  error_message: string;
  created_at: string;
}

export interface AggregatedGatewayToolDto {
  namespaced_name: string;
  upstream_tool: string;
  upstream_id: string;
  upstream_name: string;
  upstream_slug: string;
  transport: UpstreamTransport;
  title: string;
  description: string;
  read_only: boolean;
  required_scope: GatewayScope;
  input_schema: Record<string, unknown>;
}

export interface AggregatedGatewayResourceDto {
  namespaced_uri: string;
  raw_uri: string;
  upstream_id: string;
  upstream_name: string;
  upstream_slug: string;
  name: string;
  description: string;
  mime_type: string;
}

export interface LocalMcpServerOptionDto {
  id: string;
  name: string;
  target: string;
  enabled: boolean;
}

export interface McpGatewayOverviewDto {
  gateways: McpGatewayDto[];
  active_gateway: McpGatewayDto;
  upstreams: McpGatewayUpstreamDto[];
  policies: McpGatewayPolicyDto[];
  keys: McpGatewayKeyDto[];
  oauth_clients: OAuthClientOptionDto[];
  approvals: McpGatewayApprovalDto[];
  audit_logs: McpGatewayAuditLogDto[];
  aggregated_tools: AggregatedGatewayToolDto[];
  aggregated_resources: AggregatedGatewayResourceDto[];
  local_mcp_servers: LocalMcpServerOptionDto[];
  stats: {
    active_upstreams: number;
    total_upstreams: number;
    exposed_tools: number;
    exposed_resources: number;
    active_policies: number;
    active_keys: number;
    pending_approvals: number;
    calls_24h: number;
    blocked_24h: number;
    firewall_blocks_24h: number;
    avg_latency_ms: number;
  };
}

export interface UpstreamStarterPreset {
  id: string;
  label: string;
  labelAr: string;
  name: string;
  slug: string;
  endpointUrl: string;
  authType: UpstreamAuthType;
  authHeaderName?: string;
  description: string;
  descriptionAr: string;
}

export const UPSTREAM_STARTER_PRESETS: UpstreamStarterPreset[] = [
  {
    id: "coolify",
    label: "Coolify MCP",
    labelAr: "Coolify MCP",
    name: "Coolify MCP",
    slug: "coolify",
    endpointUrl: "https://coolify.example.com/mcp",
    authType: "bearer",
    description: "Manage Coolify applications, deployments, env vars, and container logs.",
    descriptionAr: "إدارة تطبيقات Coolify وعمليات النشر والسجلات.",
  },
  {
    id: "github",
    label: "GitHub MCP",
    labelAr: "GitHub MCP",
    name: "GitHub MCP",
    slug: "github",
    endpointUrl: "https://api.githubcopilot.com/mcp/",
    authType: "bearer",
    description: "Search repositories, inspect pull requests, triage issues, and trigger workflows.",
    descriptionAr: "إدارة المستودعات وطلبات السحب والمشكلات على GitHub.",
  },
  {
    id: "slack",
    label: "Slack MCP",
    labelAr: "Slack MCP",
    name: "Slack MCP",
    slug: "slack",
    endpointUrl: "https://mcp.slack.com/mcp",
    authType: "bearer",
    description: "Search channels, post incident notifications, and read workspace threads.",
    descriptionAr: "البحث في قنوات Slack وإرسال تنبيهات الحوادث.",
  },
  {
    id: "linear",
    label: "Linear MCP",
    labelAr: "Linear MCP",
    name: "Linear MCP",
    slug: "linear",
    endpointUrl: "https://mcp.linear.app/mcp",
    authType: "bearer",
    description: "Create and update Linear issues, cycles, projects, and engineering roadmaps.",
    descriptionAr: "إدارة مهام ودورات العمل في Linear.",
  },
  {
    id: "supabase",
    label: "Supabase MCP",
    labelAr: "Supabase MCP",
    name: "Supabase MCP",
    slug: "supabase",
    endpointUrl: "https://mcp.supabase.com/mcp",
    authType: "bearer",
    description: "Inspect Postgres tables, run read queries, and review Edge Function logs.",
    descriptionAr: "استعراض جداول Postgres واستعلامات Supabase.",
  },
  {
    id: "custom",
    label: "Custom HTTP",
    labelAr: "خادم مخصص",
    name: "",
    slug: "",
    endpointUrl: "",
    authType: "none",
    description: "",
    descriptionAr: "",
  },
];

export type GatewayClientTarget = "cursor" | "claude" | "codex" | "curl";

export function buildGatewayEndpointUrl(
  origin: string,
  slug: string,
  upstreamSlug?: string | null,
): string {
  const cleanOrigin = (origin || "").replace(/\/+$/, "");
  const cleanSlug = (slug || "default").trim().toLowerCase() || "default";
  const cleanUp = (upstreamSlug || "").trim().toLowerCase();
  const path = cleanUp
    ? `/mcp/gateway/${cleanSlug}/s/${cleanUp}`
    : cleanSlug === "default"
      ? "/mcp/gateway"
      : `/mcp/gateway/${cleanSlug}`;
  return cleanOrigin ? `${cleanOrigin}${path}` : path;
}

export function buildGatewayClientConfig(
  target: GatewayClientTarget,
  endpointUrl: string,
  gatewaySlug: string,
  sampleToken = "YOUR_GATEWAY_API_KEY",
): string {
  const safeName = `momken-gateway-${gatewaySlug || "default"}`;
  if (target === "cursor") {
    return JSON.stringify(
      {
        mcpServers: {
          [safeName]: {
            url: endpointUrl,
            headers: {
              Authorization: `Bearer ${sampleToken}`,
            },
          },
        },
      },
      null,
      2,
    );
  }
  if (target === "claude") {
    return `claude mcp add --transport http ${safeName} ${endpointUrl} --header "Authorization: Bearer ${sampleToken}"`;
  }
  if (target === "codex") {
    return `codex mcp add ${safeName} --url ${endpointUrl}`;
  }
  return `curl -sS -X POST "${endpointUrl}" \\\n  -H "Authorization: Bearer ${sampleToken}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;
}

export function filterAggregatedTools(
  tools: AggregatedGatewayToolDto[],
  query: string,
  upstreamFilter = "all",
  modeFilter: "all" | "read_only" | "mutating" = "all",
): AggregatedGatewayToolDto[] {
  const q = query.trim().toLowerCase();
  return tools.filter((tool) => {
    if (upstreamFilter !== "all" && tool.upstream_id !== upstreamFilter) {
      return false;
    }
    if (modeFilter === "read_only" && !tool.read_only) {
      return false;
    }
    if (modeFilter === "mutating" && tool.read_only) {
      return false;
    }
    if (!q) return true;
    return [
      tool.namespaced_name,
      tool.upstream_tool,
      tool.upstream_name,
      tool.title,
      tool.description,
    ]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
}

export function filterAggregatedResources(
  resources: AggregatedGatewayResourceDto[],
  query: string,
  upstreamFilter = "all",
): AggregatedGatewayResourceDto[] {
  const q = query.trim().toLowerCase();
  return resources.filter((res) => {
    if (upstreamFilter !== "all" && res.upstream_id !== upstreamFilter) {
      return false;
    }
    if (!q) return true;
    return [
      res.namespaced_uri,
      res.raw_uri,
      res.upstream_name,
      res.name,
      res.description,
      res.mime_type,
    ]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildGatewayAuditCsv(logs: McpGatewayAuditLogDto[]): string {
  const headers = [
    "id",
    "trace_id",
    "created_at",
    "actor_label",
    "method",
    "namespaced_tool",
    "upstream_name",
    "verdict",
    "policy_decision",
    "matched_policy_name",
    "firewall_flags",
    "status",
    "latency_ms",
    "error_message",
  ];
  const rows = logs.map((log) =>
    [
      log.id,
      log.trace_id,
      log.created_at,
      log.actor_label,
      log.method,
      log.namespaced_tool,
      log.upstream_name,
      log.verdict,
      log.policy_decision,
      log.matched_policy_name,
      Array.isArray(log.firewall_flags) ? log.firewall_flags.join(";") : "",
      log.status,
      log.latency_ms,
      log.error_message,
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  return [headers.join(","), ...rows].join("\n");
}
