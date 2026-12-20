export type AdminLocale = "ar" | "en";
export type AdminTab = "overview" | "users" | "plans" | "marketplace" | "oauth" | "connections" | "gateways" | "audit";

export interface AdminUserSession {
  id: string;
  name: string;
  email: string;
  role: string;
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
  gateway_calls_24h: number;
  firewall_blocks_24h: number;
  pending_approvals: number;
  usage_series?: Array<{ date: string; label: string; calls: number; blocked: number }>;
  plan_distribution?: Array<{ plan_id: string; name: string; subscribers: number; mrr_cents: number }>;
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

export interface AdminMarketplaceRow {
  id: string;
  name: string;
  slug: string;
  category: string;
  app_type: "mcp" | "openapi";
  description: string;
  endpoint_url: string;
  auth_type: string;
  auth_header_name: string;
  tool_count: number;
  verified: boolean;
  is_public: boolean;
  downloads_count: number;
}

export interface AdminGatewayRow {
  id: string;
  name: string;
  slug: string;
  owner_email: string;
  default_policy: string;
  rate_limit_per_min: number;
  enabled: boolean;
  firewall_enabled: boolean;
  created_at: string;
}

export interface AdminAuditRow {
  id: number;
  user_email: string;
  actor_type: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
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
  updated_at: string;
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
