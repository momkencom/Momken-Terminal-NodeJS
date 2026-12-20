import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { eq } from "drizzle-orm";
import * as schema from "./schema";
import { hashPassword } from "../common/crypto";
import { seedDemoAccounts } from "./seeds";

export type AppDatabase = BetterSQLite3Database<typeof schema>;

const DDL_STATEMENTS = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  role TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users(email);

CREATE TABLE IF NOT EXISTS web_sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS web_sessions_user_id_idx ON web_sessions(user_id);

CREATE TABLE IF NOT EXISTS host_folders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES host_folders(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS host_folders_user_id_idx ON host_folders(user_id);

CREATE TABLE IF NOT EXISTS ssh_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_type TEXT NOT NULL DEFAULT 'ssh-ed25519',
  public_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  private_key_ciphertext TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ssh_keys_user_id_idx ON ssh_keys(user_id);

CREATE TABLE IF NOT EXISTS hosts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES host_folders(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  hostname TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 22,
  username TEXT NOT NULL,
  auth_type TEXT NOT NULL,
  credential_ciphertext TEXT,
  ssh_key_id TEXT REFERENCES ssh_keys(id) ON DELETE SET NULL,
  jump_host_id TEXT REFERENCES hosts(id) ON DELETE SET NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  trusted_host_key_base64 TEXT,
  trusted_host_key_fingerprint TEXT,
  host_key_trusted_at TEXT,
  connection_type TEXT NOT NULL DEFAULT 'ssh',
  agent_token_hash TEXT,
  agent_last_seen_at TEXT,
  agent_version TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS hosts_user_id_idx ON hosts(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS hosts_agent_token_hash_unique ON hosts(agent_token_hash);

CREATE TABLE IF NOT EXISTS host_key_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  previous_fingerprint TEXT,
  current_fingerprint TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS host_key_history_host_idx ON host_key_history(host_id, created_at);

CREATE TABLE IF NOT EXISTS secrets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'api_key',
  scope TEXT NOT NULL DEFAULT 'global',
  scope_ref TEXT NOT NULL DEFAULT '',
  environment TEXT NOT NULL DEFAULT '',
  value_ciphertext TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS secrets_user_name_scope_unique ON secrets(user_id, name, scope, scope_ref, environment);

CREATE TABLE IF NOT EXISTS terminal_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  cols INTEGER NOT NULL,
  rows INTEGER NOT NULL,
  transport_type TEXT NOT NULL DEFAULT 'ssh',
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS terminal_sessions_user_idx ON terminal_sessions(user_id);

CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL DEFAULT 'user',
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_events_user_created_idx ON audit_events(user_id, created_at);
CREATE INDEX IF NOT EXISTS audit_events_resource_idx ON audit_events(user_id, resource_type, resource_id);

CREATE TABLE IF NOT EXISTS host_monitoring_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  collected_at TEXT NOT NULL,
  metrics TEXT NOT NULL,
  processes TEXT NOT NULL DEFAULT '[]',
  containers TEXT NOT NULL DEFAULT '[]',
  services TEXT NOT NULL DEFAULT '[]',
  warnings TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS monitoring_samples_host_collected_idx ON host_monitoring_samples(user_id, host_id, collected_at);

CREATE TABLE IF NOT EXISTS resource_alert_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  alert_key TEXT NOT NULL,
  metric TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  value REAL NOT NULL,
  threshold REAL NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  acknowledged_at TEXT,
  acknowledged_by TEXT,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS resource_alerts_host_idx ON resource_alert_events(user_id, host_id, last_seen_at);

CREATE TABLE IF NOT EXISTS remote_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id TEXT NOT NULL,
  host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  command TEXT NOT NULL,
  status TEXT NOT NULL,
  output TEXT NOT NULL DEFAULT '',
  exit_code INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS remote_jobs_user_idx ON remote_jobs(user_id, started_at);

CREATE TABLE IF NOT EXISTS ephemeral_download_links (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  redeemed_at TEXT
);
CREATE INDEX IF NOT EXISTS ephemeral_downloads_expires_idx ON ephemeral_download_links(expires_at);

CREATE TABLE IF NOT EXISTS agent_enrollments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  host_id TEXT REFERENCES hosts(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES host_folders(id) ON DELETE SET NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  code_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS agent_enrollments_code_hash_unique ON agent_enrollments(code_hash);

CREATE TABLE IF NOT EXISTS agent_commands (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  output TEXT NOT NULL DEFAULT '',
  exit_code INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS agent_commands_host_status_idx ON agent_commands(host_id, status, created_at);

CREATE TABLE IF NOT EXISTS agent_terminal_io (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES terminal_sessions(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_terminal_io_session_idx ON agent_terminal_io(session_id, direction, id);

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  grant_types TEXT NOT NULL,
  response_types TEXT NOT NULL,
  scope TEXT NOT NULL,
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  scopes TEXT NOT NULL DEFAULT '["read"]',
  host_restrictions_enabled INTEGER NOT NULL DEFAULT 0,
  path_restrictions_enabled INTEGER NOT NULL DEFAULT 0,
  allowed_paths TEXT NOT NULL DEFAULT '[]',
  command_restrictions_enabled INTEGER NOT NULL DEFAULT 0,
  allowed_commands TEXT NOT NULL DEFAULT '[]',
  require_approval INTEGER NOT NULL DEFAULT 0,
  oauth_client_id TEXT REFERENCES oauth_clients(client_id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  expires_at TEXT,
  revoked_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS mcp_tokens_hash_unique ON mcp_tokens(token_hash);
CREATE INDEX IF NOT EXISTS mcp_tokens_user_idx ON mcp_tokens(user_id);

CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  resource TEXT NOT NULL,
  scopes TEXT NOT NULL,
  allowed_hosts TEXT NOT NULL DEFAULT '[]',
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL DEFAULT 'S256',
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  token_family_id TEXT NOT NULL,
  mcp_token_id TEXT NOT NULL REFERENCES mcp_tokens(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource TEXT NOT NULL,
  scopes TEXT NOT NULL,
  allowed_hosts TEXT NOT NULL DEFAULT '[]',
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  replaced_by_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_refresh_family_idx ON oauth_refresh_tokens(token_family_id);

CREATE TABLE IF NOT EXISTS oauth_user_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  scopes TEXT NOT NULL,
  host_restrictions_enabled INTEGER NOT NULL DEFAULT 1,
  allowed_hosts TEXT NOT NULL DEFAULT '[]',
  path_restrictions_enabled INTEGER NOT NULL DEFAULT 0,
  allowed_paths TEXT NOT NULL DEFAULT '[]',
  command_restrictions_enabled INTEGER NOT NULL DEFAULT 0,
  allowed_commands TEXT NOT NULL DEFAULT '[]',
  require_approval INTEGER NOT NULL DEFAULT 0,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS oauth_user_grants_user_client_unique ON oauth_user_grants(user_id, client_id);

CREATE TABLE IF NOT EXISTS mcp_token_hosts (
  token_id TEXT NOT NULL REFERENCES mcp_tokens(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  PRIMARY KEY (token_id, host_id)
);

CREATE TABLE IF NOT EXISTS mcp_approvals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id TEXT NOT NULL REFERENCES mcp_tokens(id) ON DELETE CASCADE,
  host_id TEXT REFERENCES hosts(id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  payload_summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT '',
  consumed_at TEXT,
  privileged_operation TEXT,
  privileged_arguments_sha256 TEXT,
  privileged_policy_version INTEGER
);
CREATE INDEX IF NOT EXISTS mcp_approvals_user_status_idx ON mcp_approvals(user_id, status, requested_at);

CREATE TABLE IF NOT EXISTS local_mcp_servers (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  target TEXT NOT NULL DEFAULT 'device',
  host_id TEXT REFERENCES hosts(id) ON DELETE CASCADE,
  command TEXT NOT NULL,
  args_ciphertext TEXT NOT NULL,
  working_directory TEXT NOT NULL DEFAULT '',
  environment_ciphertext TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  approval_required INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_mcp_servers_owner_idx ON local_mcp_servers(owner_user_id);

CREATE TABLE IF NOT EXISTS local_mcp_server_runtime (
  server_id TEXT PRIMARY KEY REFERENCES local_mcp_servers(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'stopped',
  last_error TEXT NOT NULL DEFAULT '',
  last_seen_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_mcp_server_tools (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL REFERENCES local_mcp_servers(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  tool_description TEXT NOT NULL DEFAULT '',
  input_schema TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 0,
  discovered_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS local_mcp_server_tools_unique ON local_mcp_server_tools(server_id, tool_name);

CREATE TABLE IF NOT EXISTS privileged_device_policies (
  host_id TEXT PRIMARY KEY REFERENCES hosts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0,
  read_only_enabled INTEGER NOT NULL DEFAULT 0,
  allowed_operations TEXT NOT NULL DEFAULT '[]',
  policy_version INTEGER NOT NULL DEFAULT 1,
  device_key_id TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS privileged_request_nonces (
  device_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT NOT NULL,
  PRIMARY KEY (device_id, nonce)
);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  events TEXT NOT NULL DEFAULT '["alert.cpu","alert.memory","alert.disk"]',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS webhook_endpoints_user_idx ON webhook_endpoints(user_id);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  status_code INTEGER,
  response_body TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  delivered_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_webhook_idx ON webhook_deliveries(webhook_id, delivered_at);

CREATE TABLE IF NOT EXISTS alert_thresholds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_id TEXT REFERENCES hosts(id) ON DELETE CASCADE,
  cpu_percent REAL,
  memory_percent REAL,
  disk_percent REAL,
  load_1m REAL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS alert_thresholds_user_idx ON alert_thresholds(user_id);
CREATE INDEX IF NOT EXISTS alert_thresholds_host_idx ON alert_thresholds(user_id, host_id);

CREATE TABLE IF NOT EXISTS job_templates (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  command TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  default_environment TEXT NOT NULL DEFAULT 'development',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS job_templates_user_idx ON job_templates(user_id);

CREATE TABLE IF NOT EXISTS monitoring_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  scheduler_enabled INTEGER NOT NULL DEFAULT 1,
  offline_check_interval_sec INTEGER NOT NULL DEFAULT 30,
  offline_threshold_sec INTEGER NOT NULL DEFAULT 90,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS job_schedules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  template_id TEXT REFERENCES job_templates(id) ON DELETE SET NULL,
  command TEXT NOT NULL,
  host_ids TEXT NOT NULL DEFAULT '[]',
  cadence_type TEXT NOT NULL DEFAULT 'interval_minutes',
  interval_minutes INTEGER,
  time_of_day TEXT,
  day_of_week INTEGER,
  environment TEXT NOT NULL DEFAULT 'development',
  timeout_seconds INTEGER NOT NULL DEFAULT 60,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  next_run_at TEXT,
  last_status TEXT,
  last_batch_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS job_schedules_user_idx ON job_schedules(user_id, next_run_at);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  locale TEXT NOT NULL DEFAULT 'ar',
  theme TEXT NOT NULL DEFAULT 'system',
  density TEXT NOT NULL DEFAULT 'comfortable',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_gateways (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  default_policy TEXT NOT NULL DEFAULT 'allow',
  include_builtin_tools INTEGER NOT NULL DEFAULT 1,
  rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
  enabled INTEGER NOT NULL DEFAULT 1,
  firewall_config TEXT NOT NULL DEFAULT '{"enabled":true,"blockCredentialPatterns":true,"blockPrivateNetworkArgs":true,"redactSecretsInResponses":true,"redactSecretsInAudit":true,"blockedKeywords":[]}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS mcp_gateways_user_slug_unique ON mcp_gateways(user_id, slug);
CREATE INDEX IF NOT EXISTS mcp_gateways_slug_idx ON mcp_gateways(slug);

CREATE TABLE IF NOT EXISTS mcp_gateway_upstreams (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  transport TEXT NOT NULL DEFAULT 'streamable_http',
  endpoint_url TEXT NOT NULL DEFAULT '',
  local_server_id TEXT REFERENCES local_mcp_servers(id) ON DELETE SET NULL,
  auth_type TEXT NOT NULL DEFAULT 'none',
  auth_header_name TEXT NOT NULL DEFAULT '',
  credentials_ciphertext TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  health_status TEXT NOT NULL DEFAULT 'unknown',
  last_error TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
  circuit_breaker_threshold INTEGER NOT NULL DEFAULT 5,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  circuit_state TEXT NOT NULL DEFAULT 'closed',
  circuit_opened_at TEXT,
  discovered_tools TEXT NOT NULL DEFAULT '[]',
  discovered_resources TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS mcp_gateway_upstreams_user_slug_unique ON mcp_gateway_upstreams(user_id, slug);
CREATE INDEX IF NOT EXISTS mcp_gateway_upstreams_user_idx ON mcp_gateway_upstreams(user_id);

CREATE TABLE IF NOT EXISTS mcp_gateway_bindings (
  gateway_id TEXT NOT NULL REFERENCES mcp_gateways(id) ON DELETE CASCADE,
  upstream_id TEXT NOT NULL REFERENCES mcp_gateway_upstreams(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  tool_prefix TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (gateway_id, upstream_id)
);

CREATE TABLE IF NOT EXISTS mcp_gateway_policies (
  id TEXT PRIMARY KEY,
  gateway_id TEXT NOT NULL REFERENCES mcp_gateways(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  client_target TEXT NOT NULL DEFAULT '*',
  upstream_id TEXT REFERENCES mcp_gateway_upstreams(id) ON DELETE CASCADE,
  tool_pattern TEXT NOT NULL DEFAULT '*',
  effect TEXT NOT NULL DEFAULT 'allow',
  priority INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1,
  read_only_only INTEGER NOT NULL DEFAULT 0,
  max_args_bytes INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mcp_gateway_policies_gateway_idx ON mcp_gateway_policies(gateway_id, priority);

CREATE TABLE IF NOT EXISTS mcp_gateway_keys (
  id TEXT PRIMARY KEY,
  gateway_id TEXT NOT NULL REFERENCES mcp_gateways(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  scopes TEXT NOT NULL DEFAULT '["read"]',
  rate_limit_per_min INTEGER,
  last_used_at TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS mcp_gateway_keys_hash_unique ON mcp_gateway_keys(key_hash);
CREATE INDEX IF NOT EXISTS mcp_gateway_keys_gateway_idx ON mcp_gateway_keys(gateway_id);

CREATE TABLE IF NOT EXISTS mcp_gateway_approvals (
  id TEXT PRIMARY KEY,
  gateway_id TEXT NOT NULL REFERENCES mcp_gateways(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_id TEXT REFERENCES mcp_gateway_keys(id) ON DELETE SET NULL,
  upstream_id TEXT REFERENCES mcp_gateway_upstreams(id) ON DELETE SET NULL,
  namespaced_tool TEXT NOT NULL,
  matched_policy_id TEXT,
  payload_sha256 TEXT NOT NULL,
  args_summary TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT '',
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS mcp_gateway_approvals_user_status_idx ON mcp_gateway_approvals(user_id, status, requested_at);

CREATE TABLE IF NOT EXISTS mcp_gateway_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trace_id TEXT NOT NULL DEFAULT '',
  gateway_id TEXT NOT NULL REFERENCES mcp_gateways(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_id TEXT,
  actor_label TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL,
  upstream_id TEXT,
  upstream_name TEXT NOT NULL DEFAULT '',
  namespaced_tool TEXT NOT NULL DEFAULT '',
  upstream_tool TEXT NOT NULL DEFAULT '',
  policy_decision TEXT NOT NULL DEFAULT 'allow',
  verdict TEXT NOT NULL DEFAULT 'allowed',
  matched_policy_id TEXT,
  matched_policy_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'success',
  latency_ms INTEGER NOT NULL DEFAULT 0,
  request_sha256 TEXT NOT NULL DEFAULT '',
  args_summary TEXT NOT NULL DEFAULT '{}',
  firewall_flags TEXT NOT NULL DEFAULT '[]',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mcp_gateway_audit_gateway_idx ON mcp_gateway_audit_logs(gateway_id, created_at);
CREATE INDEX IF NOT EXISTS mcp_gateway_audit_user_idx ON mcp_gateway_audit_logs(user_id, created_at);

CREATE TABLE IF NOT EXISTS app_marketplace_items (
  id TEXT PRIMARY KEY,
  publisher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'developer_tools',
  app_type TEXT NOT NULL DEFAULT 'mcp',
  description TEXT NOT NULL DEFAULT '',
  manifest_url TEXT NOT NULL DEFAULT '',
  endpoint_url TEXT NOT NULL DEFAULT '',
  auth_type TEXT NOT NULL DEFAULT 'api_key',
  auth_header_name TEXT NOT NULL DEFAULT '',
  capabilities TEXT NOT NULL DEFAULT '["tools", "resources"]',
  discovered_tools TEXT NOT NULL DEFAULT '[]',
  openapi_spec_json TEXT NOT NULL DEFAULT '',
  verified INTEGER NOT NULL DEFAULT 0,
  is_public INTEGER NOT NULL DEFAULT 1,
  downloads_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS app_marketplace_slug_unique ON app_marketplace_items(slug);
CREATE INDEX IF NOT EXISTS app_marketplace_category_idx ON app_marketplace_items(category);

CREATE TABLE IF NOT EXISTS marketplace_oauth_providers (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES app_marketplace_items(id) ON DELETE CASCADE,
  provider_key TEXT NOT NULL,
  provider_kind TEXT NOT NULL DEFAULT 'oauth2',
  authorize_url TEXT NOT NULL,
  token_url TEXT NOT NULL,
  revoke_url TEXT NOT NULL DEFAULT '',
  userinfo_url TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL DEFAULT '',
  client_secret_ciphertext TEXT NOT NULL DEFAULT '',
  env_prefix TEXT NOT NULL DEFAULT '',
  default_scopes TEXT NOT NULL DEFAULT '[]',
  use_pkce INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_oauth_providers_app_unique ON marketplace_oauth_providers(app_id);
CREATE INDEX IF NOT EXISTS marketplace_oauth_providers_key_idx ON marketplace_oauth_providers(provider_key);

CREATE TABLE IF NOT EXISTS app_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL REFERENCES app_marketplace_items(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Primary account',
  external_account_id TEXT NOT NULL DEFAULT '',
  external_account_label TEXT NOT NULL DEFAULT '',
  granted_scopes TEXT NOT NULL DEFAULT '[]',
  access_token_ciphertext TEXT NOT NULL DEFAULT '',
  refresh_token_ciphertext TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  last_refreshed_at TEXT,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS app_connections_user_app_idx ON app_connections(user_id, app_id);
CREATE INDEX IF NOT EXISTS app_connections_status_idx ON app_connections(status);

CREATE TABLE IF NOT EXISTS app_marketplace_installs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL REFERENCES app_marketplace_items(id) ON DELETE CASCADE,
  upstream_id TEXT REFERENCES mcp_gateway_upstreams(id) ON DELETE SET NULL,
  gateway_id TEXT REFERENCES mcp_gateways(id) ON DELETE SET NULL,
  connection_id TEXT REFERENCES app_connections(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'installed',
  credentials_ciphertext TEXT NOT NULL DEFAULT '',
  installed_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS app_marketplace_user_app_unique ON app_marketplace_installs(user_id, app_id);
CREATE INDEX IF NOT EXISTS app_marketplace_installs_user_idx ON app_marketplace_installs(user_id);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  monthly_price_cents INTEGER NOT NULL DEFAULT 0,
  max_devices INTEGER NOT NULL DEFAULT 5,
  max_gateways INTEGER NOT NULL DEFAULT 2,
  max_upstreams INTEGER NOT NULL DEFAULT 5,
  max_calls_per_min INTEGER NOT NULL DEFAULT 60,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_plans_slug_unique ON subscription_plans(slug);

CREATE TABLE IF NOT EXISTS user_subscriptions (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS user_subscriptions_plan_idx ON user_subscriptions(plan_id);
`;

export function defaultSqlitePath(): string {
  const configured = process.env.SQLITE_DB_PATH?.trim();
  if (configured) return configured;
  return "/tmp/momken-terminal.sqlite";
}

export interface DbInstance {
  sqlite: Database.Database;
  db: AppDatabase;
  dbPath: string;
}

const globalForDb = globalThis as typeof globalThis & {
  __momkenSqliteDb?: DbInstance;
};

export function createSqliteDatabase(dbPath = defaultSqlitePath()): DbInstance {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  if (dbPath !== ":memory:") {
    sqlite.pragma("journal_mode = WAL");
  }
  sqlite.exec(DDL_STATEMENTS);

  // Additive migration for existing agent_enrollments tables missing folder_id/tags
  const enrollmentColumns = sqlite
    .prepare("PRAGMA table_info(agent_enrollments)")
    .all() as Array<{ name: string }>;
  const enrollmentColNames = new Set(enrollmentColumns.map((col) => col.name));
  if (!enrollmentColNames.has("folder_id")) {
    sqlite.exec(
      "ALTER TABLE agent_enrollments ADD COLUMN folder_id TEXT REFERENCES host_folders(id) ON DELETE SET NULL",
    );
  }
  if (!enrollmentColNames.has("tags")) {
    sqlite.exec("ALTER TABLE agent_enrollments ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'");
  }

  // Additive migration for resource_alert_events acknowledgment columns
  const alertColumns = sqlite
    .prepare("PRAGMA table_info(resource_alert_events)")
    .all() as Array<{ name: string }>;
  const alertColNames = new Set(alertColumns.map((col) => col.name));
  if (!alertColNames.has("acknowledged_at")) {
    sqlite.exec("ALTER TABLE resource_alert_events ADD COLUMN acknowledged_at TEXT");
  }
  if (!alertColNames.has("acknowledged_by")) {
    sqlite.exec("ALTER TABLE resource_alert_events ADD COLUMN acknowledged_by TEXT");
  }

  // Additive migrations for MCP Gateway firewall, circuit breakers, resources, client policies, and trace audit fields
  const tableColumns = (table: string) =>
    new Set(
      (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
        (c) => c.name,
      ),
    );

  const gwCols = tableColumns("mcp_gateways");
  if (!gwCols.has("firewall_config")) {
    sqlite.exec(
      `ALTER TABLE mcp_gateways ADD COLUMN firewall_config TEXT NOT NULL DEFAULT '{"enabled":true,"blockCredentialPatterns":true,"blockPrivateNetworkArgs":true,"redactSecretsInResponses":true,"redactSecretsInAudit":true,"blockedKeywords":[]}'`,
    );
  }

  const upstreamCols = tableColumns("mcp_gateway_upstreams");
  if (!upstreamCols.has("rate_limit_per_min")) {
    sqlite.exec("ALTER TABLE mcp_gateway_upstreams ADD COLUMN rate_limit_per_min INTEGER NOT NULL DEFAULT 60");
  }
  if (!upstreamCols.has("circuit_breaker_threshold")) {
    sqlite.exec("ALTER TABLE mcp_gateway_upstreams ADD COLUMN circuit_breaker_threshold INTEGER NOT NULL DEFAULT 5");
  }
  if (!upstreamCols.has("consecutive_failures")) {
    sqlite.exec("ALTER TABLE mcp_gateway_upstreams ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0");
  }
  if (!upstreamCols.has("circuit_state")) {
    sqlite.exec("ALTER TABLE mcp_gateway_upstreams ADD COLUMN circuit_state TEXT NOT NULL DEFAULT 'closed'");
  }
  if (!upstreamCols.has("circuit_opened_at")) {
    sqlite.exec("ALTER TABLE mcp_gateway_upstreams ADD COLUMN circuit_opened_at TEXT");
  }
  if (!upstreamCols.has("discovered_resources")) {
    sqlite.exec("ALTER TABLE mcp_gateway_upstreams ADD COLUMN discovered_resources TEXT NOT NULL DEFAULT '[]'");
  }

  const policyCols = tableColumns("mcp_gateway_policies");
  if (!policyCols.has("client_target")) {
    sqlite.exec("ALTER TABLE mcp_gateway_policies ADD COLUMN client_target TEXT NOT NULL DEFAULT '*'");
  }

  const auditCols = tableColumns("mcp_gateway_audit_logs");
  if (!auditCols.has("trace_id")) {
    sqlite.exec("ALTER TABLE mcp_gateway_audit_logs ADD COLUMN trace_id TEXT NOT NULL DEFAULT ''");
  }
  if (!auditCols.has("verdict")) {
    sqlite.exec("ALTER TABLE mcp_gateway_audit_logs ADD COLUMN verdict TEXT NOT NULL DEFAULT 'allowed'");
  }
  if (!auditCols.has("firewall_flags")) {
    sqlite.exec("ALTER TABLE mcp_gateway_audit_logs ADD COLUMN firewall_flags TEXT NOT NULL DEFAULT '[]'");
  }

  const marketCols = tableColumns("app_marketplace_items");
  if (!marketCols.has("app_type")) {
    sqlite.exec("ALTER TABLE app_marketplace_items ADD COLUMN app_type TEXT NOT NULL DEFAULT 'mcp'");
  }
  if (!marketCols.has("auth_header_name")) {
    sqlite.exec("ALTER TABLE app_marketplace_items ADD COLUMN auth_header_name TEXT NOT NULL DEFAULT ''");
  }
  if (!marketCols.has("discovered_tools")) {
    sqlite.exec("ALTER TABLE app_marketplace_items ADD COLUMN discovered_tools TEXT NOT NULL DEFAULT '[]'");
  }
  if (!marketCols.has("openapi_spec_json")) {
    sqlite.exec("ALTER TABLE app_marketplace_items ADD COLUMN openapi_spec_json TEXT NOT NULL DEFAULT ''");
  }
  if (!marketCols.has("is_public")) {
    sqlite.exec("ALTER TABLE app_marketplace_items ADD COLUMN is_public INTEGER NOT NULL DEFAULT 1");
  }
  if (!marketCols.has("source_type")) {
    sqlite.exec("ALTER TABLE app_marketplace_items ADD COLUMN source_type TEXT NOT NULL DEFAULT 'official'");
  }
  if (!marketCols.has("auth_mode")) {
    sqlite.exec("ALTER TABLE app_marketplace_items ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'manual_token'");
  }
  if (!marketCols.has("requested_scopes")) {
    sqlite.exec("ALTER TABLE app_marketplace_items ADD COLUMN requested_scopes TEXT NOT NULL DEFAULT '[]'");
  }

  const installCols = tableColumns("app_marketplace_installs");
  if (!installCols.has("gateway_id")) {
    sqlite.exec("ALTER TABLE app_marketplace_installs ADD COLUMN gateway_id TEXT REFERENCES mcp_gateways(id) ON DELETE SET NULL");
  }
  if (!installCols.has("connection_id")) {
    sqlite.exec("ALTER TABLE app_marketplace_installs ADD COLUMN connection_id TEXT REFERENCES app_connections(id) ON DELETE SET NULL");
  }
  if (!installCols.has("status")) {
    sqlite.exec("ALTER TABLE app_marketplace_installs ADD COLUMN status TEXT NOT NULL DEFAULT 'installed'");
  }

  const db = drizzle(sqlite, { schema });
  const now = new Date().toISOString();

  // Close orphaned running jobs from a previous server restart
  sqlite
    .prepare(
      `UPDATE remote_jobs SET status='stopped', error='server restarted before job completion', finished_at=? WHERE status IN ('running', 'stopping') AND finished_at IS NULL`,
    )
    .run(now);

  // Close orphaned connecting/active SSH terminal sessions from previous process
  sqlite
    .prepare(
      `UPDATE terminal_sessions SET state='closed', ended_at=? WHERE transport_type='ssh' AND state IN ('connecting', 'active') AND ended_at IS NULL`,
    )
    .run(now);

  // Seed standard demo accounts (Admin, DevOps, Auditor) with full infrastructure state
  if (process.env.DEMO_LOGIN_ENABLED !== "false") {
    try {
      seedDemoAccounts(db, sqlite);
    } catch (err) {
      // Log failure non-destructively so database initialization continues
      console.error("[db] seedDemoAccounts error:", err);
    }
  }

  // Ensure configured bootstrap user exists if custom LOCAL_USER_EMAIL is provided
  const customUserEmail = process.env.LOCAL_USER_EMAIL?.trim().toLowerCase();
  if (customUserEmail) {
    const existing = db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, customUserEmail))
      .get();
    if (!existing) {
      const configuredPassword =
        process.env.LOCAL_ADMIN_PASSWORD ||
        crypto.randomBytes(24).toString("base64url");
      db.insert(schema.users)
        .values({
          id: crypto.randomUUID(),
          email: customUserEmail,
          name: "Local Admin",
          passwordHash: hashPassword(configuredPassword),
          isActive: true,
          role: "admin",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
  }

  // Seed default subscription plans & starter Marketplace catalog idempotently
  try {
    const defaultPlans = [
      {
        id: "plan_free",
        slug: "free",
        name: "Free Tier",
        description: "For solo operators exploring Connector Agent and unified MCP routing.",
        monthlyPriceCents: 0,
        maxDevices: 3,
        maxGateways: 1,
        maxUpstreams: 3,
        maxCallsPerMin: 60,
      },
      {
        id: "plan_team",
        slug: "team",
        name: "Team Pro",
        description: "For engineering teams managing fleets, policies, and shared integrations.",
        monthlyPriceCents: 9900,
        maxDevices: 25,
        maxGateways: 5,
        maxUpstreams: 20,
        maxCallsPerMin: 300,
      },
      {
        id: "plan_enterprise",
        slug: "enterprise",
        name: "Enterprise",
        description: "High-throughput gateways, audit governance, and priority SLA.",
        monthlyPriceCents: 29900,
        maxDevices: 250,
        maxGateways: 25,
        maxUpstreams: 100,
        maxCallsPerMin: 2000,
      },
    ];
    for (const plan of defaultPlans) {
      db.insert(schema.subscriptionPlans)
        .values({ ...plan, isActive: true, createdAt: now, updatedAt: now })
        .onConflictDoNothing()
        .run();
    }

    const allUsers = db.select({ id: schema.users.id, role: schema.users.role }).from(schema.users).all();
    for (const u of allUsers) {
      const assignedPlan = u.role === "admin" || u.role === "super_admin" ? "plan_enterprise" : "plan_team";
      db.insert(schema.userSubscriptions)
        .values({ userId: u.id, planId: assignedPlan, status: "active", updatedAt: now })
        .onConflictDoNothing()
        .run();
    }

    const publisher = allUsers.find((u) => u.role === "admin" || u.role === "super_admin") ?? allUsers[0];
    if (publisher) {
      const starterApps = [
        {
          id: "mkt_github_mcp",
          slug: "github-mcp",
          name: "GitHub MCP Server",
          category: "developer_tools",
          appType: "mcp",
          description: "Repositories, pull requests, issues, and workflow runs over Streamable HTTP MCP.",
          endpointUrl: "https://api.githubcopilot.com/mcp/",
          authType: "bearer",
          authHeaderName: "Authorization",
          capabilities: ["tools", "resources"],
          discoveredTools: [
            { name: "list_repositories", title: "List Repositories", description: "List accessible repositories.", readOnly: true, requiredScope: "read" as const },
            { name: "create_issue", title: "Create Issue", description: "Open a new repository issue.", readOnly: false, requiredScope: "write" as const },
            { name: "get_pull_request", title: "Get Pull Request", description: "Inspect pull request metadata and diff.", readOnly: true, requiredScope: "read" as const },
          ],
          openapiSpecJson: "",
          verified: true,
          downloadsCount: 842,
        },
        {
          id: "mkt_slack_mcp",
          slug: "slack-mcp",
          name: "Slack Messaging MCP",
          category: "communication",
          appType: "mcp",
          description: "Send alerts, inspect channels, and search workspace threads through one OAuth2/Bearer upstream.",
          endpointUrl: "https://mcp.slack.com/sse",
          authType: "oauth2",
          authHeaderName: "Authorization",
          capabilities: ["tools"],
          discoveredTools: [
            { name: "list_channels", title: "List Channels", description: "List public and joined channels.", readOnly: true, requiredScope: "read" as const },
            { name: "post_message", title: "Post Message", description: "Send a notification message to a channel.", readOnly: false, requiredScope: "write" as const },
          ],
          openapiSpecJson: "",
          verified: true,
          downloadsCount: 519,
        },
        {
          id: "mkt_brave_search",
          slug: "brave-search-api",
          name: "Brave Search REST API",
          category: "search",
          appType: "openapi",
          description: "Web and news search REST API auto-converted into policy-gated MCP tools via OpenAPI.",
          endpointUrl: "https://api.search.brave.com/res/v1",
          authType: "api_key",
          authHeaderName: "X-Subscription-Token",
          capabilities: ["tools", "openapi"],
          discoveredTools: [
            {
              name: "web_search",
              title: "GET /web/search",
              description: "Search the public web with Brave Search API.",
              readOnly: true,
              requiredScope: "read" as const,
              inputSchema: {
                type: "object",
                properties: {
                  q: { type: "string", description: "Search query string" },
                  count: { type: "integer", description: "Number of results (1-20)" },
                },
                required: ["q"],
                _http: { method: "GET", path: "/web/search", paramLocations: { q: "query", count: "query" } },
              },
            },
          ],
          openapiSpecJson: JSON.stringify({
            openapi: "3.0.3",
            info: { title: "Brave Search API", version: "1.0.0" },
            servers: [{ url: "https://api.search.brave.com/res/v1" }],
            paths: {
              "/web/search": {
                get: {
                  operationId: "web_search",
                  summary: "Search the public web with Brave Search API.",
                  parameters: [
                    { name: "q", in: "query", required: true, schema: { type: "string" }, description: "Search query string" },
                    { name: "count", in: "query", required: false, schema: { type: "integer" }, description: "Number of results (1-20)" },
                  ],
                },
              },
            },
          }),
          verified: true,
          downloadsCount: 394,
        },
        {
          id: "mkt_linear_mcp",
          slug: "linear-mcp",
          name: "Linear Issues MCP",
          category: "productivity",
          appType: "mcp",
          description: "Track sprints, create issues, and triage engineering bugs with API Key or OAuth2.",
          endpointUrl: "https://mcp.linear.app/mcp",
          authType: "api_key",
          authHeaderName: "Authorization",
          capabilities: ["tools", "resources"],
          discoveredTools: [
            { name: "list_issues", title: "List Issues", description: "Fetch issues by team or status.", readOnly: true, requiredScope: "read" as const },
            { name: "update_issue", title: "Update Issue", description: "Update issue state, priority, or assignee.", readOnly: false, requiredScope: "write" as const },
          ],
          openapiSpecJson: "",
          verified: true,
          downloadsCount: 276,
        },
        {
          id: "mkt_notion_mcp",
          slug: "notion-mcp",
          name: "Notion Workspace MCP",
          category: "productivity",
          appType: "mcp",
          description: "Search pages, query databases, and update team documentation through official Notion OAuth.",
          endpointUrl: "https://mcp.notion.com/mcp",
          authType: "oauth2",
          authHeaderName: "Authorization",
          capabilities: ["tools", "resources"],
          discoveredTools: [
            { name: "search_pages", title: "Search Pages", description: "Search pages and databases in the connected Notion workspace.", readOnly: true, requiredScope: "read" as const },
            { name: "create_page", title: "Create Page", description: "Create a new page inside a Notion database or parent page.", readOnly: false, requiredScope: "write" as const },
          ],
          openapiSpecJson: "",
          verified: true,
          downloadsCount: 618,
        },
        {
          id: "mkt_jira_mcp",
          slug: "jira-atlassian-mcp",
          name: "Jira & Confluence MCP",
          category: "developer_tools",
          appType: "mcp",
          description: "Manage Jira issues, sprints, and Confluence docs via official Atlassian OAuth 2.0 (3LO).",
          endpointUrl: "https://mcp.atlassian.com/v1/mcp",
          authType: "oauth2",
          authHeaderName: "Authorization",
          capabilities: ["tools", "resources"],
          discoveredTools: [
            { name: "search_jira_issues", title: "Search Jira Issues", description: "Run JQL queries across accessible Jira projects.", readOnly: true, requiredScope: "read" as const },
            { name: "create_jira_issue", title: "Create Jira Issue", description: "Create a new bug, story, or task in Jira.", readOnly: false, requiredScope: "write" as const },
            { name: "search_confluence", title: "Search Confluence", description: "Search engineering runbooks and documentation.", readOnly: true, requiredScope: "read" as const },
          ],
          openapiSpecJson: "",
          verified: true,
          downloadsCount: 485,
        },
        {
          id: "mkt_google_mcp",
          slug: "google-workspace-mcp",
          name: "Google Workspace MCP",
          category: "productivity",
          appType: "mcp",
          description: "Access Google Drive files, Docs, and Calendar events through official Google OAuth 2.0.",
          endpointUrl: "https://www.googleapis.com/drive/v3",
          authType: "oauth2",
          authHeaderName: "Authorization",
          capabilities: ["tools", "resources"],
          discoveredTools: [
            { name: "list_drive_files", title: "List Drive Files", description: "Search and list files in Google Drive.", readOnly: true, requiredScope: "read" as const },
            { name: "list_calendar_events", title: "List Calendar Events", description: "Read upcoming Google Calendar events.", readOnly: true, requiredScope: "read" as const },
          ],
          openapiSpecJson: "",
          verified: true,
          downloadsCount: 734,
        },
        {
          id: "mkt_figma_mcp",
          slug: "figma-design-mcp",
          name: "Figma Design MCP",
          category: "design",
          appType: "mcp",
          description: "Inspect design files, components, and comments using official Figma OAuth 2.0.",
          endpointUrl: "https://api.figma.com/v1",
          authType: "oauth2",
          authHeaderName: "Authorization",
          capabilities: ["tools", "resources"],
          discoveredTools: [
            { name: "get_file_components", title: "Get File Components", description: "Read design system components and metadata from a Figma file.", readOnly: true, requiredScope: "read" as const },
            { name: "list_file_comments", title: "List Comments", description: "Fetch review comments on a Figma design file.", readOnly: true, requiredScope: "read" as const },
          ],
          openapiSpecJson: "",
          verified: true,
          downloadsCount: 312,
        },
        {
          id: "mkt_cloudflare_api",
          slug: "cloudflare-dns-api",
          name: "Cloudflare DNS REST API",
          category: "infrastructure",
          appType: "openapi",
          description: "List zones and DNS records securely through Basic/Bearer/Custom header injection.",
          endpointUrl: "https://api.cloudflare.com/client/v4",
          authType: "custom_headers",
          authHeaderName: "Authorization",
          capabilities: ["tools", "openapi"],
          discoveredTools: [
            {
              name: "list_zones",
              title: "GET /zones",
              description: "List Cloudflare DNS zones.",
              readOnly: true,
              requiredScope: "read" as const,
              inputSchema: {
                type: "object",
                properties: {
                  name: { type: "string", description: "Filter by domain name" },
                },
                _http: { method: "GET", path: "/zones", paramLocations: { name: "query" } },
              },
            },
          ],
          openapiSpecJson: JSON.stringify({
            openapi: "3.0.3",
            info: { title: "Cloudflare DNS API", version: "4.0.0" },
            servers: [{ url: "https://api.cloudflare.com/client/v4" }],
            paths: {
              "/zones": {
                get: {
                  operationId: "list_zones",
                  summary: "List Cloudflare DNS zones.",
                  parameters: [{ name: "name", in: "query", required: false, schema: { type: "string" } }],
                },
              },
            },
          }),
          verified: true,
          downloadsCount: 211,
        },
      ];
      const managedOAuthScopes: Record<string, string[]> = {
        mkt_github_mcp: ["read:user", "repo"],
        mkt_slack_mcp: ["channels:read", "chat:write"],
        mkt_linear_mcp: ["read", "write"],
        mkt_notion_mcp: ["read_content", "update_content"],
        mkt_jira_mcp: ["read:jira-work", "write:jira-work", "offline_access"],
        mkt_google_mcp: ["openid", "email", "https://www.googleapis.com/auth/drive.readonly"],
        mkt_figma_mcp: ["file_read"],
      };
      for (const app of starterApps) {
        const scopes = managedOAuthScopes[app.id];
        db.insert(schema.appMarketplaceItems)
          .values({
            ...app,
            publisherId: publisher.id,
            sourceType: "official",
            authMode: scopes ? "managed_oauth" : "api_key",
            requestedScopes: scopes ?? [],
            manifestUrl: app.appType === "mcp" ? `${app.endpointUrl.replace(/\/+$/, "")}/.well-known/mcp.json` : "",
            isPublic: true,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .run();
      }

      // Upgrade previously seeded official apps to managed_oauth idempotently
      sqlite
        .prepare(
          `UPDATE app_marketplace_items
           SET source_type='official', auth_mode='managed_oauth', auth_type='oauth2', requested_scopes=?
           WHERE id='mkt_github_mcp'`,
        )
        .run(JSON.stringify(["read:user", "repo"]));
      sqlite
        .prepare(
          `UPDATE app_marketplace_items
           SET source_type='official', auth_mode='managed_oauth', auth_type='oauth2', requested_scopes=?
           WHERE id='mkt_slack_mcp'`,
        )
        .run(JSON.stringify(["channels:read", "chat:write"]));
      sqlite
        .prepare(
          `UPDATE app_marketplace_items
           SET source_type='official', auth_mode='managed_oauth', auth_type='oauth2', requested_scopes=?
           WHERE id='mkt_linear_mcp'`,
        )
        .run(JSON.stringify(["read", "write"]));

      // Seed official platform-managed OAuth providers (secrets stay empty until admin configures them or sets env vars)
      const oauthProviders = [
        {
          id: "oauthp_github",
          appId: "mkt_github_mcp",
          providerKey: "github",
          providerKind: "github_app",
          authorizeUrl: "https://github.com/login/oauth/authorize",
          tokenUrl: "https://github.com/login/oauth/access_token",
          revokeUrl: "",
          userinfoUrl: "https://api.github.com/user",
          envPrefix: "GITHUB",
          defaultScopes: ["read:user", "repo"],
          usePkce: true,
        },
        {
          id: "oauthp_slack",
          appId: "mkt_slack_mcp",
          providerKey: "slack",
          providerKind: "oauth2",
          authorizeUrl: "https://slack.com/oauth/v2/authorize",
          tokenUrl: "https://slack.com/api/oauth.v2.access",
          revokeUrl: "https://slack.com/api/auth.revoke",
          userinfoUrl: "https://slack.com/api/auth.test",
          envPrefix: "SLACK",
          defaultScopes: ["channels:read", "chat:write"],
          usePkce: false,
        },
        {
          id: "oauthp_linear",
          appId: "mkt_linear_mcp",
          providerKey: "linear",
          providerKind: "oauth2_pkce",
          authorizeUrl: "https://linear.app/oauth/authorize",
          tokenUrl: "https://api.linear.app/oauth/token",
          revokeUrl: "https://api.linear.app/oauth/revoke",
          userinfoUrl: "https://api.linear.app/graphql",
          envPrefix: "LINEAR",
          defaultScopes: ["read", "write"],
          usePkce: true,
        },
        {
          id: "oauthp_notion",
          appId: "mkt_notion_mcp",
          providerKey: "notion",
          providerKind: "oauth2",
          authorizeUrl: "https://api.notion.com/v1/oauth/authorize",
          tokenUrl: "https://api.notion.com/v1/oauth/token",
          revokeUrl: "",
          userinfoUrl: "https://api.notion.com/v1/users/me",
          envPrefix: "NOTION",
          defaultScopes: ["read_content", "update_content"],
          usePkce: false,
        },
        {
          id: "oauthp_jira",
          appId: "mkt_jira_mcp",
          providerKey: "jira",
          providerKind: "oauth2_pkce",
          authorizeUrl: "https://auth.atlassian.com/authorize",
          tokenUrl: "https://auth.atlassian.com/oauth/token",
          revokeUrl: "",
          userinfoUrl: "https://api.atlassian.com/me",
          envPrefix: "ATLASSIAN",
          defaultScopes: ["read:jira-work", "write:jira-work", "offline_access"],
          usePkce: true,
        },
        {
          id: "oauthp_google",
          appId: "mkt_google_mcp",
          providerKey: "google",
          providerKind: "oauth2_pkce",
          authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
          tokenUrl: "https://oauth2.googleapis.com/token",
          revokeUrl: "https://oauth2.googleapis.com/revoke",
          userinfoUrl: "https://openidconnect.googleapis.com/v1/userinfo",
          envPrefix: "GOOGLE",
          defaultScopes: ["openid", "email", "https://www.googleapis.com/auth/drive.readonly"],
          usePkce: true,
        },
        {
          id: "oauthp_figma",
          appId: "mkt_figma_mcp",
          providerKey: "figma",
          providerKind: "oauth2_pkce",
          authorizeUrl: "https://www.figma.com/oauth",
          tokenUrl: "https://api.figma.com/v1/oauth/token",
          revokeUrl: "",
          userinfoUrl: "https://api.figma.com/v1/me",
          envPrefix: "FIGMA",
          defaultScopes: ["file_read"],
          usePkce: true,
        },
      ];
      for (const provider of oauthProviders) {
        db.insert(schema.marketplaceOauthProviders)
          .values({
            ...provider,
            clientId: "",
            clientSecretCiphertext: "",
            enabled: true,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .run();
      }
    }
  } catch (err) {
    console.error("[db] marketplace/plans seed error:", err);
  }

  return { sqlite, db, dbPath };
}

export function getDatabase(dbPath?: string): DbInstance {
  if (dbPath) {
    return createSqliteDatabase(dbPath);
  }
  if (!globalForDb.__momkenSqliteDb) {
    globalForDb.__momkenSqliteDb = createSqliteDatabase();
  }
  return globalForDb.__momkenSqliteDb;
}
