import type {
  EnhancedMcpToolDefinition,
  McpCallerContext,
  McpPlatformDataSource,
  McpPromptDefinition,
  McpResourceDefinition,
} from "./types";

export const ENHANCED_MCP_RESOURCES: McpResourceDefinition[] = [
  {
    uri: "momken://fleet/devices",
    name: "Enrolled Devices Fleet Inventory",
    description: "Live JSON snapshot of enrolled Linux hosts and Connector Agent connectivity.",
    mimeType: "application/json",
  },
  {
    uri: "momken://gateway/health",
    name: "MCP Gateway Control Plane Health",
    description: "Summary of bound upstreams, circuit breaker states, and firewall posture.",
    mimeType: "application/json",
  },
  {
    uri: "momken://alerts/active",
    name: "Active Infrastructure Alerts",
    description: "Active CPU, memory, disk, and offline host alerts across enrolled devices.",
    mimeType: "application/json",
  },
  {
    uri: "momken://marketplace/installed",
    name: "Installed Marketplace Apps & OAuth Connections",
    description: "Installed MCP/OpenAPI marketplace apps and active external OAuth2 account bindings.",
    mimeType: "application/json",
  },
  {
    uri: "momken://billing/quotas",
    name: "Subscription Plan & Quota Status",
    description: "Current plan limits and real-time usage counts for devices, gateways, upstreams, and RPM.",
    mimeType: "application/json",
  },
];

export const ENHANCED_MCP_PROMPTS: McpPromptDefinition[] = [
  {
    name: "incident_triage",
    title: "Infrastructure Incident Triage",
    description:
      "Step-by-step runbook for investigating active resource alerts, unreachable agents, high load, and audit trails.",
    arguments: [
      {
        name: "host_id",
        description: "Optional host ID to focus triage on a single device.",
        required: false,
      },
    ],
  },
  {
    name: "fleet_health_audit",
    title: "Fleet Health & Capacity Audit",
    description:
      "Structured prompt to inspect fleet online ratio, resource alert distribution, and subscription quota headroom.",
    arguments: [],
  },
  {
    name: "security_posture_review",
    title: "Security & Secrets Posture Review",
    description:
      "Checklist to review gateway firewall policies, pending human approvals, OAuth connections, and vault secret metadata.",
    arguments: [],
  },
  {
    name: "gateway_policy_check",
    title: "MCP Gateway Routing & Policy Inspection",
    description:
      "Verify canonical /mcp gateway configuration, circuit breakers, and rule evaluation coverage.",
    arguments: [
      {
        name: "gateway_slug",
        description: "Optional gateway slug (defaults to primary /mcp gateway).",
        required: false,
      },
    ],
  },
];

function strArg(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  return val === undefined || val === null ? "" : String(val).trim();
}

function numArg(args: Record<string, unknown>, key: string, fallback: number): number {
  const raw = Number(args[key]);
  return Number.isFinite(raw) ? raw : fallback;
}

function allowedHostIdsFor(caller: McpCallerContext): string[] | null {
  return caller.hostRestrictionsEnabled ? caller.allowedHostIds : null;
}

export function buildEnhancedMcpTools(): EnhancedMcpToolDefinition[] {
  return [
    {
      name: "fleet_overview",
      title: "Fleet overview",
      description:
        "Summarize enrolled hosts, online Connector Agents, active alerts, and recent job volume.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: { type: "object", properties: {} },
      handler: async ({ caller, dataSource }) => {
        const allowHosts = allowedHostIdsFor(caller);
        const devices = await dataSource.listFleetHosts(caller.userId, allowHosts);
        const activeAlerts = await dataSource.listResourceAlerts(caller.userId, {
          status: "active",
          limit: 50,
          allowedHostIds: allowHosts,
        });
        const recentJobs = await dataSource.countRecentJobs(caller.userId);
        const onlineCount = devices.filter((d) => d.online).length;
        return {
          total_devices: devices.length,
          online_devices: onlineCount,
          offline_devices: Math.max(0, devices.length - onlineCount),
          active_alerts: activeAlerts.length,
          recent_jobs_24h: recentJobs,
          devices: devices.map((d) => ({
            id: d.id,
            name: d.name,
            hostname: d.hostname,
            connection_type: d.connectionType,
            online: d.online,
            agent_version: d.agentVersion,
          })),
        };
      },
    },
    {
      name: "device_alerts_list",
      title: "List device resource alerts",
      description: "List infrastructure alerts (CPU, memory, disk, offline) filtered by host and status.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          host_id: { type: "string", description: "Optional host ID filter" },
          status: {
            type: "string",
            enum: ["active", "acknowledged", "resolved", "all"],
            description: "Alert lifecycle filter (default active)",
          },
          limit: { type: "number", description: "Max alerts to return (1-100)" },
        },
      },
      handler: async ({ caller, dataSource }, args) => {
        const hostId = strArg(args, "host_id") || undefined;
        const status = strArg(args, "status") || "active";
        const limit = Math.min(Math.max(Math.round(numArg(args, "limit", 50)), 1), 100);
        const items = await dataSource.listResourceAlerts(caller.userId, {
          hostId,
          status,
          limit,
          allowedHostIds: allowedHostIdsFor(caller),
        });
        return { count: items.length, items };
      },
    },
    {
      name: "device_alert_acknowledge",
      title: "Acknowledge device alert",
      description: "Mark an active infrastructure alert as acknowledged.",
      readOnly: false,
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          alert_id: { type: "number", description: "Numeric alert ID from device_alerts_list" },
        },
        required: ["alert_id"],
      },
      handler: async ({ caller, dataSource }, args) => {
        const alertId = Math.trunc(numArg(args, "alert_id", 0));
        if (alertId <= 0) throw new Error("alert_id must be a positive integer");
        const updated = await dataSource.updateResourceAlertStatus(
          caller.userId,
          alertId,
          "acknowledged",
          caller.actorLabel,
          allowedHostIdsFor(caller),
        );
        if (!updated) throw new Error(`Alert ${alertId} not found or not permitted`);
        await dataSource.recordAudit?.({
          userId: caller.userId,
          action: "mcp.alert.acknowledged",
          resourceType: "alert",
          resourceId: String(alertId),
          metadata: { metric: updated.metric, host_id: updated.hostId },
        });
        return updated;
      },
    },
    {
      name: "device_alert_resolve",
      title: "Resolve device alert",
      description: "Mark an infrastructure alert as resolved.",
      readOnly: false,
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          alert_id: { type: "number", description: "Numeric alert ID from device_alerts_list" },
        },
        required: ["alert_id"],
      },
      handler: async ({ caller, dataSource }, args) => {
        const alertId = Math.trunc(numArg(args, "alert_id", 0));
        if (alertId <= 0) throw new Error("alert_id must be a positive integer");
        const updated = await dataSource.updateResourceAlertStatus(
          caller.userId,
          alertId,
          "resolved",
          caller.actorLabel,
          allowedHostIdsFor(caller),
        );
        if (!updated) throw new Error(`Alert ${alertId} not found or not permitted`);
        await dataSource.recordAudit?.({
          userId: caller.userId,
          action: "mcp.alert.resolved",
          resourceType: "alert",
          resourceId: String(alertId),
          metadata: { metric: updated.metric, host_id: updated.hostId },
        });
        return updated;
      },
    },
    {
      name: "marketplace_list_apps",
      title: "List Marketplace apps",
      description:
        "List official OAuth2 and custom MCP/OpenAPI apps in the Dynamic App Marketplace along with installation status.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          category: { type: "string" },
          source_type: { type: "string", enum: ["official", "custom", "all"] },
          installed_only: { type: "boolean" },
        },
      },
      handler: async ({ caller, dataSource }, args) => {
        const apps = await dataSource.listMarketplaceApps(caller.userId, {
          category: strArg(args, "category") || undefined,
          sourceType: strArg(args, "source_type") || undefined,
          installedOnly: Boolean(args.installed_only),
        });
        return {
          count: apps.length,
          apps: apps.map((a) => ({
            id: a.id,
            slug: a.slug,
            name: a.name,
            category: a.category,
            app_type: a.appType,
            source_type: a.sourceType,
            auth_mode: a.authMode,
            verified: a.verified,
            tool_count: a.toolCount,
            installed: a.installed,
            install_status: a.installStatus,
          })),
        };
      },
    },
    {
      name: "marketplace_app_inspect",
      title: "Inspect Marketplace app",
      description: "Inspect requested OAuth scopes, auth mode, and discovered tools of a Marketplace app by slug or ID.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          slug_or_id: { type: "string", description: "App slug or ID" },
        },
        required: ["slug_or_id"],
      },
      handler: async ({ caller, dataSource }, args) => {
        const key = strArg(args, "slug_or_id");
        if (!key) throw new Error("slug_or_id is required");
        const app = await dataSource.getMarketplaceApp(caller.userId, key);
        if (!app) throw new Error(`Marketplace app "${key}" not found`);
        return app;
      },
    },
    {
      name: "oauth_connections_list",
      title: "List OAuth connected accounts",
      description:
        "List connected third-party OAuth2 accounts (GitHub, Slack, Linear, Notion, Jira, Google, Figma) without exposing tokens.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: { type: "object", properties: {} },
      handler: async ({ caller, dataSource }) => {
        const connections = await dataSource.listOAuthConnections(caller.userId);
        return { count: connections.length, connections };
      },
    },
    {
      name: "gateway_list",
      title: "List MCP Gateways",
      description: "List configured MCP Gateways, canonical /mcp endpoint paths, firewall posture, and rate limits.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: { type: "object", properties: {} },
      handler: async ({ caller, origin, dataSource }) => {
        const gateways = await dataSource.listGateways(caller.userId);
        const cleanOrigin = origin.replace(/\/+$/, "");
        return {
          count: gateways.length,
          gateways: gateways.map((g) => ({
            ...g,
            full_endpoint_url: cleanOrigin ? `${cleanOrigin}${g.endpointPath}` : g.endpointPath,
          })),
        };
      },
    },
    {
      name: "gateway_upstreams_list",
      title: "List MCP Gateway upstreams",
      description: "Inspect registered upstream MCP/OpenAPI servers, health status, and circuit breaker counters.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: { type: "object", properties: {} },
      handler: async ({ caller, dataSource }) => {
        const upstreams = await dataSource.listGatewayUpstreams(caller.userId);
        return { count: upstreams.length, upstreams };
      },
    },
    {
      name: "gateway_policies_list",
      title: "List MCP Gateway policy rules",
      description: "Inspect allow/deny/require_approval guardrail rules configured on your MCP Gateways.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          gateway_id: { type: "string", description: "Optional gateway ID filter" },
        },
      },
      handler: async ({ caller, dataSource }, args) => {
        const policies = await dataSource.listGatewayPolicies(
          caller.userId,
          strArg(args, "gateway_id") || undefined,
        );
        return { count: policies.length, policies };
      },
    },
    {
      name: "gateway_audit_query",
      title: "Query MCP Gateway audit logs",
      description: "Query traced MCP tool calls, verdicts, firewall flags, and latencies.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          gateway_id: { type: "string" },
          verdict: {
            type: "string",
            enum: ["allowed", "blocked_policy", "blocked_firewall", "pending_approval", "rate_limited", "upstream_error"],
          },
          tool: { type: "string", description: "Substring filter on namespaced tool name" },
          limit: { type: "number", description: "Max rows to return (1-100)" },
        },
      },
      handler: async ({ caller, dataSource }, args) => {
        const limit = Math.min(Math.max(Math.round(numArg(args, "limit", 25)), 1), 100);
        const entries = await dataSource.queryGatewayAuditLogs(caller.userId, {
          gatewayId: strArg(args, "gateway_id") || undefined,
          verdict: strArg(args, "verdict") || undefined,
          toolQuery: strArg(args, "tool") || undefined,
          limit,
        });
        return { count: entries.length, entries };
      },
    },
    {
      name: "gateway_approvals_pending",
      title: "List pending MCP Gateway approvals",
      description: "List mutating MCP tool calls waiting for operator approval.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          gateway_id: { type: "string" },
        },
      },
      handler: async ({ caller, dataSource }, args) => {
        const approvals = await dataSource.listPendingGatewayApprovals(
          caller.userId,
          strArg(args, "gateway_id") || undefined,
        );
        return { count: approvals.length, approvals };
      },
    },
    {
      name: "gateway_reset_circuit",
      title: "Reset upstream circuit breaker",
      description: "Reset an open circuit breaker for an MCP upstream back to healthy closed state.",
      readOnly: false,
      requiredScope: "write",
      inputSchema: {
        type: "object",
        properties: {
          upstream_id: { type: "string", description: "Upstream ID to reset" },
        },
        required: ["upstream_id"],
      },
      handler: async ({ caller, dataSource }, args) => {
        const upstreamId = strArg(args, "upstream_id");
        if (!upstreamId) throw new Error("upstream_id is required");
        const updated = await dataSource.resetUpstreamCircuit(caller.userId, upstreamId);
        if (!updated) throw new Error(`Upstream "${upstreamId}" not found`);
        await dataSource.recordAudit?.({
          userId: caller.userId,
          action: "mcp.gateway.circuit_reset",
          resourceType: "mcp_upstream",
          resourceId: upstreamId,
          metadata: { slug: updated.slug },
        });
        return updated;
      },
    },
    {
      name: "billing_quota_status",
      title: "Subscription plan & quota status",
      description: "Inspect active subscription tier, enforced resource limits, and real-time usage counts.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: { type: "object", properties: {} },
      handler: ({ caller, dataSource }) => dataSource.getBillingQuotaStatus(caller.userId),
    },
    {
      name: "secrets_list_metadata",
      title: "List Vault secrets metadata",
      description:
        "List encrypted secret names, scopes, environments, and rotation versions (values are never returned).",
      readOnly: true,
      requiredScope: "read",
      inputSchema: {
        type: "object",
        properties: {
          scope: { type: "string", description: "Optional scope filter (global, host, job)" },
        },
      },
      handler: async ({ caller, dataSource }, args) => {
        const items = await dataSource.listSecretsMetadata(
          caller.userId,
          strArg(args, "scope") || undefined,
        );
        return { count: items.length, items };
      },
    },
    {
      name: "job_templates_list",
      title: "List job templates",
      description: "List saved automation command templates across environments.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: { type: "object", properties: {} },
      handler: async ({ caller, dataSource }) => {
        const templates = await dataSource.listJobTemplates(caller.userId);
        return { count: templates.length, templates };
      },
    },
    {
      name: "job_schedules_list",
      title: "List scheduled jobs",
      description: "List recurring remote execution schedules, cadences, and next run times.",
      readOnly: true,
      requiredScope: "read",
      inputSchema: { type: "object", properties: {} },
      handler: async ({ caller, dataSource }) => {
        const schedules = await dataSource.listJobSchedules(caller.userId);
        return { count: schedules.length, schedules };
      },
    },
  ];
}

export async function readEnhancedResource(
  uri: string,
  caller: McpCallerContext,
  dataSource: McpPlatformDataSource,
): Promise<Record<string, unknown> | null> {
  const allowHosts = allowedHostIdsFor(caller);

  if (uri === "momken://fleet/devices") {
    const devices = await dataSource.listFleetHosts(caller.userId, allowHosts);
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify({ devices, count: devices.length }, null, 2),
        },
      ],
    };
  }

  if (uri === "momken://gateway/health") {
    const gateways = await dataSource.listGateways(caller.userId);
    const upstreams = await dataSource.listGatewayUpstreams(caller.userId);
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify({ gateways, upstreams }, null, 2),
        },
      ],
    };
  }

  if (uri === "momken://alerts/active") {
    const alerts = await dataSource.listResourceAlerts(caller.userId, {
      status: "active",
      limit: 100,
      allowedHostIds: allowHosts,
    });
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify({ count: alerts.length, alerts }, null, 2),
        },
      ],
    };
  }

  if (uri === "momken://marketplace/installed") {
    const installed = await dataSource.listMarketplaceApps(caller.userId, { installedOnly: true });
    const connections = await dataSource.listOAuthConnections(caller.userId);
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              installed_count: installed.length,
              installed_apps: installed,
              oauth_connections: connections,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  if (uri === "momken://billing/quotas") {
    const quota = await dataSource.getBillingQuotaStatus(caller.userId);
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify(quota, null, 2),
        },
      ],
    };
  }

  return null;
}

export function renderEnhancedPrompt(
  name: string,
  args: Record<string, unknown>,
): Record<string, unknown> | null {
  const def = ENHANCED_MCP_PROMPTS.find((p) => p.name === name);
  if (!def) return null;

  if (name === "incident_triage") {
    const hostId = strArg(args, "host_id");
    const targetPhrase = hostId ? `device "${hostId}"` : "all enrolled devices with active alerts";
    return {
      description: def.description,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Perform an infrastructure incident triage on ${targetPhrase}:`,
              "1. Call `device_alerts_list` (and `fleet_overview`) to identify active alerts or offline hosts.",
              "2. Inspect host telemetry via `system_metrics` and `monitoring_history`.",
              "3. Review `gateway_audit_query` for recent failures or firewall blocks.",
              "4. Summarize root cause, blast radius, and safe remediation steps before running any write/exec tool.",
            ].join("\n"),
          },
        },
      ],
    };
  }

  if (name === "fleet_health_audit") {
    return {
      description: def.description,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Run a full fleet health & capacity audit:",
              "1. Call `fleet_overview` and `device_alerts_list` (status=all) to evaluate device uptime and saturation.",
              "2. Call `billing_quota_status` to check headroom on devices, gateways, upstreams, and RPM.",
              "3. Call `job_schedules_list` to verify recurring maintenance jobs are succeeding.",
              "4. Present prioritized recommendations.",
            ].join("\n"),
          },
        },
      ],
    };
  }

  if (name === "security_posture_review") {
    return {
      description: def.description,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Audit workspace security posture across Momken Terminal:",
              "1. Call `gateway_list` and `gateway_policies_list` to verify default policy and firewall settings.",
              "2. Call `gateway_approvals_pending` and `gateway_audit_query` (verdict=blocked_firewall) to review blocked/pending actions.",
              "3. Call `oauth_connections_list` and `secrets_list_metadata` to review external permissions and secret rotation versions.",
            ].join("\n"),
          },
        },
      ],
    };
  }

  const gwSlug = strArg(args, "gateway_slug") || "default";
  return {
    description: def.description,
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: [
            `Inspect MCP Gateway "${gwSlug}" served at canonical /mcp:`,
            "1. Call `gateway_list` and `gateway_upstreams_list` to inspect circuit breaker states and health.",
            "2. Call `gateway_policies_list` to review allow/deny/require_approval precedence.",
            "3. Highlight any tripped circuit breakers (can be reset with `gateway_reset_circuit`) or overly permissive rules.",
          ].join("\n"),
        },
      },
    ],
  };
}
