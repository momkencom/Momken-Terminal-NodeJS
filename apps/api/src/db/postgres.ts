import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Pool, type PoolClient } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  buildPgPoolOptions,
  redactDatabaseConfig,
  type PostgresDatabaseConfig,
} from "./config";
import { splitSqlStatements } from "./dialect";
import * as pgSchema from "./schema.pg";

export type PgAppDatabase = NodePgDatabase<typeof pgSchema>;

export interface PgDbInstance {
  dialect: "postgres";
  pool: Pool;
  db: PgAppDatabase;
  config: PostgresDatabaseConfig;
}

export interface MigrationRunResult {
  applied: string[];
  skipped: string[];
}

const MIGRATION_LOCK_KEY = 4_819_204_115;

export function resolveMigrationsDir(): string {
  const candidates = [
    path.resolve(__dirname, "../../migrations"),
    path.resolve(process.cwd(), "migrations"),
    path.resolve(process.cwd(), "apps/api/migrations"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0]!;
}

export function listPostgresMigrationFiles(migrationsDir = resolveMigrationsDir()): string[] {
  if (!fs.existsSync(migrationsDir)) return [];
  return fs
    .readdirSync(migrationsDir)
    .filter((file) => /^\d+_.*\.sql$/i.test(file))
    .sort((a, b) => a.localeCompare(b));
}

export interface PgQueryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

/**
 * Runs ordered forward-only SQL migrations under a PostgreSQL advisory lock
 * so concurrent container replicas never race on startup.
 */
export async function runPostgresMigrations(
  pool: { connect(): Promise<PgQueryable & { release(): void }> },
  migrationsDir = resolveMigrationsDir(),
): Promise<MigrationRunResult> {
  const files = listPostgresMigrationFiles(migrationsDir);
  const applied: string[] = [];
  const skipped: string[] = [];

  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          filename TEXT PRIMARY KEY,
          applied_at TEXT NOT NULL
        )
      `);

      const existing = await client.query("SELECT filename FROM schema_migrations");
      const appliedSet = new Set(existing.rows.map((r) => String(r.filename ?? "")));

      for (const file of files) {
        if (appliedSet.has(file)) {
          skipped.push(file);
          continue;
        }
        const sqlScript = fs.readFileSync(path.join(migrationsDir, file), "utf8");
        const statements = splitSqlStatements(sqlScript);

        await client.query("BEGIN");
        try {
          for (const stmt of statements) {
            await client.query(stmt);
          }
          await client.query(
            "INSERT INTO schema_migrations (filename, applied_at) VALUES ($1, $2)",
            [file, new Date().toISOString()],
          );
          await client.query("COMMIT");
          applied.push(file);
        } catch (err) {
          await client.query("ROLLBACK");
          throw new Error(`Failed applying PostgreSQL migration ${file}`, { cause: err });
        }
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]);
    }
  } finally {
    client.release();
  }

  return { applied, skipped };
}

/**
 * Seeds default subscription plans idempotently on PostgreSQL.
 */
export async function seedPostgresDefaultPlans(queryable: PgQueryable): Promise<void> {
  const now = new Date().toISOString();
  const plans = [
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

  for (const plan of plans) {
    await queryable.query(
      `INSERT INTO subscription_plans (
        id, slug, name, description, monthly_price_cents,
        max_devices, max_gateways, max_upstreams, max_calls_per_min,
        is_active, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE,$10,$10)
      ON CONFLICT (id) DO NOTHING`,
      [
        plan.id,
        plan.slug,
        plan.name,
        plan.description,
        plan.monthlyPriceCents,
        plan.maxDevices,
        plan.maxGateways,
        plan.maxUpstreams,
        plan.maxCallsPerMin,
        now,
      ],
    );
  }
}

export async function measurePostgresHealth(queryable: PgQueryable): Promise<{
  engine: "postgres";
  status: "connected" | "error";
  latency_ms: number | null;
}> {
  const start = performance.now();
  try {
    const res = await queryable.query("SELECT 1 AS ok");
    const row = res.rows[0];
    const latencyMs = Math.round(Math.max(0, performance.now() - start) * 100) / 100;
    if (!row || Number(row.ok) !== 1) {
      return { engine: "postgres", status: "error", latency_ms: null };
    }
    return { engine: "postgres", status: "connected", latency_ms: latencyMs };
  } catch {
    return { engine: "postgres", status: "error", latency_ms: null };
  }
}

export function createPostgresPool(config: PostgresDatabaseConfig): Pool {
  const pool = new Pool(buildPgPoolOptions(config));
  const redacted = redactDatabaseConfig(config);
  pool.on("error", (err) => {
    console.error(`[db] PostgreSQL idle client error (${redacted.target}):`, err.message);
  });
  return pool;
}

export async function initializePostgresDatabase(
  config: PostgresDatabaseConfig,
): Promise<PgDbInstance> {
  const pool = createPostgresPool(config);
  try {
    await runPostgresMigrations(pool as { connect(): Promise<PoolClient> });
    await seedPostgresDefaultPlans(pool);
  } catch (err) {
    await pool.end().catch(() => {});
    const redacted = redactDatabaseConfig(config);
    throw new Error(
      `Failed to initialize PostgreSQL database (${redacted.target}). Check DATABASE_URL / PG_* settings and reachability.`,
      { cause: err },
    );
  }
  const db = drizzle(pool, { schema: pgSchema });
  return {
    dialect: "postgres",
    pool,
    db,
    config,
  };
}
