import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import type * as NestHandlerMod from "../src/nest-handler";
import type * as DbMod from "../src/db";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "momken-hosts-batch-del-"));
const dbPath = path.join(tmpDir, "test.sqlite");
process.env.SQLITE_DB_PATH = dbPath;
process.env.DB_DIALECT = "sqlite";
process.env.CREDENTIAL_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.REGISTRATION_MODE = "open";

let server: http.Server;
let baseUrl = "";
let cookieA = "";
let userAId = "";
let userBId = "";

async function loadDbMod(): Promise<typeof DbMod> {
  // @ts-expect-error Compiled JS output has declarations disabled
  return (await import("../dist/db/index.js")) as typeof DbMod;
}

async function apiFetch(routePath: string, init: RequestInit & { cookie?: string } = {}) {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set("cookie", init.cookie);
  return fetch(`${baseUrl}${routePath}`, {
    ...init,
    headers,
    redirect: "manual",
  });
}

function extractCookie(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

async function insertHost(userId: string, name: string): Promise<string> {
  const { getAsyncDb } = await loadDbMod();
  const { db, tables } = getAsyncDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.insert(tables.hosts).values({
    id,
    userId,
    name,
    hostname: `${name.toLowerCase().replace(/[^a-z0-9-]/g, "-")}.internal`,
    port: 22,
    username: "root",
    authType: "agent",
    connectionType: "agent",
    tags: [],
    notes: "",
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

before(async () => {
  const { getNestExpressHandler } = (await import(
    // @ts-expect-error Compiled JS output has declarations disabled
    "../dist/nest-handler.js"
  )) as typeof NestHandlerMod;
  const expressApp = await getNestExpressHandler();
  server = http.createServer(expressApp);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const pw = `BatchDel!${crypto.randomBytes(8).toString("base64url")}`;
  const setupRes = await apiFetch("/api/v1/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({
      email: "owner-a@example.com",
      password: pw,
      confirm_password: pw,
      display_name: "Owner A",
    }),
  });
  assert.equal(setupRes.status, 201);
  cookieA = extractCookie(setupRes);
  const setupBody = (await setupRes.json()) as { id?: string; user?: { id: string } };
  userAId = setupBody.id ?? setupBody.user?.id ?? "";

  const regRes = await apiFetch("/api/v1/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({
      email: "owner-b@example.com",
      password: pw,
      confirm_password: pw,
      display_name: "Owner B",
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = (await regRes.json()) as { id?: string; user?: { id: string } };
  userBId = regBody.id ?? regBody.user?.id ?? "";
  assert.ok(userAId && userBId, "Expected owner IDs from auth setup/register");
});

after(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  const { closeDatabase } = await loadDbMod();
  await closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("POST /api/v1/hosts/delete/batch rejects empty or oversized host_ids", async () => {
  const emptyRes = await apiFetch("/api/v1/hosts/delete/batch", {
    method: "POST",
    cookie: cookieA,
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ host_ids: [] }),
  });
  assert.equal(emptyRes.status, 400);

  const tooMany = Array.from({ length: 51 }, (_, i) => `host-${i}`);
  const overRes = await apiFetch("/api/v1/hosts/delete/batch", {
    method: "POST",
    cookie: cookieA,
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ host_ids: tooMany }),
  });
  assert.equal(overRes.status, 400);
});

test("POST /api/v1/hosts/delete/batch fails closed without deleting on cross-user id", async () => {
  const hostA1 = await insertHost(userAId, "batch-a1");
  const hostB1 = await insertHost(userBId, "batch-b1");

  const crossRes = await apiFetch("/api/v1/hosts/delete/batch", {
    method: "POST",
    cookie: cookieA,
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ host_ids: [hostA1, hostB1] }),
  });
  assert.equal(crossRes.status, 404);

  const { eq } = await import("drizzle-orm");
  const { getAsyncDb } = await loadDbMod();
  const { db, tables } = getAsyncDb();
  const a1Rows = await db.select({ id: tables.hosts.id }).from(tables.hosts).where(eq(tables.hosts.id, hostA1));
  const b1Rows = await db.select({ id: tables.hosts.id }).from(tables.hosts).where(eq(tables.hosts.id, hostB1));
  assert.equal(a1Rows.length, 1, "Owner A host must remain untouched");
  assert.equal(b1Rows.length, 1, "Owner B host must remain untouched");
});

test("POST /api/v1/hosts/delete/batch removes multiple owned hosts atomically and records audit event", async () => {
  const hostA2 = await insertHost(userAId, "batch-a2");
  const hostA3 = await insertHost(userAId, "batch-a3");

  const delRes = await apiFetch("/api/v1/hosts/delete/batch", {
    method: "POST",
    cookie: cookieA,
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ host_ids: [hostA2, hostA3, hostA2] }),
  });
  assert.equal(delRes.status, 200);
  const delBody = (await delRes.json()) as { deleted: number; host_ids: string[] };
  assert.equal(delBody.deleted, 2);
  assert.deepEqual(delBody.host_ids.sort(), [hostA2, hostA3].sort());

  const { eq } = await import("drizzle-orm");
  const { getAsyncDb } = await loadDbMod();
  const { db, tables } = getAsyncDb();
  assert.equal(
    (await db.select({ id: tables.hosts.id }).from(tables.hosts).where(eq(tables.hosts.id, hostA2))).length,
    0,
  );
  assert.equal(
    (await db.select({ id: tables.hosts.id }).from(tables.hosts).where(eq(tables.hosts.id, hostA3))).length,
    0,
  );

  const auditRows = await db
    .select({ action: tables.auditEvents.action, metadata: tables.auditEvents.metadata })
    .from(tables.auditEvents)
    .where(eq(tables.auditEvents.action, "host.batch_deleted"))
    .limit(1);
  assert.equal(auditRows.length, 1, "Expected host.batch_deleted audit event");
  const meta = auditRows[0].metadata as { count?: number };
  assert.equal(meta.count, 2);
});
