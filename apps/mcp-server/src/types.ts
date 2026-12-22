export type McpScope = "read" | "write" | "exec";

export interface McpCallerContext {
  tokenId: string;
  userId: string;
  actorLabel: string;
  scopes: McpScope[];
  hostRestrictionsEnabled: boolean;
  allowedHostIds: string[];
  requireApproval: boolean;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: Record<string, unknown>;
  error?: {
    code: number;
    message: string;
    data?: Record<string, unknown>;
  };
}

export interface FleetHostSummary {
  id: string;
  name: string;
  hostname: string;
  connectionType: string;
  online: boolean;
  agentLastSeenAt: string | null;
  agentVersion: string | null;
  tags: string[];
}

export interface ResourceAlertSummary {
  id: number;
  hostId: string;
  hostName?: string;
  metric: string;
  severity: string;
  value: number;
  threshold: number;
  message: string;
  status: string;
  firstSeenAt: string;
  lastSeenAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
}

export interface MarketplaceAppSummary {
  id: string;
  slug: string;
  name: string;
  category: string;
  appType: string;
  sourceType: string;
  authMode: string;
  verified: boolean;
  downloadsCount: number;
  toolCount: number;
  installed: boolean;
  installStatus: string;
  installedGatewayId: string | null;
  installedUpstreamId: string | null;
  description: string;
  endpointUrl: string;
  requestedScopes: string[];
  discoveredTools: Array<{
    name: string;
    title?: string;
    description?: string;
    readOnly?: boolean;
    requiredScope?: McpScope;
  }>;
}

export interface OAuthConnectionSummary {
  id: string;
  appId: string;
  appName: string;
  appSlug: string;
  label: string;
  externalAccountLabel: string;
  status: string;
  grantedScopes: string[];
  expiresAt: string | null;
  createdAt: string;
}

export interface GatewaySummary {
  id: string;
  name: string;
  slug: string;
  endpointPath: string;
  defaultPolicy: string;
  includeBuiltinTools: boolean;
  rateLimitPerMin: number;
  enabled: boolean;
  firewallEnabled: boolean;
}

export interface GatewayUpstreamSummary {
  id: string;
  name: string;
  slug: string;
  transport: string;
  endpointUrl: string;
  authType: string;
  enabled: boolean;
  healthStatus: string;
  circuitState: string;
  consecutiveFailures: number;
  circuitBreakerThreshold: number;
  rateLimitPerMin: number;
  toolCount: number;
  resourceCount: number;
  lastError: string;
  lastSyncedAt: string | null;
}

export interface GatewayPolicySummary {
  id: string;
  gatewayId: string;
  name: string;
  clientTarget: string;
  upstreamId: string | null;
  toolPattern: string;
  effect: string;
  priority: number;
  enabled: boolean;
  readOnlyOnly: boolean;
  maxArgsBytes: number | null;
}

export interface GatewayAuditSummary {
  id: number;
  traceId: string;
  gatewayId: string;
  actorLabel: string;
  method: string;
  upstreamName: string;
  namespacedTool: string;
  policyDecision: string;
  verdict: string;
  status: string;
  latencyMs: number;
  firewallFlags: string[];
  errorMessage: string;
  createdAt: string;
}

export interface GatewayApprovalSummary {
  id: string;
  gatewayId: string;
  upstreamId: string | null;
  namespacedTool: string;
  status: string;
  argsSummary: Record<string, unknown>;
  requestedAt: string;
  expiresAt: string;
}

export interface BillingQuotaSummary {
  planId: string;
  planSlug: string;
  planName: string;
  monthlyPriceCents: number;
  subscriptionStatus: string;
  limits: {
    maxDevices: number;
    maxGateways: number;
    maxUpstreams: number;
    maxCallsPerMin: number;
  };
  usage: {
    devices: number;
    gateways: number;
    upstreams: number;
    callsPerMin: number;
    calls24h: number;
  };
}

export interface SecretMetadataSummary {
  id: string;
  name: string;
  description: string;
  type: string;
  scope: string;
  scopeRef: string;
  environment: string;
  version: number;
  updatedAt: string;
}

export interface JobTemplateSummary {
  id: string;
  name: string;
  description: string;
  command: string;
  tags: string[];
  defaultEnvironment: string;
  updatedAt: string;
}

export interface JobScheduleSummary {
  id: string;
  name: string;
  command: string;
  hostIds: string[];
  cadenceType: string;
  intervalMinutes: number | null;
  enabled: boolean;
  lastStatus: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

type MaybePromise<T> = T | Promise<T>;

export interface McpPlatformDataSource {
  listFleetHosts(userId: string, allowedHostIds?: string[] | null): MaybePromise<FleetHostSummary[]>;
  countRecentJobs(userId: string): MaybePromise<number>;
  listResourceAlerts(
    userId: string,
    opts: { hostId?: string; status?: string; limit?: number; allowedHostIds?: string[] | null },
  ): MaybePromise<ResourceAlertSummary[]>;
  updateResourceAlertStatus(
    userId: string,
    alertId: number,
    nextStatus: "acknowledged" | "resolved",
    actorLabel: string,
    allowedHostIds?: string[] | null,
  ): MaybePromise<ResourceAlertSummary | null>;
  listMarketplaceApps(
    userId: string,
    opts: { category?: string; sourceType?: string; installedOnly?: boolean },
  ): MaybePromise<MarketplaceAppSummary[]>;
  getMarketplaceApp(userId: string, identifier: string): MaybePromise<MarketplaceAppSummary | null>;
  listOAuthConnections(userId: string): MaybePromise<OAuthConnectionSummary[]>;
  listGateways(userId: string): MaybePromise<GatewaySummary[]>;
  listGatewayUpstreams(userId: string): MaybePromise<GatewayUpstreamSummary[]>;
  listGatewayPolicies(userId: string, gatewayId?: string): MaybePromise<GatewayPolicySummary[]>;
  queryGatewayAuditLogs(
    userId: string,
    opts: { gatewayId?: string; verdict?: string; toolQuery?: string; limit?: number },
  ): MaybePromise<GatewayAuditSummary[]>;
  listPendingGatewayApprovals(userId: string, gatewayId?: string): MaybePromise<GatewayApprovalSummary[]>;
  resetUpstreamCircuit(userId: string, upstreamId: string): MaybePromise<GatewayUpstreamSummary | null>;
  getBillingQuotaStatus(userId: string): MaybePromise<BillingQuotaSummary>;
  listSecretsMetadata(userId: string, scopeFilter?: string): MaybePromise<SecretMetadataSummary[]>;
  listJobTemplates(userId: string): MaybePromise<JobTemplateSummary[]>;
  listJobSchedules(userId: string): MaybePromise<JobScheduleSummary[]>;
  authenticateBearerToken?(rawToken: string): MaybePromise<McpCallerContext | null>;
  recordAudit?(input: {
    userId: string;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }): MaybePromise<void>;
}

export interface EnhancedMcpToolDefinition {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  requiredScope: McpScope;
  inputSchema: Record<string, unknown>;
  handler: (
    ctx: {
      caller: McpCallerContext;
      origin: string;
      dataSource: McpPlatformDataSource;
    },
    args: Record<string, unknown>,
  ) => Promise<unknown> | unknown;
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface McpPromptArgument {
  name: string;
  description: string;
  required?: boolean;
}

export interface McpPromptDefinition {
  name: string;
  title: string;
  description: string;
  arguments: McpPromptArgument[];
}
