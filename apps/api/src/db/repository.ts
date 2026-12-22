import type Database from "better-sqlite3";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { and, eq, inArray, isNull } from "drizzle-orm";
import * as sqliteSchema from "./schema";
import * as pgSchema from "./schema.pg";
import {
  getActiveDatabaseDialect,
  getDatabase,
  getPostgresDatabase,
  type DatabaseDialect,
} from "./index";

export type AppSchema = typeof sqliteSchema;
export type AsyncDb = BaseSQLiteDatabase<"async", unknown, AppSchema>;

export interface AsyncDatabaseContext {
  db: AsyncDb;
  tables: AppSchema;
  dialect: DatabaseDialect;
}

export function firstRow<T>(rows: T[]): T | undefined {
  return rows[0];
}

export function firstOrNull<T>(rows: T[]): T | null {
  return rows[0] ?? null;
}

export function isUniqueConstraintError(err: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as {
      code?: unknown;
      errno?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    const code = typeof record.code === "string" ? record.code : "";
    if (
      code === "23505" ||
      code === "SQLITE_CONSTRAINT_UNIQUE" ||
      code === "SQLITE_CONSTRAINT_PRIMARYKEY"
    ) {
      return true;
    }
    const msg = typeof record.message === "string" ? record.message : "";
    if (
      /duplicate key value violates unique constraint/i.test(msg) ||
      /UNIQUE constraint failed/i.test(msg) ||
      /PRIMARY KEY constraint failed/i.test(msg)
    ) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

interface SqliteMutexState {
  db: AsyncDb;
  queue: Promise<void>;
  savepointCounter: number;
}

const sqliteAsyncStates = new WeakMap<Database.Database, SqliteMutexState>();

function buildTxProxy(
  sqlite: Database.Database,
  rawDb: BetterSQLite3Database<AppSchema>,
  state: SqliteMutexState,
  depth: number,
): AsyncDb {
  return new Proxy(rawDb as unknown as Record<string | symbol, unknown>, {
    get(target, prop, receiver) {
      if (prop === "transaction") {
        return async <T>(fn: (tx: AsyncDb) => Promise<T>): Promise<T> => {
          const spName = `momken_sp_${++state.savepointCounter}`;
          sqlite.exec(`SAVEPOINT ${spName}`);
          const nestedTx = buildTxProxy(sqlite, rawDb, state, depth + 1);
          try {
            const result = await fn(nestedTx);
            sqlite.exec(`RELEASE SAVEPOINT ${spName}`);
            return result;
          } catch (err) {
            try {
              sqlite.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
              sqlite.exec(`RELEASE SAVEPOINT ${spName}`);
            } catch {
              // Ignore secondary rollback errors when outer tx is rolling back.
            }
            throw err;
          }
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as unknown as AsyncDb;
}

export function wrapSqliteAsAsync(
  sqlite: Database.Database,
  rawDb: BetterSQLite3Database<AppSchema>,
): AsyncDb {
  const existing = sqliteAsyncStates.get(sqlite);
  if (existing) {
    return existing.db;
  }

  const state: SqliteMutexState = {
    db: null as unknown as AsyncDb,
    queue: Promise.resolve(),
    savepointCounter: 0,
  };

  const runExclusive = async <T>(work: () => Promise<T>): Promise<T> => {
    const previous = state.queue;
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    state.queue = previous.then(
      () => current,
      () => current,
    );
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  };

  const proxy = new Proxy(rawDb as unknown as Record<string | symbol, unknown>, {
    get(target, prop, receiver) {
      if (prop === "transaction") {
        return <T>(fn: (tx: AsyncDb) => Promise<T>): Promise<T> =>
          runExclusive(async () => {
            sqlite.exec("BEGIN IMMEDIATE");
            const tx = buildTxProxy(sqlite, rawDb, state, 1);
            try {
              const result = await fn(tx);
              sqlite.exec("COMMIT");
              return result;
            } catch (err) {
              try {
                sqlite.exec("ROLLBACK");
              } catch {
                // Ignore secondary rollback failure if SQLite already rolled back.
              }
              throw err;
            }
          });
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as unknown as AsyncDb;

  state.db = proxy;
  sqliteAsyncStates.set(sqlite, state);
  return proxy;
}

export function getAsyncDb(dbPath?: string): AsyncDatabaseContext {
  if (dbPath) {
    const { sqlite, db } = getDatabase(dbPath);
    return {
      db: wrapSqliteAsAsync(sqlite, db),
      tables: sqliteSchema,
      dialect: "sqlite",
    };
  }

  const dialect = getActiveDatabaseDialect();
  if (dialect === "postgres") {
    const pg = getPostgresDatabase();
    if (!pg) {
      throw new Error(
        "PostgreSQL is configured via env, but the pool is not initialized yet. Call await initDatabase() at startup.",
      );
    }
    return {
      db: pg.db as unknown as AsyncDb,
      tables: pgSchema as unknown as AppSchema,
      dialect: "postgres",
    };
  }

  const { sqlite, db } = getDatabase();
  return {
    db: wrapSqliteAsAsync(sqlite, db),
    tables: sqliteSchema,
    dialect: "sqlite",
  };
}

export async function seedStarterMarketplaceCatalogAsync(
  publisherId: string,
  conn?: AsyncDatabaseContext,
): Promise<void> {
  const { db, tables } = conn ?? getAsyncDb();
  const now = new Date().toISOString();

  await db
    .insert(tables.userSubscriptions)
    .values({ userId: publisherId, planId: "plan_enterprise", status: "active", updatedAt: now })
    .onConflictDoNothing();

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
    await db
      .insert(tables.appMarketplaceItems)
      .values({
        ...app,
        publisherId,
        sourceType: "official",
        authMode: scopes ? "managed_oauth" : "api_key",
        requestedScopes: scopes ?? [],
        manifestUrl:
          app.appType === "mcp"
            ? `${app.endpointUrl.replace(/\/+$/, "")}/.well-known/mcp.json`
            : "",
        isPublic: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  for (const [id, scopes] of [
    ["mkt_github_mcp", ["read:user", "repo"]],
    ["mkt_slack_mcp", ["channels:read", "chat:write"]],
    ["mkt_linear_mcp", ["read", "write"]],
  ] as const) {
    await db
      .update(tables.appMarketplaceItems)
      .set({
        sourceType: "official",
        authMode: "managed_oauth",
        authType: "oauth2",
        requestedScopes: [...scopes],
      })
      .where(eq(tables.appMarketplaceItems.id, id));
  }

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
    await db
      .insert(tables.marketplaceOauthProviders)
      .values({
        ...provider,
        clientId: "",
        clientSecretCiphertext: "",
        enabled: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }
}

export const DEFAULT_SUBSCRIPTION_PLANS = [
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
] as const;

export async function seedSubscriptionPlansAsync(conn?: AsyncDatabaseContext): Promise<void> {
  const { db, tables } = conn ?? getAsyncDb();
  const now = new Date().toISOString();
  for (const plan of DEFAULT_SUBSCRIPTION_PLANS) {
    await db
      .insert(tables.subscriptionPlans)
      .values({
        ...plan,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }
}

/**
 * Runs dialect-agnostic startup reconciliation across both SQLite and PostgreSQL:
 * closes orphaned running remote jobs and SSH terminal sessions, seeds default
 * subscription plans, backfills missing user subscriptions, and ensures starter
 * marketplace apps + OAuth provider definitions exist when users are present.
 */
export async function reconcileDatabaseStartupAsync(
  conn?: AsyncDatabaseContext,
): Promise<void> {
  const activeConn = conn ?? getAsyncDb();
  const { db, tables } = activeConn;
  const now = new Date().toISOString();

  await db
    .update(tables.remoteJobs)
    .set({
      status: "stopped",
      error: "server restarted before job completion",
      finishedAt: now,
    })
    .where(
      and(
        inArray(tables.remoteJobs.status, ["running", "stopping"]),
        isNull(tables.remoteJobs.finishedAt),
      ),
    );

  await db
    .update(tables.terminalSessions)
    .set({
      state: "closed",
      endedAt: now,
    })
    .where(
      and(
        eq(tables.terminalSessions.transportType, "ssh"),
        inArray(tables.terminalSessions.state, ["connecting", "active"]),
        isNull(tables.terminalSessions.endedAt),
      ),
    );

  await seedSubscriptionPlansAsync(activeConn);

  const allUsers = await db
    .select({ id: tables.users.id, role: tables.users.role })
    .from(tables.users);

  for (const user of allUsers) {
    const assignedPlan =
      user.role === "admin" || user.role === "super_admin" ? "plan_enterprise" : "plan_team";
    await db
      .insert(tables.userSubscriptions)
      .values({
        userId: user.id,
        planId: assignedPlan,
        status: "active",
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  const publisher =
    allUsers.find((user) => user.role === "admin" || user.role === "super_admin") ?? allUsers[0];
  if (publisher) {
    await seedStarterMarketplaceCatalogAsync(publisher.id, activeConn);
  }
}

