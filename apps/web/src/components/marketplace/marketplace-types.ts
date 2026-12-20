export type MarketplaceAppType = "mcp" | "openapi";
export type MarketplaceSourceType = "official" | "custom";
export type MarketplaceAuthMode =
  | "managed_oauth"
  | "manual_token"
  | "api_key"
  | "basic"
  | "custom_headers"
  | "none";

export type MarketplaceAuthType =
  | "none"
  | "api_key"
  | "bearer"
  | "basic"
  | "custom_headers"
  | "oauth2";

export interface MarketplaceToolPreview {
  name: string;
  title: string;
  description: string;
  read_only: boolean;
  required_scope: "read" | "write" | "exec";
}

export interface MarketplaceOAuthProviderInfo {
  provider_key: string;
  provider_kind: "oauth2" | "github_app" | "oauth2_pkce" | string;
  configured: boolean;
  source: "database" | "env" | "unconfigured";
  enabled: boolean;
  use_pkce: boolean;
  env_prefix: string;
  default_scopes: string[];
  callback_url: string;
}

export interface MarketplaceConnectionDto {
  id: string;
  label: string;
  external_account_id: string;
  external_account_label: string;
  granted_scopes: string[];
  expires_at: string | null;
  status: "active" | "needs_reauth" | "revoked" | string;
  last_refreshed_at: string | null;
  last_error: string;
  created_at: string;
  is_bound: boolean;
}

export interface MarketplaceAppDto {
  id: string;
  name: string;
  slug: string;
  category: string;
  app_type: MarketplaceAppType;
  source_type: MarketplaceSourceType;
  auth_mode: MarketplaceAuthMode;
  requested_scopes: string[];
  description: string;
  endpoint_url: string;
  manifest_url: string;
  auth_type: MarketplaceAuthType;
  auth_header_name: string;
  capabilities: string[];
  tool_count: number;
  discovered_tools: MarketplaceToolPreview[];
  verified: boolean;
  is_public: boolean;
  downloads_count: number;
  installed: boolean;
  install_status: "not_installed" | "installed" | "connected" | "needs_reauth";
  installed_gateway_id: string | null;
  installed_upstream_id: string | null;
  active_connection_id: string | null;
  installed_at: string | null;
  is_owner: boolean;
  oauth_provider: MarketplaceOAuthProviderInfo | null;
  connections: MarketplaceConnectionDto[];
  created_at: string;
}

export interface MarketplaceGatewayOption {
  id: string;
  name: string;
  slug: string;
}
