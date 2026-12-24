import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

async function loadDbModules() {
  // @ts-expect-error Compiled JS output has declarations disabled
  const config = (await import("../dist/db/config.js")) as typeof import("../src/db/config");
  // @ts-expect-error Compiled JS output has declarations disabled
  const dialect = (await import("../dist/db/dialect.js")) as typeof import("../src/db/dialect");
  // @ts-expect-error Compiled JS output has declarations disabled
  const pg = (await import("../dist/db/postgres.js")) as typeof import("../src/db/postgres");
  return { config, dialect, pg };
}

test("resolveDatabaseConfig selects SQLite by default and PostgreSQL when configured", async () => {
  const { config } = await loadDbModules();

  assert.deepEqual(config.resolveDatabaseConfig({}), {
    dialect: "sqlite",
    path: "/tmp/momken-terminal.sqlite",
  });

  assert.deepEqual(
    config.resolveDatabaseConfig({ SQLITE_DB_PATH: "/var/lib/app/dev.sqlite" }),
    { dialect: "sqlite", path: "/var/lib/app/dev.sqlite" },
  );

  assert.deepEqual(
    config.resolveDatabaseConfig({ DATABASE_URL: "sqlite:/app/data/dev.sqlite" }),
    { dialect: "sqlite", path: "/app/data/dev.sqlite" },
  );

  const pgUrl = config.resolveDatabaseConfig({
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://momken:supersecret@db.internal:5432/momken_prod",
    PG_SSL: "require",
    PG_POOL_MAX: "99",
  });
  assert.equal(pgUrl.dialect, "postgres");
  if (pgUrl.dialect === "postgres") {
    assert.equal(pgUrl.ssl, "require");
    assert.equal(pgUrl.poolMax, 50);
    const redacted = config.redactDatabaseConfig(pgUrl);
    assert.equal(redacted.target, "db.internal:5432/momken_prod");
    assert.equal(JSON.stringify(redacted).includes("supersecret"), false);
  }

  const devWithPgUrl = config.resolveDatabaseConfig({
    NODE_ENV: "development",
    DATABASE_URL: "postgresql://momken:secret@db:5432/momken_terminal",
  });
  assert.deepEqual(devWithPgUrl, {
    dialect: "sqlite",
    path: "/tmp/momken-terminal.sqlite",
  });

  const pgDiscrete = config.resolveDatabaseConfig({
    NODE_ENV: "production",
    PGHOST: "127.0.0.1",
    PGPORT: "5433",
    PGUSER: "momken",
    PGPASSWORD: "pw",
    PGDATABASE: "momken_terminal",
  });
  assert.equal(pgDiscrete.dialect, "postgres");
  if (pgDiscrete.dialect === "postgres") {
    assert.equal(pgDiscrete.port, 5433);
    assert.equal(pgDiscrete.database, "momken_terminal");
  }

  const explicitPgInDev = config.resolveDatabaseConfig({
    NODE_ENV: "development",
    DB_DIALECT: "postgres",
    DATABASE_URL: "postgres://momken:pw@127.0.0.1:5432/momken_dev",
  });
  assert.equal(explicitPgInDev.dialect, "postgres");

  assert.throws(
    () => config.resolveDatabaseConfig({ DB_DIALECT: "postgres" }),
    /PostgreSQL dialect selected/,
  );

  assert.throws(
    () => config.resolveDatabaseConfig({ DB_DIALECT: "mysql" }),
    /Invalid DB_DIALECT/,
  );

  // Explicit DB_DIALECT=sqlite must win in production even if DATABASE_URL points to Postgres
  const explicitSqliteInProd = config.resolveDatabaseConfig({
    NODE_ENV: "production",
    DB_DIALECT: "sqlite",
    DATABASE_URL: "postgresql://momken:pw@db.internal:5432/momken_prod",
    SQLITE_DB_PATH: "/data/momken-prod.sqlite",
  });
  assert.deepEqual(explicitSqliteInProd, {
    dialect: "sqlite",
    path: "/data/momken-prod.sqlite",
  });
});

test("convertPlaceholdersToPostgres and splitSqlStatements respect quotes and comments", async () => {
  const { dialect } = await loadDbModules();

  const sql = `SELECT * FROM users WHERE email = ? AND note = 'why?''not?' AND "col?" = ? -- ignore ?\n AND tag = $$a?b$$ /* ? */ AND active = ?`;
  assert.equal(
    dialect.convertPlaceholdersToPostgres(sql),
    `SELECT * FROM users WHERE email = $1 AND note = 'why?''not?' AND "col?" = $2 -- ignore ?\n AND tag = $$a?b$$ /* ? */ AND active = $3`,
  );

  const stmts = dialect.splitSqlStatements(`
    -- leading comment
    CREATE TABLE IF NOT EXISTS t (id TEXT PRIMARY KEY, label TEXT DEFAULT 'a;b');
    INSERT INTO t (id, label) VALUES ('1', $$x;y$$);
  `);
  assert.equal(stmts.length, 2);
  assert.ok(stmts[0]!.startsWith("CREATE TABLE IF NOT EXISTS t"));
  assert.ok(stmts[1]!.includes("$$x;y$$"));
});

test("runPostgresMigrations applies migrations under advisory lock and skips already applied", async () => {
  const { pg } = await loadDbModules();
  const executed: string[] = [];
  const appliedRows = new Set<string>();
  let released = false;

  const mockClient = {
    async query(text: string, values?: unknown[]) {
      const normalized = text.trim();
      executed.push(normalized);
      if (normalized.startsWith("SELECT filename FROM schema_migrations")) {
        return { rows: Array.from(appliedRows).map((filename) => ({ filename })) };
      }
      if (normalized.startsWith("INSERT INTO schema_migrations")) {
        appliedRows.add(String(values?.[0] ?? ""));
      }
      return { rows: [] };
    },
    release() {
      released = true;
    },
  };

  const mockPool = {
    async connect() {
      return mockClient;
    },
  };

  const firstRun = await pg.runPostgresMigrations(mockPool);
  assert.ok(firstRun.applied.includes("0001_initial_postgres.sql"));
  assert.equal(firstRun.skipped.length, 0);
  assert.equal(released, true);
  assert.ok(executed.some((q) => q.includes("pg_advisory_lock")));
  assert.ok(executed.some((q) => q.includes("pg_advisory_unlock")));
  assert.ok(executed.includes("BEGIN"));
  assert.ok(executed.includes("COMMIT"));

  const secondRun = await pg.runPostgresMigrations(mockPool);
  assert.equal(secondRun.applied.length, 0);
  assert.ok(secondRun.skipped.includes("0001_initial_postgres.sql"));
});

test("seedPostgresDefaultPlans and measurePostgresHealth work cleanly", async () => {
  const { pg } = await loadDbModules();
  const calls: string[] = [];
  await pg.seedPostgresDefaultPlans({
    async query(text: string) {
      calls.push(text);
      return { rows: [] };
    },
  });
  assert.equal(calls.length, 3);
  assert.ok(calls.every((q) => q.includes("ON CONFLICT (id) DO NOTHING")));

  const okHealth = await pg.measurePostgresHealth({
    async query() {
      return { rows: [{ ok: 1 }] };
    },
  });
  assert.equal(okHealth.engine, "postgres");
  assert.equal(okHealth.status, "connected");
  assert.equal(typeof okHealth.latency_ms, "number");

  const errHealth = await pg.measurePostgresHealth({
    async query() {
      throw new Error("connection refused");
    },
  });
  assert.equal(errHealth.engine, "postgres");
  assert.equal(errHealth.status, "error");
  assert.equal(errHealth.latency_ms, null);
});

test("schema.ts, schema.pg.ts, DDL_STATEMENTS, and 0001_initial_postgres.sql have 100% table and column parity", () => {
  const sqliteSchema = fs.readFileSync(path.resolve("src/db/schema.ts"), "utf8");
  const pgSchema = fs.readFileSync(path.resolve("src/db/schema.pg.ts"), "utf8");
  const indexSource = fs.readFileSync(path.resolve("src/db/index.ts"), "utf8");
  const pgSql = fs.readFileSync(path.resolve("migrations/0001_initial_postgres.sql"), "utf8");

  const extractTables = (src: string, fn: string) => {
    const map = new Map<string, Set<string>>();
    const re = new RegExp(`export const \\w+ = ${fn}\\(\\s*"([^"]+)"`, "g");
    const parts = src.split(re);
    for (let i = 1; i < parts.length; i += 2) {
      const table = parts[i]!;
      const body = parts[i + 1] ?? "";
      const cols = new Set<string>();
      const colRe = /\b(?:text|integer|real|serial|boolean|jsonb|doublePrecision)\("([^"]+)"/g;
      let cm: RegExpExecArray | null;
      while ((cm = colRe.exec(body))) {
        cols.add(cm[1]!);
      }
      map.set(table, cols);
    }
    return map;
  };

  const sqliteTables = extractTables(sqliteSchema, "sqliteTable");
  const pgTables = extractTables(pgSchema, "pgTable");
  const ddlTables = new Map<string, Set<string>>();
  for (const match of indexSource.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)\s*\(([\s\S]*?)\n\);/g)) {
    const tableName = match[1]!;
    const cols = new Set<string>();
    for (const rawLine of match[2]!.split("\n")) {
      const line = rawLine.trim();
      if (!line || /^(?:PRIMARY KEY|UNIQUE|FOREIGN KEY|CHECK)\b/i.test(line)) continue;
      cols.add(line.split(/\s+/)[0]!);
    }
    ddlTables.set(tableName, cols);
  }

  assert.equal(sqliteTables.size, 48);
  assert.equal(pgTables.size, sqliteTables.size);
  assert.equal(ddlTables.size, sqliteTables.size);

  for (const [tableName, cols] of sqliteTables) {
    assert.ok(pgTables.has(tableName), `Missing table ${tableName} in schema.pg.ts`);
    assert.ok(ddlTables.has(tableName), `Missing table ${tableName} in DDL_STATEMENTS`);
    assert.ok(
      pgSql.includes(`CREATE TABLE IF NOT EXISTS ${tableName} (`),
      `Missing table ${tableName} in 0001_initial_postgres.sql`,
    );
    const pgCols = pgTables.get(tableName)!;
    const ddlCols = ddlTables.get(tableName)!;
    for (const col of cols) {
      assert.ok(pgCols.has(col), `Missing column ${tableName}.${col} in schema.pg.ts`);
      assert.ok(ddlCols.has(col), `Missing column ${tableName}.${col} in DDL_STATEMENTS`);
      assert.ok(
        new RegExp(`\\b${col}\\b`).test(pgSql),
        `Missing column ${tableName}.${col} in 0001_initial_postgres.sql`,
      );
    }
  }
});

test("SQLite file database persists Drizzle ORM CRUD, enforces foreign keys/WAL/busy_timeout, and reports health", async () => {
  const os = await import("node:os");
  const { eq } = await import("drizzle-orm");
  // @ts-expect-error Compiled JS output has declarations disabled
  const dbMod = (await import("../dist/db/index.js")) as typeof import("../src/db/index");

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "momken-drizzle-sqlite-"));
  const dbFile = path.join(tempDir, "dev.sqlite");
  const prevEnv = {
    DB_DIALECT: process.env.DB_DIALECT,
    SQLITE_DB_PATH: process.env.SQLITE_DB_PATH,
    NODE_ENV: process.env.NODE_ENV,
  };

  try {
    process.env.NODE_ENV = "development";
    process.env.DB_DIALECT = "sqlite";
    process.env.SQLITE_DB_PATH = dbFile;

    await dbMod.closeDatabase();
    const init = await dbMod.initDatabase();
    assert.equal(init.dialect, "sqlite");

    const { sqlite } = dbMod.getDatabase();
    assert.equal(sqlite.pragma("foreign_keys", { simple: true }), 1);
    assert.equal(sqlite.pragma("journal_mode", { simple: true }), "wal");
    assert.ok(Number(sqlite.pragma("busy_timeout", { simple: true })) >= 5000);

    const { db, tables, dialect } = dbMod.getAsyncDb();
    assert.equal(dialect, "sqlite");

    const now = new Date().toISOString();
    await db.transaction(async (tx) => {
      await tx.insert(tables.users).values({
        id: "usr_drizzle_persist",
        email: "persist@example.com",
        name: "Persist User",
        role: "user",
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(tables.hosts).values({
        id: "host_drizzle_persist",
        userId: "usr_drizzle_persist",
        name: "Dev Server",
        hostname: "192.0.2.10",
        port: 22,
        username: "ubuntu",
        authType: "key",
        createdAt: now,
        updatedAt: now,
      });
    });

    const health = await dbMod.pingActiveDatabase();
    assert.equal(health.engine, "sqlite");
    assert.equal(health.orm, "drizzle");
    assert.equal(health.status, "connected");
    assert.equal(health.target, "dev.sqlite");
    assert.equal(typeof health.latency_ms, "number");

    // Simulate process restart: close and reopen the exact same SQLite file
    await dbMod.closeDatabase();
    await dbMod.initDatabase();

    const reopened = dbMod.getAsyncDb();
    const foundHosts = await reopened.db
      .select()
      .from(reopened.tables.hosts)
      .where(eq(reopened.tables.hosts.id, "host_drizzle_persist"));
    assert.equal(foundHosts.length, 1);
    assert.equal(foundHosts[0]!.name, "Dev Server");

    // Cascade delete through foreign keys
    await reopened.db
      .delete(reopened.tables.users)
      .where(eq(reopened.tables.users.id, "usr_drizzle_persist"));
    const remainingHosts = await reopened.db
      .select()
      .from(reopened.tables.hosts)
      .where(eq(reopened.tables.hosts.id, "host_drizzle_persist"));
    assert.equal(remainingHosts.length, 0);
  } finally {
    await dbMod.closeDatabase();
    if (prevEnv.DB_DIALECT === undefined) delete process.env.DB_DIALECT;
    else process.env.DB_DIALECT = prevEnv.DB_DIALECT;
    if (prevEnv.SQLITE_DB_PATH === undefined) delete process.env.SQLITE_DB_PATH;
    else process.env.SQLITE_DB_PATH = prevEnv.SQLITE_DB_PATH;
    if (prevEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv.NODE_ENV;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
