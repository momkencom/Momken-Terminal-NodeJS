export type DatabaseDialect = "sqlite" | "postgres";

export interface SqliteDatabaseConfig {
  dialect: "sqlite";
  path: string;
}

export type PostgresSslMode = false | "require" | "no-verify";

export interface PostgresDatabaseConfig {
  dialect: "postgres";
  connectionString?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl: PostgresSslMode;
  poolMax: number;
  connectionTimeoutMs: number;
  idleTimeoutMs: number;
}

export type ResolvedDatabaseConfig = SqliteDatabaseConfig | PostgresDatabaseConfig;

export interface RedactedDatabaseConfig {
  dialect: DatabaseDialect;
  target: string;
  ssl?: PostgresSslMode;
  poolMax?: number;
}

function parseSslMode(raw: string | undefined, nodeEnv: string | undefined): PostgresSslMode {
  const val = (raw ?? "").trim().toLowerCase();
  if (!val) {
    return nodeEnv === "production" ? false : false;
  }
  if (val === "false" || val === "0" || val === "disable" || val === "off") return false;
  if (val === "no-verify" || val === "allow-unauthorized" || val === "insecure") return "no-verify";
  if (val === "true" || val === "1" || val === "require" || val === "on") return "require";
  return false;
}

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((raw ?? "").trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function stripSqlitePrefix(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("sqlite://")) return trimmed.slice("sqlite://".length);
  if (trimmed.startsWith("sqlite:")) return trimmed.slice("sqlite:".length);
  if (trimmed.startsWith("file:")) return trimmed.slice("file:".length);
  return trimmed;
}

export function isPostgresUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const lower = rawUrl.trim().toLowerCase();
  return lower.startsWith("postgres://") || lower.startsWith("postgresql://");
}

export function isSqliteUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const lower = rawUrl.trim().toLowerCase();
  return lower.startsWith("sqlite:") || lower.startsWith("file:");
}

function normalizeExplicitDialect(raw: string | undefined): DatabaseDialect | null {
  const val = (raw ?? "").trim().toLowerCase();
  if (!val) return null;
  if (val === "sqlite" || val === "sqlite3") return "sqlite";
  if (val === "postgres" || val === "postgresql" || val === "pg") return "postgres";
  throw new Error(
    `Invalid DB_DIALECT "${val}". Expected "sqlite" or "postgres".`,
  );
}

export function resolveDatabaseConfig(
  env: Record<string, string | undefined> = process.env,
): ResolvedDatabaseConfig {
  const explicit = normalizeExplicitDialect(env.DB_DIALECT);
  const databaseUrl = (env.DATABASE_URL ?? "").trim();
  const sqlitePath = (env.SQLITE_DB_PATH ?? "").trim();
  const pgHost = (env.PGHOST ?? env.SQL_HOST ?? "").trim();
  const pgUser = (env.PGUSER ?? env.SQL_USER ?? "").trim();
  const pgPassword = env.PGPASSWORD ?? env.SQL_PASSWORD;
  const pgDatabase = (env.PGDATABASE ?? env.SQL_DB_NAME ?? "").trim();
  const pgPortRaw = (env.PGPORT ?? env.SQL_PORT ?? "").trim();
  const pgPort = pgPortRaw ? parseBoundedInt(pgPortRaw, 5432, 1, 65535) : 5432;
  const ssl = parseSslMode(env.PG_SSL, env.NODE_ENV);
  const poolMax = parseBoundedInt(env.PG_POOL_MAX, 10, 1, 50);
  const connectionTimeoutMs = parseBoundedInt(env.PG_CONNECT_TIMEOUT_MS, 5000, 500, 30000);
  const idleTimeoutMs = parseBoundedInt(env.PG_IDLE_TIMEOUT_MS, 30000, 1000, 300000);

  const isProduction = (env.NODE_ENV ?? "").trim().toLowerCase() === "production";
  const hasDiscretePg = Boolean(pgHost && pgUser && pgDatabase);
  const urlIsPostgres = isPostgresUrl(databaseUrl);
  const urlIsSqlite = isSqliteUrl(databaseUrl);

  const dialect: DatabaseDialect =
    explicit ??
    (isProduction && (urlIsPostgres || hasDiscretePg)
      ? "postgres"
      : urlIsSqlite
        ? "sqlite"
        : "sqlite");

  if (dialect === "postgres") {
    if (urlIsPostgres) {
      return {
        dialect: "postgres",
        connectionString: databaseUrl,
        ssl,
        poolMax,
        connectionTimeoutMs,
        idleTimeoutMs,
      };
    }
    if (hasDiscretePg) {
      return {
        dialect: "postgres",
        host: pgHost,
        port: pgPort,
        user: pgUser,
        password: pgPassword,
        database: pgDatabase,
        ssl,
        poolMax,
        connectionTimeoutMs,
        idleTimeoutMs,
      };
    }
    throw new Error(
      "PostgreSQL dialect selected, but neither DATABASE_URL (postgres://...) nor PGHOST/PGUSER/PGDATABASE is configured.",
    );
  }

  const resolvedPath = sqlitePath || (urlIsSqlite ? stripSqlitePrefix(databaseUrl) : "") || "/tmp/momken-terminal.sqlite";
  return {
    dialect: "sqlite",
    path: resolvedPath,
  };
}

export function buildPgPoolOptions(config: PostgresDatabaseConfig) {
  const sslOption =
    config.ssl === false
      ? false
      : config.ssl === "no-verify"
        ? { rejectUnauthorized: false }
        : { rejectUnauthorized: true };

  if (config.connectionString) {
    return {
      connectionString: config.connectionString,
      ssl: sslOption,
      max: config.poolMax,
      connectionTimeoutMillis: config.connectionTimeoutMs,
      idleTimeoutMillis: config.idleTimeoutMs,
    };
  }

  return {
    host: config.host,
    port: config.port ?? 5432,
    user: config.user,
    password: config.password,
    database: config.database,
    ssl: sslOption,
    max: config.poolMax,
    connectionTimeoutMillis: config.connectionTimeoutMs,
    idleTimeoutMillis: config.idleTimeoutMs,
  };
}

export function redactDatabaseConfig(config: ResolvedDatabaseConfig): RedactedDatabaseConfig {
  if (config.dialect === "sqlite") {
    return {
      dialect: "sqlite",
      target: config.path === ":memory:" ? ":memory:" : config.path,
    };
  }
  if (config.connectionString) {
    try {
      const parsed = new URL(config.connectionString);
      const dbName = parsed.pathname.replace(/^\//, "") || "postgres";
      return {
        dialect: "postgres",
        target: `${parsed.hostname}:${parsed.port || "5432"}/${dbName}`,
        ssl: config.ssl,
        poolMax: config.poolMax,
      };
    } catch {
      return {
        dialect: "postgres",
        target: "postgres (redacted)",
        ssl: config.ssl,
        poolMax: config.poolMax,
      };
    }
  }
  return {
    dialect: "postgres",
    target: `${config.host ?? "unknown"}:${config.port ?? 5432}/${config.database ?? "postgres"}`,
    ssl: config.ssl,
    poolMax: config.poolMax,
  };
}
