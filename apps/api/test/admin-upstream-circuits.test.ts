import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";

import type * as NestHandlerMod from "../src/nest-handler";
import type * as DbMod from "../src/db";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "momken-admin-circuits-"));
const dbPath = path.join(tmpDir, "test.sqlite");
process.env.SQLITE_DB_PATH = dbPath;
process.env.DB_DIALECT = "sqlite";
process.env.CREDENTIAL_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.REGISTRATION_MODE = "open";

let server: http.Server;
let baseUrl = "";
let adminCookie = "";
let userCookie = "";
let trippedUpstreamId = "";
let healthyUpstreamId = "";

async function loadDbMod(): Promise<typeof DbMod> {
  // @ts-expect-error Compiled JS output has declarations disabled
  return (await import("../dist/db/index.js")) as typeof DbMod;
}

function extractCookie(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

async function apiFetch(routePath: string, init: RequestInit & { cookie?: string } = {}) {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set("cookie", init.cookie);
  return fetch(`${baseUrl}${routePath}`, { ...init, headers, redirect: "manual" });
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

  const pw = `Circuit!${crypto.randomBytes(8).toString("base64url")}`;
  const setupRes = await apiFetch("/api/v1/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({
      email: "admin-circuit@example.com",
      password: pw,
      confirm_password: pw,
      display_name: "Circuit Admin",
    }),
  });
  assert.equal(setupRes.status, 201);
  adminCookie = extractCookie(setupRes);
  const setupBody = (await setupRes.json()) as { id?: string; user?: { id: string } };
  const adminId = setupBody.id ?? setupBody.user?.id ?? "";

  const regRes = await apiFetch("/api/v1/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({
      email: "regular-user@example.com",
      password: pw,
      confirm_password: pw,
      display_name: "Regular User",
    }),
  });
  assert.equal(regRes.status, 201);
  userCookie = extractCookie(regRes);

  const { getAsyncDb } = await loadDbMod();
  const { db, tables } = getAsyncDb();
  const now = new Date().toISOString();
  trippedUpstreamId = crypto.randomUUID();
  healthyUpstreamId = crypto.randomUUID();

  await db.insert(tables.mcpGatewayUpstreams).values([
    {
      id: trippedUpstreamId,
      userId: adminId,
      name: "Tripped External MCP",
      slug: "tripped-ext",
      description: "",
      transport: "streamable_http",
      endpointUrl: "https://example.invalid/mcp",
      authType: "bearer",
      authHeaderName: "Authorization",
      credentialsCiphertext: "super-secret-ciphertext-must-never-leak",
      enabled: true,
      healthStatus: "error",
      lastError: "Upstream timeout after 5 retries",
      rateLimitPerMin: 60,
      circuitBreakerThreshold: 5,
      consecutiveFailures: 5,
      circuitState: "open",
      circuitOpenedAt: now,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: healthyUpstreamId,
      userId: adminId,
      name: "Healthy Builtin MCP",
      slug: "healthy-builtin",
      description: "",
      transport: "builtin",
      endpointUrl: "",
      authType: "none",
      authHeaderName: "",
      credentialsCiphertext: "",
      enabled: true,
      healthStatus: "healthy",
      lastError: "",
      rateLimitPerMin: 120,
      circuitBreakerThreshold: 5,
      consecutiveFailures: 0,
      circuitState: "closed",
      createdAt: now,
      updatedAt: now,
    },
  ]);
});

after(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  const { closeDatabase } = await loadDbMod();
  await closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("non-admin users are forbidden from listing or resetting upstream circuits", async () => {
  const listRes = await apiFetch("/api/v1/admin/gateways/upstreams", { cookie: userCookie });
  assert.equal(listRes.status, 403);

  const resetRes = await apiFetch(
    `/api/v1/admin/gateways/upstreams/${trippedUpstreamId}/reset-circuit`,
    { method: "POST", cookie: userCookie, headers: { Origin: baseUrl } },
  );
  assert.equal(resetRes.status, 403);
});

test("admin upstream listing redacts secrets, sorts tripped first, and supports circuit_state filter", async () => {
  const allRes = await apiFetch("/api/v1/admin/gateways/upstreams", { cookie: adminCookie });
  assert.equal(allRes.status, 200);
  const allBodyText = await allRes.text();
  assert.equal(allBodyText.includes("super-secret-ciphertext-must-never-leak"), false);
  assert.equal(allBodyText.includes("credentialsCiphertext"), false);
  const allRows = JSON.parse(allBodyText) as Array<{ id: string; circuit_state: string }>;
  assert.equal(allRows[0]?.id, trippedUpstreamId);

  const openRes = await apiFetch("/api/v1/admin/gateways/upstreams?circuit_state=open", {
    cookie: adminCookie,
  });
  assert.equal(openRes.status, 200);
  const openRows = (await openRes.json()) as Array<{ id: string; circuit_state: string }>;
  assert.equal(openRows.length, 1);
  assert.equal(openRows[0]?.id, trippedUpstreamId);
});

test("admin reset-circuit returns 404 for missing id, clears tripped state, and records audit event", async () => {
  const missingRes = await apiFetch(
    `/api/v1/admin/gateways/upstreams/does-not-exist/reset-circuit`,
    { method: "POST", cookie: adminCookie, headers: { Origin: baseUrl } },
  );
  assert.equal(missingRes.status, 404);

  const resetRes = await apiFetch(
    `/api/v1/admin/gateways/upstreams/${trippedUpstreamId}/reset-circuit`,
    { method: "POST", cookie: adminCookie, headers: { Origin: baseUrl } },
  );
  assert.equal(resetRes.status, 201);
  const updated = (await resetRes.json()) as {
    circuit_state: string;
    consecutive_failures: number;
    last_error: string;
  };
  assert.equal(updated.circuit_state, "closed");
  assert.equal(updated.consecutive_failures, 0);
  assert.equal(updated.last_error, "");

  const { getAsyncDb } = await loadDbMod();
  const { db, tables } = getAsyncDb();
  const auditRows = await db
    .select({ action: tables.auditEvents.action, resourceId: tables.auditEvents.resourceId })
    .from(tables.auditEvents)
    .where(eq(tables.auditEvents.action, "admin.upstream_circuit_reset"));
  assert.equal(auditRows.length, 1);
  assert.equal(auditRows[0]?.resourceId, trippedUpstreamId);
});
