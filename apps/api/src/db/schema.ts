import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  real,
  primaryKey,
  uniqueIndex,
  index,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull().default(""),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    role: text("role").notNull().default("user"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const webSessions = sqliteTable(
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

export const hostFolders = sqliteTable(
  "host_folders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    parentId: text("parent_id").references(
      (): AnySQLiteColumn => hostFolders.id,
      { onDelete: "set null" },
    ),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("host_folders_user_id_idx").on(table.userId)],
);

export const sshKeys = sqliteTable(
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

export const hosts = sqliteTable(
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
      (): AnySQLiteColumn => hosts.id,
      { onDelete: "set null" },
    ),
    tags: text("tags", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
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

export const hostKeyHistory = sqliteTable(
  "host_key_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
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

export const secrets = sqliteTable(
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

export const terminalSessions = sqliteTable(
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

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    actorType: text("actor_type").notNull().default("user"),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id"),
    metadata: text("metadata", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'`),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("audit_events_user_created_idx").on(table.userId, table.createdAt),
    index("audit_events_resource_idx").on(table.userId, table.resourceType, table.resourceId),
  ],
);

export const hostMonitoringSamples = sqliteTable(
  "host_monitoring_samples",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    collectedAt: text("collected_at").notNull(),
    metrics: text("metrics", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    processes: text("processes", { mode: "json" })
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default(sql`'[]'`),
    containers: text("containers", { mode: "json" })
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default(sql`'[]'`),
    services: text("services", { mode: "json" })
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default(sql`'[]'`),
    warnings: text("warnings", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
  },
  (table) => [index("monitoring_samples_host_collected_idx").on(table.userId, table.hostId, table.collectedAt)],
);

export const resourceAlertEvents = sqliteTable(
  "resource_alert_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: text("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    alertKey: text("alert_key").notNull(),
    metric: text("metric").notNull(),
    severity: text("severity").notNull().default("warning"),
    value: real("value").notNull(),
    threshold: real("threshold").notNull(),
    message: text("message").notNull(),
    status: text("status").notNull().default("active"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    resolvedAt: text("resolved_at"),
  },
  (table) => [index("resource_alerts_host_idx").on(table.userId, table.hostId, table.lastSeenAt)],
);

export const remoteJobs = sqliteTable(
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

export const ephemeralDownloadLinks = sqliteTable(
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

export const agentEnrollments = sqliteTable(
  "agent_enrollments",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    hostId: text("host_id").references(() => hosts.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
  },
  (table) => [uniqueIndex("agent_enrollments_code_hash_unique").on(table.codeHash)],
);

export const agentCommands = sqliteTable(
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
    payload: text("payload", { mode: "json" }).$type<unknown>().notNull(),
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

export const agentTerminalIo = sqliteTable(
  "agent_terminal_io",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sessionId: text("session_id")
      .notNull()
      .references(() => terminalSessions.id, { onDelete: "cascade" }),
    direction: text("direction").notNull(),
    data: text("data").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("agent_terminal_io_session_idx").on(table.sessionId, table.direction, table.id)],
);

export const oauthClients = sqliteTable("oauth_clients", {
  clientId: text("client_id").primaryKey(),
  clientName: text("client_name").notNull(),
  redirectUris: text("redirect_uris", { mode: "json" }).$type<string[]>().notNull(),
  grantTypes: text("grant_types", { mode: "json" }).$type<string[]>().notNull(),
  responseTypes: text("response_types", { mode: "json" }).$type<string[]>().notNull(),
  scope: text("scope").notNull(),
  tokenEndpointAuthMethod: text("token_endpoint_auth_method").notNull().default("none"),
  createdAt: text("created_at").notNull(),
});

export const mcpTokens = sqliteTable(
  "mcp_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull().default(sql`'["read"]'`),
    hostRestrictionsEnabled: integer("host_restrictions_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    pathRestrictionsEnabled: integer("path_restrictions_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    allowedPaths: text("allowed_paths", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    commandRestrictionsEnabled: integer("command_restrictions_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    allowedCommands: text("allowed_commands", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    requireApproval: integer("require_approval", { mode: "boolean" })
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

export const oauthAuthorizationCodes = sqliteTable("oauth_authorization_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  resource: text("resource").notNull(),
  scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull(),
  allowedHosts: text("allowed_hosts", { mode: "json" })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  codeChallenge: text("code_challenge").notNull(),
  codeChallengeMethod: text("code_challenge_method").notNull().default("S256"),
  expiresAt: text("expires_at").notNull(),
  consumedAt: text("consumed_at"),
  createdAt: text("created_at").notNull(),
});

export const oauthRefreshTokens = sqliteTable(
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
    scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull(),
    allowedHosts: text("allowed_hosts", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    expiresAt: text("expires_at").notNull(),
    revokedAt: text("revoked_at"),
    replacedByHash: text("replaced_by_hash"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("oauth_refresh_family_idx").on(table.tokenFamilyId)],
);

export const oauthUserGrants = sqliteTable(
  "oauth_user_grants",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    scopes: text("scopes", { mode: "json" }).$type<string[]>().notNull(),
    hostRestrictionsEnabled: integer("host_restrictions_enabled", { mode: "boolean" })
      .notNull()
      .default(true),
    allowedHosts: text("allowed_hosts", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    pathRestrictionsEnabled: integer("path_restrictions_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    allowedPaths: text("allowed_paths", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    commandRestrictionsEnabled: integer("command_restrictions_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    allowedCommands: text("allowed_commands", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    requireApproval: integer("require_approval", { mode: "boolean" })
      .notNull()
      .default(false),
    connectedAt: text("connected_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    revokedAt: text("revoked_at"),
  },
  (table) => [uniqueIndex("oauth_user_grants_user_client_unique").on(table.userId, table.clientId)],
);

export const mcpTokenHosts = sqliteTable(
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

export const mcpApprovals = sqliteTable(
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
    payloadSummary: text("payload_summary", { mode: "json" })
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

export const localMcpServers = sqliteTable(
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
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
    approvalRequired: integer("approval_required", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("local_mcp_servers_owner_idx").on(table.ownerUserId)],
);

export const localMcpServerRuntime = sqliteTable("local_mcp_server_runtime", {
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

export const localMcpServerTools = sqliteTable(
  "local_mcp_server_tools",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id")
      .notNull()
      .references(() => localMcpServers.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    toolDescription: text("tool_description").notNull().default(""),
    inputSchema: text("input_schema", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'`),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
    discoveredAt: text("discovered_at").notNull(),
  },
  (table) => [uniqueIndex("local_mcp_server_tools_unique").on(table.serverId, table.toolName)],
);

export const privilegedDevicePolicies = sqliteTable("privileged_device_policies", {
  hostId: text("host_id")
    .primaryKey()
    .references(() => hosts.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  readOnlyEnabled: integer("read_only_enabled", { mode: "boolean" }).notNull().default(false),
  allowedOperations: text("allowed_operations", { mode: "json" })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  policyVersion: integer("policy_version").notNull().default(1),
  deviceKeyId: text("device_key_id").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

export const privilegedRequestNonces = sqliteTable(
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

export const webhookEndpoints = sqliteTable(
  "webhook_endpoints",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    secret: text("secret").notNull(),
    description: text("description").notNull().default(""),
    events: text("events", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'["alert.cpu", "alert.memory", "alert.disk"]'`),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("webhook_endpoints_user_idx").on(table.userId)],
);

export const webhookDeliveries = sqliteTable(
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

