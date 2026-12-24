export type AdminLocale = "ar" | "en";

export type AdminRole = "user" | "auditor" | "admin" | "super_admin";

export interface AdminSessionUser {
  id: string;
  name: string;
  email: string;
  role: AdminRole | string;
}

export interface UsagePoint {
  date: string;
  label: string;
  calls: number;
  blocked: number;
}

export interface PlanDistPoint {
  plan_id: string;
  name: string;
  subscribers: number;
  mrr_cents: number;
}

export interface AdminOverview {
  users_total: number;
  users_active: number;
  admins_count: number;
  plans_count: number;
  estimated_mrr_cents: number;
  marketplace_apps_total: number;
  marketplace_apps_verified: number;
  marketplace_installs_total: number;
  oauth_providers_total: number;
  oauth_providers_configured: number;
  connections_active: number;
  connections_needs_reauth: number;
  gateways_total: number;
  upstreams_total: number;
  circuits_open: number;
  devices_total: number;
  agents_online: number;
  active_alerts: number;
  running_jobs: number;
  gateway_calls_24h: number;
  firewall_blocks_24h: number;
  pending_approvals: number;
  usage_series: UsagePoint[];
  plan_distribution: PlanDistPoint[];
  updated_at: string;
}

export interface SystemStatusPayload {
  overall_status: "healthy" | "degraded" | "error";
  checked_at: string;
  uptime_seconds: number;
  started_at: string;
  database: {
    engine: "sqlite" | "postgres";
    orm?: "drizzle";
    target?: string;
    status: "connected" | "error";
    latency_ms: number | null;
  };
  redis: {
    configured: boolean;
    status: "not_configured" | "connected" | "error";
    latency_ms: number | null;
    error_code: string | null;
  };
}

export interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  is_active: boolean;
  plan_id: string | null;
  plan_name: string | null;
  subscription_status: string;
  devices_count: number;
  gateways_count: number;
  created_at: string;
  updated_at?: string;
}

export interface AdminSessionRow {
  id_prefix: string;
  user_id: string;
  user_email: string;
  user_name: string;
  user_role: string;
  user_agent: string;
  ip_address: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface AdminPlanRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  monthly_price_cents: number;
  max_devices: number;
  max_gateways: number;
  max_upstreams: number;
  max_calls_per_min: number;
  is_active: boolean;
  active_subscribers: number;
}

export interface AdminHostRow {
  id: string;
  name: string;
  hostname: string;
  port: number;
  connection_type: string;
  owner_email: string;
  owner_name: string;
  agent_online: boolean;
  agent_version: string | null;
  agent_last_seen_at: string | null;
  host_key_trusted: boolean;
  created_at: string;
}

export interface AdminAlertRow {
  id: number;
  host_name: string;
  owner_email: string;
  metric: string;
  severity: string;
  value: number;
  threshold: number;
  message: string;
  status: string;
  last_seen_at: string;
}

export interface AdminJobRow {
  id: string;
  host_name: string;
  owner_email: string;
  status: string;
  exit_code: number;
  started_at: string;
  finished_at: string | null;
}

export interface AdminApprovalRow {
  id: string;
  owner_email: string;
  namespaced_tool: string;
  status: string;
  requested_at: string;
  expires_at: string;
}

export interface AdminOperationsOverview {
  alerts: AdminAlertRow[];
  jobs: AdminJobRow[];
  approvals: AdminApprovalRow[];
}

export interface AdminMarketplaceRow {
  id: string;
  name: string;
  slug: string;
  category: string;
  app_type: "mcp" | "openapi";
  description: string;
  endpoint_url: string;
  auth_type: string;
  tool_count: number;
  verified: boolean;
  is_public: boolean;
  downloads_count: number;
  created_at: string;
}

export interface AdminOAuthProviderRow {
  id: string;
  app_id: string;
  app_name: string;
  app_slug: string;
  provider_key: string;
  provider_kind: "oauth2" | "github_app" | "oauth2_pkce";
  authorize_url: string;
  token_url: string;
  revoke_url: string;
  userinfo_url: string;
  client_id: string;
  has_client_secret: boolean;
  env_prefix: string;
  configured: boolean;
  source: "database" | "env" | "unconfigured";
  default_scopes: string[];
  use_pkce: boolean;
  enabled: boolean;
  callback_url: string;
  active_connections: number;
  needs_reauth_connections: number;
}

export interface AdminOAuthConnectionRow {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  app_id: string;
  app_name: string;
  provider_key: string;
  external_account_label: string;
  scopes: string[];
  status: string;
  expires_at: string | null;
  last_error: string;
  updated_at: string;
}

export interface AdminGatewayRow {
  id: string;
  name: string;
  slug: string;
  owner_email: string;
  default_policy: "allow" | "deny" | "require_approval" | string;
  rate_limit_per_min: number;
  enabled: boolean;
  firewall_enabled: boolean;
  upstreams_count: number;
  created_at: string;
}

export interface AdminGatewayUpstreamRow {
  id: string;
  name: string;
  slug: string;
  transport: string;
  enabled: boolean;
  health_status: string;
  circuit_state: "open" | "closed" | string;
  consecutive_failures: number;
  circuit_breaker_threshold: number;
  circuit_opened_at: string | null;
  last_error: string;
  last_synced_at: string | null;
  rate_limit_per_min: number;
  owner_email: string;
  gateways: Array<{ id: string; name: string; slug: string }>;
  updated_at: string;
}

export interface AdminAuditRow {
  id: number;
  user_email: string;
  actor_type: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}
