import { defineConfig } from "drizzle-kit";

const dbUrl = (process.env.DATABASE_URL ?? "").trim();
const dbUrlLower = dbUrl.toLowerCase();
const explicit = (process.env.DB_DIALECT ?? "").trim().toLowerCase();
const isProduction = (process.env.NODE_ENV ?? "").trim().toLowerCase() === "production";
const isPostgres =
  explicit === "postgres" ||
  explicit === "postgresql" ||
  explicit === "pg" ||
  (explicit !== "sqlite" &&
    explicit !== "sqlite3" &&
    isProduction &&
    (dbUrlLower.startsWith("postgres://") ||
      dbUrlLower.startsWith("postgresql://") ||
      Boolean(process.env.PGHOST && process.env.PGUSER && process.env.PGDATABASE)));

function stripSqlitePrefix(raw: string): string {
  if (raw.startsWith("sqlite://")) return raw.slice("sqlite://".length);
  if (raw.startsWith("sqlite:")) return raw.slice("sqlite:".length);
  if (raw.startsWith("file:")) return raw.slice("file:".length);
  return raw;
}

const rawPgSsl = (process.env.PG_SSL ?? "").trim().toLowerCase();
const pgSsl =
  rawPgSsl === "no-verify" || rawPgSsl === "allow-unauthorized" || rawPgSsl === "insecure"
    ? { rejectUnauthorized: false }
    : rawPgSsl === "true" || rawPgSsl === "1" || rawPgSsl === "require" || rawPgSsl === "on"
      ? { rejectUnauthorized: true }
      : false;

const sqliteUrl =
  process.env.SQLITE_DB_PATH?.trim() ||
  (dbUrlLower.startsWith("sqlite:") || dbUrlLower.startsWith("file:")
    ? stripSqlitePrefix(dbUrl)
    : "") ||
  "/tmp/momken-terminal.sqlite";

export default defineConfig(
  isPostgres
    ? {
        schema: "./src/db/schema.pg.ts",
        out: "./migrations",
        dialect: "postgresql",
        dbCredentials:
          dbUrlLower.startsWith("postgres://") || dbUrlLower.startsWith("postgresql://")
            ? { url: dbUrl, ssl: pgSsl }
            : {
                host: process.env.PGHOST || "127.0.0.1",
                port: Number.parseInt(process.env.PGPORT || "5432", 10) || 5432,
                user: process.env.PGUSER || "postgres",
                password: process.env.PGPASSWORD || "",
                database: process.env.PGDATABASE || "momken_terminal",
                ssl: pgSsl,
              },
      }
    : {
        schema: "./src/db/schema.ts",
        out: "./drizzle",
        dialect: "sqlite",
        dbCredentials: {
          url: sqliteUrl,
        },
      },
);
