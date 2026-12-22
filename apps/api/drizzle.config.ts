import { defineConfig } from "drizzle-kit";

const dbUrl = (process.env.DATABASE_URL ?? "").trim().toLowerCase();
const explicit = (process.env.DB_DIALECT ?? "").trim().toLowerCase();
const isProduction = (process.env.NODE_ENV ?? "").trim().toLowerCase() === "production";
const isPostgres =
  explicit === "postgres" ||
  explicit === "postgresql" ||
  (explicit !== "sqlite" &&
    isProduction &&
    (dbUrl.startsWith("postgres://") ||
      dbUrl.startsWith("postgresql://") ||
      Boolean(process.env.PGHOST && process.env.PGUSER && process.env.PGDATABASE)));

export default defineConfig(
  isPostgres
    ? {
        schema: "./src/db/schema.pg.ts",
        out: "./migrations",
        dialect: "postgresql",
        dbCredentials: process.env.DATABASE_URL
          ? { url: process.env.DATABASE_URL }
          : {
              host: process.env.PGHOST || "127.0.0.1",
              port: Number.parseInt(process.env.PGPORT || "5432", 10) || 5432,
              user: process.env.PGUSER || "postgres",
              password: process.env.PGPASSWORD || "",
              database: process.env.PGDATABASE || "momken_terminal",
              ssl: process.env.PG_SSL === "true" || process.env.PG_SSL === "require",
            },
      }
    : {
        schema: "./src/db/schema.ts",
        out: "./drizzle",
        dialect: "sqlite",
        dbCredentials: {
          url: process.env.SQLITE_DB_PATH || "/tmp/momken-terminal.sqlite",
        },
      },
);
