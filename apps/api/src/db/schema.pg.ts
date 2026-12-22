import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  integer,
  serial,
  boolean,
  jsonb,
  doublePrecision,
  primaryKey,
  uniqueIndex,
  index,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull().default(""),
    isActive: boolean("is_active").notNull().default(true),
    role: text("role").notNull().default("user"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const webSessions = pgTable(
  "web_sessions",
  {
    idHash: text("id_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    userAgent: text("user_agent").notNull().default(""),
    ipAddress: text("ip_address").notNull().default(""),
  },
  (table) => [index("web_sessions_user_id_idx").on(table.userId)],
);

export const hostFolders = pgTable(
  "host_folders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    parentId: text("parent_id").references(
      (): AnyPgColumn => hostFolders.id,
      { onDelete: "set null" },
    ),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("host_folders_user_id_idx").on(table.userId)],
);

export const sshKeys = pgTable(
  "ssh_keys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyType: text("key_type").notNull().default("ssh-ed25519"),
    publicKey: text("public_key").notNull(),
    fingerprint: text("fingerprint").notNull(),
    privateKeyCiphertext: text("private_key_ciphertext").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("ssh_keys_user_id_idx").on(table.userId)],
);

export const hosts = pgTable(
  "hosts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    folderId: text("folder_id").references(() => hostFolders.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    hostname: text("hostname").notNull(),
    port: integer("port").notNull().default(22),
    username: text("username").notNull(),
    authType: text("auth_type").notNull(),
    credentialCiphertext: text("credential_ciphertext"),
    sshKeyId: text("ssh_key_id").references(() => sshKeys.id, {
      onDelete: "set null",
    }),
    jumpHostId: text("jump_host_id").references(
      (): AnyPgColumn => hosts.id,
      { onDelete: "set null" },
    ),
    tags: jsonb("tags")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    notes: text("notes").notNull().default(""),
    trustedHostKeyBase64: text("trusted_host_key_base64"),
    trustedHostKeyFingerprint: text("trusted_host_key_fingerprint"),
    hostKeyTrustedAt: text("host_key_trusted_at"),
    connectionType: text("connection_type").notNull().default("ssh"),
    agentTokenHash: text("agent_token_hash"),
    agentLastSeenAt: text("agent_last_seen_at"),
    agentVersion: text("agent_version"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("hosts_user_id_idx").on(table.userId),
    uniqueIndex("hosts_agent_token_hash_unique").on(table.agentTokenHash),
  ],
);

export const hostKeyHistory = pgTable(
  "host_key_history",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    previousFingerprint: text("previous_fingerprint"),
    currentFingerprint: text("current_fingerprint"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("host_key_history_host_idx").on(table.hostId, table.createdAt)],
);

export const secrets = pgTable(
  "secrets",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    type: text("type").notNull().default("api_key"),
    scope: text("scope").notNull().default("global"),
    scopeRef: text("scope_ref").notNull().default(""),
    environment: text("environment").notNull().default(""),
    valueCiphertext: text("value_ciphertext").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("secrets_user_name_scope_unique").on(
      table.userId,
      table.name,
      table.scope,
      table.scopeRef,
      table.environment,
    ),
  ],
);

export const terminalSessions = pgTable(
  "terminal_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    state: text("state").notNull(),
    cols: integer("cols").notNull(),
    rows: integer("rows").notNull(),
    transportType: text("transport_type").notNull().default("ssh"),
    startedAt: text("started_at").notNull(),
    endedAt: text("ended_at"),
  },
  (table) => [index("terminal_sessions_user_idx").on(table.userId)],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    actorType: text("actor_type").notNull().default("user"),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("audit_events_user_created_idx").on(table.userId, table.createdAt),
    index("audit_events_resource_idx").on(table.userId, table.resourceType, table.resourceId),
  ],
);

export const hostMonitoringSamples = pgTable(
  "host_monitoring_samples",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    collectedAt: text("collected_at").notNull(),
    metrics: jsonb("metrics").$type<Record<string, unknown>>().notNull(),
    processes: jsonb("processes")
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    containers: jsonb("containers")
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    services: jsonb("services")
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    warnings: jsonb("warnings")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
  },
  (table) => [index("monitoring_samples_host_collected_idx").on(table.userId, table.hostId, table.collectedAt)],
);

export const resourceAlertEvents = pgTable(
  "resource_alert_events",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    alertKey: text("alert_key").notNull(),
    metric: text("metric").notNull(),
    severity: text("severity").notNull().default("warning"),
    value: doublePrecision("value").notNull(),
    threshold: doublePrecision("threshold").notNull(),
    message: text("message").notNull(),
    status: text("status").notNull().default("active"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    acknowledgedAt: text("acknowledged_at"),
    acknowledgedBy: text("acknowledged_by"),
    resolvedAt: text("resolved_at"),
  },
  (table) => [index("resource_alerts_host_idx").on(table.userId, table.hostId, table.lastSeenAt)],
);

export const remoteJobs = pgTable(
  "remote_jobs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenId: text("token_id").notNull(),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    command: text("command").notNull(),
    status: text("status").notNull(),
    output: text("output").notNull().default(""),
    exitCode: integer("exit_code").notNull().default(0),
    error: text("error").notNull().default(""),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
  },
  (table) => [index("remote_jobs_user_idx").on(table.userId, table.startedAt)],
);

export const ephemeralDownloadLinks = pgTable(
  "ephemeral_download_links",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    filePath: text("file_path").notNull(),
    fileName: text("file_name").notNull(),
    fileSize: integer("file_size").notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    redeemedAt: text("redeemed_at"),
  },
  (table) => [index("ephemeral_downloads_expires_idx").on(table.expiresAt)],
);

export const agentEnrollments = pgTable(
  "agent_enrollments",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hostId: text("host_id").references(() => hosts.id, { onDelete: "cascade" }),
    folderId: text("folder_id").references(() => hostFolders.id, { onDelete: "set null" }),
    tags: jsonb("tags")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    codeHash: text("code_hash").notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
  },
  (table) => [uniqueIndex("agent_enrollments_code_hash_unique").on(table.codeHash)],
);

export const agentCommands = pgTable(
  "agent_commands",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<unknown>().notNull(),
    status: text("status").notNull().default("queued"),
    output: text("output").notNull().default(""),
    exitCode: integer("exit_code").notNull().default(0),
    error: text("error").notNull().default(""),
    createdAt: text("created_at").notNull(),
    claimedAt: text("claimed_at"),
    finishedAt: text("finished_at"),
  },
  (table) => [index("agent_commands_host_status_idx").on(table.hostId, table.status, table.createdAt)],
);

export const agentTerminalIo = pgTable(
  "agent_terminal_io",
  {
    id: serial("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => terminalSessions.id, { onDelete: "cascade" }),
    direction: text("direction").notNull(),
    data: text("data").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("agent_terminal_io_session_idx").on(table.sessionId, table.direction, table.id)],
);

export const oauthClients = pgTable("oauth_clients", {
  clientId: text("client_id").primaryKey(),
  clientName: text("client_name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  grantTypes: jsonb("grant_types").$type<string[]>().notNull(),
  responseTypes: jsonb("response_types").$type<string[]>().notNull(),
  scope: text("scope").notNull(),
  tokenEndpointAuthMethod: text("token_endpoint_auth_method").notNull().default("none"),
  createdAt: text("created_at").notNull(),
});

export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default(sql`'["read"]'::jsonb`),
    hostRestrictionsEnabled: boolean("host_restrictions_enabled")
      .notNull()
      .default(false),
    pathRestrictionsEnabled: boolean("path_restrictions_enabled")
      .notNull()
      .default(false),
    allowedPaths: jsonb("allowed_paths")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    commandRestrictionsEnabled: boolean("command_restrictions_enabled")
      .notNull()
      .default(false),
    allowedCommands: jsonb("allowed_commands")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    requireApproval: boolean("require_approval")
      .notNull()
      .default(false),
    oauthClientId: text("oauth_client_id").references(() => oauthClients.clientId, {
      onDelete: "set null",
    }),
    createdAt: text("created_at").notNull(),
    lastUsedAt: text("last_used_at"),
    expiresAt: text("expires_at"),
    revokedAt: text("revoked_at"),
  },
  (table) => [
    uniqueIndex("mcp_tokens_hash_unique").on(table.tokenHash),
    index("mcp_tokens_user_idx").on(table.userId),
  ],
);

export const oauthAuthorizationCodes = pgTable("oauth_authorization_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  resource: text("resource").notNull(),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  allowedHosts: jsonb("allowed_hosts")
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  codeChallenge: text("code_challenge").notNull(),
  codeChallengeMethod: text("code_challenge_method").notNull().default("S256"),
  expiresAt: text("expires_at").notNull(),
  consumedAt: text("consumed_at"),
  createdAt: text("created_at").notNull(),
});

export const oauthRefreshTokens = pgTable(
  "oauth_refresh_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    tokenFamilyId: text("token_family_id").notNull(),
    mcpTokenId: text("mcp_token_id")
      .notNull()
      .references(() => mcpTokens.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    allowedHosts: jsonb("allowed_hosts")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    expiresAt: text("expires_at").notNull(),
    revokedAt: text("revoked_at"),
    replacedByHash: text("replaced_by_hash"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("oauth_refresh_family_idx").on(table.tokenFamilyId)],
);

export const oauthUserGrants = pgTable(
  "oauth_user_grants",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    hostRestrictionsEnabled: boolean("host_restrictions_enabled")
      .notNull()
      .default(true),
    allowedHosts: jsonb("allowed_hosts")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    pathRestrictionsEnabled: boolean("path_restrictions_enabled")
      .notNull()
      .default(false),
    allowedPaths: jsonb("allowed_paths")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    commandRestrictionsEnabled: boolean("command_restrictions_enabled")
      .notNull()
      .default(false),
    allowedCommands: jsonb("allowed_commands")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    requireApproval: boolean("require_approval")
      .notNull()
      .default(false),
    connectedAt: text("connected_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    revokedAt: text("revoked_at"),
  },
  (table) => [uniqueIndex("oauth_user_grants_user_client_unique").on(table.userId, table.clientId)],
);

export const mcpTokenHosts = pgTable(
  "mcp_token_hosts",
  {
    tokenId: text("token_id")
      .notNull()
      .references(() => mcpTokens.id, { onDelete: "cascade" }),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.tokenId, table.hostId] })],
);

export const mcpApprovals = pgTable(
  "mcp_approvals",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenId: text("token_id")
      .notNull()
      .references(() => mcpTokens.id, { onDelete: "cascade" }),
    hostId: text("host_id").references(() => hosts.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    payloadSha256: text("payload_sha256").notNull(),
    payloadSummary: jsonb("payload_summary")
      .$type<Record<string, unknown>>()
      .notNull(),
    status: text("status").notNull().default("pending"),
    requestedAt: text("requested_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    decidedAt: text("decided_at"),
    decisionNote: text("decision_note").notNull().default(""),
    consumedAt: text("consumed_at"),
    privilegedOperation: text("privileged_operation"),
    privilegedArgumentsSha256: text("privileged_arguments_sha256"),
    privilegedPolicyVersion: integer("privileged_policy_version"),
  },
  (table) => [index("mcp_approvals_user_status_idx").on(table.userId, table.status, table.requestedAt)],
);

export const localMcpServers = pgTable(
  "local_mcp_servers",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    target: text("target").notNull().default("device"),
    hostId: text("host_id").references(() => hosts.id, { onDelete: "cascade" }),
    command: text("command").notNull(),
    argsCiphertext: text("args_ciphertext").notNull(),
    workingDirectory: text("working_directory").notNull().default(""),
    environmentCiphertext: text("environment_ciphertext").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    approvalRequired: boolean("approval_required").notNull().default(true),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("local_mcp_servers_owner_idx").on(table.ownerUserId)],
);

export const localMcpServerRuntime = pgTable("local_mcp_server_runtime", {
  serverId: text("server_id")
    .primaryKey()
    .references(() => localMcpServers.id, { onDelete: "cascade" }),
  ownerUserId: text("owner_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  state: text("state").notNull().default("stopped"),
  lastError: text("last_error").notNull().default(""),
  lastSeenAt: text("last_seen_at"),
  updatedAt: text("updated_at").notNull(),
});

export const localMcpServerTools = pgTable(
  "local_mcp_server_tools",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id")
      .notNull()
      .references(() => localMcpServers.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    toolDescription: text("tool_description").notNull().default(""),
    inputSchema: jsonb("input_schema")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    enabled: boolean("enabled").notNull().default(false),
    discoveredAt: text("discovered_at").notNull(),
  },
  (table) => [uniqueIndex("local_mcp_server_tools_unique").on(table.serverId, table.toolName)],
);

export const privilegedDevicePolicies = pgTable("privileged_device_policies", {
  hostId: text("host_id")
    .primaryKey()
    .references(() => hosts.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  readOnlyEnabled: boolean("read_only_enabled").notNull().default(false),
  allowedOperations: jsonb("allowed_operations")
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  policyVersion: integer("policy_version").notNull().default(1),
  deviceKeyId: text("device_key_id").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

export const privilegedRequestNonces = pgTable(
  "privileged_request_nonces",
  {
    deviceId: text("device_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    nonce: text("nonce").notNull(),
    expiresAt: text("expires_at").notNull(),
    consumedAt: text("consumed_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.deviceId, table.nonce] })],
);

export const webhookEndpoints = pgTable(
  "webhook_endpoints",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    secret: text("secret").notNull(),
    description: text("description").notNull().default(""),
    events: jsonb("events")
      .$type<string[]>()
      .notNull()
      .default(sql`'["alert.cpu", "alert.memory", "alert.disk"]'::jsonb`),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("webhook_endpoints_user_idx").on(table.userId)],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: text("id").primaryKey(),
    webhookId: text("webhook_id")
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    payload: text("payload").notNull(),
    statusCode: integer("status_code"),
    responseBody: text("response_body"),
    durationMs: integer("duration_ms").notNull().default(0),
    error: text("error"),
    deliveredAt: text("delivered_at").notNull(),
    status: text("status").notNull().default("pending"),
  },
  (table) => [
    index("webhook_deliveries_webhook_idx").on(
      table.webhookId,
      table.deliveredAt,
    ),
  ],
);

export const alertThresholds = pgTable(
  "alert_thresholds",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: text("host_id").references(() => hosts.id, { onDelete: "cascade" }),
    cpuPercent: doublePrecision("cpu_percent"),
    memoryPercent: doublePrecision("memory_percent"),
    diskPercent: doublePrecision("disk_percent"),
    load1m: doublePrecision("load_1m"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("alert_thresholds_user_idx").on(table.userId),
    index("alert_thresholds_host_idx").on(table.userId, table.hostId),
  ],
);

export const jobTemplates = pgTable(
  "job_templates",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    command: text("command").notNull(),
    tags: jsonb("tags")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    defaultEnvironment: text("default_environment").notNull().default("development"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("job_templates_user_idx").on(table.userId)],
);

export const monitoringSettings = pgTable("monitoring_settings", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  schedulerEnabled: boolean("scheduler_enabled").notNull().default(true),
  offlineCheckIntervalSec: integer("offline_check_interval_sec").notNull().default(30),
  offlineThresholdSec: integer("offline_threshold_sec").notNull().default(90),
  updatedAt: text("updated_at").notNull(),
});

export const jobSchedules = pgTable(
  "job_schedules",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    templateId: text("template_id").references(() => jobTemplates.id, { onDelete: "set null" }),
    command: text("command").notNull(),
    hostIds: jsonb("host_ids")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    cadenceType: text("cadence_type").notNull().default("interval_minutes"),
    intervalMinutes: integer("interval_minutes"),
    timeOfDay: text("time_of_day"),
    dayOfWeek: integer("day_of_week"),
    environment: text("environment").notNull().default("development"),
    timeoutSeconds: integer("timeout_seconds").notNull().default(60),
    enabled: boolean("enabled").notNull().default(true),
    lastRunAt: text("last_run_at"),
    nextRunAt: text("next_run_at"),
    lastStatus: text("last_status"),
    lastBatchId: text("last_batch_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("job_schedules_user_idx").on(table.userId, table.nextRunAt)],
);

export const userPreferences = pgTable("user_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  locale: text("locale").notNull().default("ar"),
  theme: text("theme").notNull().default("system"),
  density: text("density").notNull().default("comfortable"),
  updatedAt: text("updated_at").notNull(),
});

export interface GatewayDiscoveredToolRecord {
  name: string;
  title?: string;
  description?: string;
  readOnly?: boolean;
  requiredScope?: "read" | "write" | "exec";
  inputSchema?: Record<string, unknown>;
}

export interface GatewayDiscoveredResourceRecord {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface GatewayFirewallConfigRecord {
  enabled: boolean;
  blockCredentialPatterns: boolean;
  blockPrivateNetworkArgs: boolean;
  redactSecretsInResponses: boolean;
  redactSecretsInAudit: boolean;
  blockedKeywords: string[];
}

export const mcpGateways = pgTable(
  "mcp_gateways",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    defaultPolicy: text("default_policy").notNull().default("allow"),
    includeBuiltinTools: boolean("include_builtin_tools")
      .notNull()
      .default(true),
    rateLimitPerMin: integer("rate_limit_per_min").notNull().default(120),
    enabled: boolean("enabled").notNull().default(true),
    firewallConfig: jsonb("firewall_config")
      .$type<GatewayFirewallConfigRecord>()
      .notNull()
      .default(
        sql`'{"enabled":true,"blockCredentialPatterns":true,"blockPrivateNetworkArgs":true,"redactSecretsInResponses":true,"redactSecretsInAudit":true,"blockedKeywords":[]}'`,
      ),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("mcp_gateways_user_slug_unique").on(table.userId, table.slug),
    index("mcp_gateways_slug_idx").on(table.slug),
  ],
);

export const mcpGatewayUpstreams = pgTable(
  "mcp_gateway_upstreams",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    transport: text("transport").notNull().default("streamable_http"),
    endpointUrl: text("endpoint_url").notNull().default(""),
    localServerId: text("local_server_id").references(() => localMcpServers.id, {
      onDelete: "set null",
    }),
    authType: text("auth_type").notNull().default("none"),
    authHeaderName: text("auth_header_name").notNull().default(""),
    credentialsCiphertext: text("credentials_ciphertext").notNull().default(""),
    enabled: boolean("enabled").notNull().default(true),
    healthStatus: text("health_status").notNull().default("unknown"),
    lastError: text("last_error").notNull().default(""),
    lastSyncedAt: text("last_synced_at"),
    rateLimitPerMin: integer("rate_limit_per_min").notNull().default(60),
    circuitBreakerThreshold: integer("circuit_breaker_threshold").notNull().default(5),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    circuitState: text("circuit_state").notNull().default("closed"),
    circuitOpenedAt: text("circuit_opened_at"),
    discoveredTools: jsonb("discovered_tools")
      .$type<GatewayDiscoveredToolRecord[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    discoveredResources: jsonb("discovered_resources")
      .$type<GatewayDiscoveredResourceRecord[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("mcp_gateway_upstreams_user_slug_unique").on(table.userId, table.slug),
    index("mcp_gateway_upstreams_user_idx").on(table.userId),
  ],
);

export const mcpGatewayBindings = pgTable(
  "mcp_gateway_bindings",
  {
    gatewayId: text("gateway_id")
      .notNull()
      .references(() => mcpGateways.id, { onDelete: "cascade" }),
    upstreamId: text("upstream_id")
      .notNull()
      .references(() => mcpGatewayUpstreams.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    toolPrefix: text("tool_prefix").notNull().default(""),
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.gatewayId, table.upstreamId] })],
);

export const mcpGatewayPolicies = pgTable(
  "mcp_gateway_policies",
  {
    id: text("id").primaryKey(),
    gatewayId: text("gateway_id")
      .notNull()
      .references(() => mcpGateways.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    clientTarget: text("client_target").notNull().default("*"),
    upstreamId: text("upstream_id").references(() => mcpGatewayUpstreams.id, {
      onDelete: "cascade",
    }),
    toolPattern: text("tool_pattern").notNull().default("*"),
    effect: text("effect").notNull().default("allow"),
    priority: integer("priority").notNull().default(100),
    enabled: boolean("enabled").notNull().default(true),
    readOnlyOnly: boolean("read_only_only")
      .notNull()
      .default(false),
    maxArgsBytes: integer("max_args_bytes"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("mcp_gateway_policies_gateway_idx").on(table.gatewayId, table.priority)],
);

export const mcpGatewayKeys = pgTable(
  "mcp_gateway_keys",
  {
    id: text("id").primaryKey(),
    gatewayId: text("gateway_id")
      .notNull()
      .references(() => mcpGateways.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    scopes: jsonb("scopes")
      .$type<string[]>()
      .notNull()
      .default(sql`'["read"]'::jsonb`),
    rateLimitPerMin: integer("rate_limit_per_min"),
    lastUsedAt: text("last_used_at"),
    expiresAt: text("expires_at"),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("mcp_gateway_keys_hash_unique").on(table.keyHash),
    index("mcp_gateway_keys_gateway_idx").on(table.gatewayId),
  ],
);

export const mcpGatewayApprovals = pgTable(
  "mcp_gateway_approvals",
  {
    id: text("id").primaryKey(),
    gatewayId: text("gateway_id")
      .notNull()
      .references(() => mcpGateways.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    keyId: text("key_id").references(() => mcpGatewayKeys.id, {
      onDelete: "set null",
    }),
    upstreamId: text("upstream_id").references(() => mcpGatewayUpstreams.id, {
      onDelete: "set null",
    }),
    namespacedTool: text("namespaced_tool").notNull(),
    matchedPolicyId: text("matched_policy_id"),
    payloadSha256: text("payload_sha256").notNull(),
    argsSummary: jsonb("args_summary")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: text("status").notNull().default("pending"),
    requestedAt: text("requested_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    decidedAt: text("decided_at"),
    decisionNote: text("decision_note").notNull().default(""),
    consumedAt: text("consumed_at"),
  },
  (table) => [
    index("mcp_gateway_approvals_user_status_idx").on(
      table.userId,
      table.status,
      table.requestedAt,
    ),
  ],
);

export const mcpGatewayAuditLogs = pgTable(
  "mcp_gateway_audit_logs",
  {
    id: serial("id").primaryKey(),
    traceId: text("trace_id").notNull().default(""),
    gatewayId: text("gateway_id")
      .notNull()
      .references(() => mcpGateways.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    keyId: text("key_id"),
    actorLabel: text("actor_label").notNull().default(""),
    method: text("method").notNull(),
    upstreamId: text("upstream_id"),
    upstreamName: text("upstream_name").notNull().default(""),
    namespacedTool: text("namespaced_tool").notNull().default(""),
    upstreamTool: text("upstream_tool").notNull().default(""),
    policyDecision: text("policy_decision").notNull().default("allow"),
    verdict: text("verdict").notNull().default("allowed"),
    matchedPolicyId: text("matched_policy_id"),
    matchedPolicyName: text("matched_policy_name").notNull().default(""),
    status: text("status").notNull().default("success"),
    latencyMs: integer("latency_ms").notNull().default(0),
    requestSha256: text("request_sha256").notNull().default(""),
    argsSummary: jsonb("args_summary")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    firewallFlags: jsonb("firewall_flags")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    errorMessage: text("error_message").notNull().default(""),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("mcp_gateway_audit_gateway_idx").on(table.gatewayId, table.createdAt),
    index("mcp_gateway_audit_user_idx").on(table.userId, table.createdAt),
  ],
);

export const appMarketplaceItems = pgTable(
  "app_marketplace_items",
  {
    id: text("id").primaryKey(),
    publisherId: text("publisher_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    category: text("category").notNull().default("developer_tools"),
    appType: text("app_type").notNull().default("mcp"),
    sourceType: text("source_type").notNull().default("official"),
    authMode: text("auth_mode").notNull().default("manual_token"),
    description: text("description").notNull().default(""),
    manifestUrl: text("manifest_url").notNull().default(""),
    endpointUrl: text("endpoint_url").notNull().default(""),
    authType: text("auth_type").notNull().default("api_key"),
    authHeaderName: text("auth_header_name").notNull().default(""),
    requestedScopes: jsonb("requested_scopes")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    capabilities: jsonb("capabilities")
      .$type<string[]>()
      .notNull()
      .default(sql`'["tools", "resources"]'::jsonb`),
    discoveredTools: jsonb("discovered_tools")
      .$type<GatewayDiscoveredToolRecord[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    openapiSpecJson: text("openapi_spec_json").notNull().default(""),
    verified: boolean("verified").notNull().default(false),
    isPublic: boolean("is_public").notNull().default(true),
    downloadsCount: integer("downloads_count").notNull().default(0),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("app_marketplace_slug_unique").on(table.slug),
    index("app_marketplace_category_idx").on(table.category),
  ],
);

export const marketplaceOauthProviders = pgTable(
  "marketplace_oauth_providers",
  {
    id: text("id").primaryKey(),
    appId: text("app_id")
      .notNull()
      .references(() => appMarketplaceItems.id, { onDelete: "cascade" }),
    providerKey: text("provider_key").notNull(),
    providerKind: text("provider_kind").notNull().default("oauth2"),
    authorizeUrl: text("authorize_url").notNull(),
    tokenUrl: text("token_url").notNull(),
    revokeUrl: text("revoke_url").notNull().default(""),
    userinfoUrl: text("userinfo_url").notNull().default(""),
    clientId: text("client_id").notNull().default(""),
    clientSecretCiphertext: text("client_secret_ciphertext").notNull().default(""),
    envPrefix: text("env_prefix").notNull().default(""),
    defaultScopes: jsonb("default_scopes")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    usePkce: boolean("use_pkce").notNull().default(true),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("marketplace_oauth_providers_app_unique").on(table.appId),
    index("marketplace_oauth_providers_key_idx").on(table.providerKey),
  ],
);

export const appConnections = pgTable(
  "app_connections",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    appId: text("app_id")
      .notNull()
      .references(() => appMarketplaceItems.id, { onDelete: "cascade" }),
    label: text("label").notNull().default("Primary account"),
    externalAccountId: text("external_account_id").notNull().default(""),
    externalAccountLabel: text("external_account_label").notNull().default(""),
    grantedScopes: jsonb("granted_scopes")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    accessTokenCiphertext: text("access_token_ciphertext").notNull().default(""),
    refreshTokenCiphertext: text("refresh_token_ciphertext").notNull().default(""),
    expiresAt: text("expires_at"),
    status: text("status").notNull().default("active"),
    lastRefreshedAt: text("last_refreshed_at"),
    lastError: text("last_error").notNull().default(""),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("app_connections_user_app_idx").on(table.userId, table.appId),
    index("app_connections_status_idx").on(table.status),
  ],
);

export const appMarketplaceInstalls = pgTable(
  "app_marketplace_installs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    appId: text("app_id")
      .notNull()
      .references(() => appMarketplaceItems.id, { onDelete: "cascade" }),
    upstreamId: text("upstream_id").references(() => mcpGatewayUpstreams.id, {
      onDelete: "set null",
    }),
    gatewayId: text("gateway_id").references(() => mcpGateways.id, {
      onDelete: "set null",
    }),
    connectionId: text("connection_id").references(() => appConnections.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("installed"),
    credentialsCiphertext: text("credentials_ciphertext").notNull().default(""),
    installedAt: text("installed_at").notNull(),
  },
  (table) => [
    uniqueIndex("app_marketplace_user_app_unique").on(table.userId, table.appId),
    index("app_marketplace_installs_user_idx").on(table.userId),
  ],
);

export const subscriptionPlans = pgTable(
  "subscription_plans",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    monthlyPriceCents: integer("monthly_price_cents").notNull().default(0),
    maxDevices: integer("max_devices").notNull().default(5),
    maxGateways: integer("max_gateways").notNull().default(2),
    maxUpstreams: integer("max_upstreams").notNull().default(5),
    maxCallsPerMin: integer("max_calls_per_min").notNull().default(60),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("subscription_plans_slug_unique").on(table.slug)],
);

export const userSubscriptions = pgTable(
  "user_subscriptions",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("active"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("user_subscriptions_plan_idx").on(table.planId)],
);



