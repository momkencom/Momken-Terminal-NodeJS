import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOpenApiRequest,
  buildUpstreamAuthHeaders,
  normalizeMarketplaceAppType,
  normalizeMarketplaceAuthType,
  parseOpenApiSpecToTools,
} from "./marketplace-scanner";

test("parseOpenApiSpecToTools converts OpenAPI 3.0 operations into MCP tools", () => {
  const spec = {
    openapi: "3.0.3",
    info: { title: "Acme Tickets", description: "Manage support tickets" },
    servers: [{ url: "https://api.acme.example/v1" }],
    paths: {
      "/tickets": {
        get: {
          operationId: "listTickets",
          summary: "List open tickets",
          parameters: [
            { name: "status", in: "query", required: false, schema: { type: "string" } },
          ],
        },
        post: {
          operationId: "createTicket",
          summary: "Create a new ticket",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { title: { type: "string" }, priority: { type: "string" } },
                  required: ["title"],
                },
              },
            },
          },
        },
      },
      "/tickets/{id}": {
        delete: {
          summary: "Delete ticket",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        },
      },
    },
  };

  const result = parseOpenApiSpecToTools(spec);
  assert.equal(result.title, "Acme Tickets");
  assert.equal(result.baseUrl, "https://api.acme.example/v1");
  assert.equal(result.tools.length, 3);

  const listTool = result.tools.find((t) => t.name === "listtickets");
  assert.ok(listTool);
  assert.equal(listTool.readOnly, true);
  assert.equal(listTool.requiredScope, "read");

  const createTool = result.tools.find((t) => t.name === "createticket");
  assert.ok(createTool);
  assert.equal(createTool.readOnly, false);
  assert.equal(createTool.requiredScope, "write");
  assert.deepEqual(createTool.inputSchema?.required, ["title"]);

  const delTool = result.tools.find((t) => t.name === "delete_tickets_id");
  assert.ok(delTool);
  assert.equal(delTool.requiredScope, "write");
});

test("buildUpstreamAuthHeaders supports api_key, bearer, basic, custom_headers, and oauth2", () => {
  assert.deepEqual(
    buildUpstreamAuthHeaders("bearer", "", { token: "tok_123" }),
    { Authorization: "Bearer tok_123" },
  );
  assert.deepEqual(
    buildUpstreamAuthHeaders("oauth2", "", { oauthAccessToken: "oa_456" }),
    { Authorization: "Bearer oa_456" },
  );
  assert.deepEqual(
    buildUpstreamAuthHeaders("api_key", "X-Custom-Key", { token: "ak_789" }),
    { "X-Custom-Key": "ak_789" },
  );
  const basic = buildUpstreamAuthHeaders("basic", "", { username: "alice", password: "secret" });
  assert.equal(basic.Authorization, `Basic ${Buffer.from("alice:secret").toString("base64")}`);
  assert.deepEqual(
    buildUpstreamAuthHeaders("custom_headers", "", {
      headers: { "X-Tenant": "acme", "Bad\r\nHeader": "nope" },
    }),
    { "X-Tenant": "acme" },
  );
});

test("buildOpenApiRequest maps path, query, header, and JSON body params safely", () => {
  const getReq = buildOpenApiRequest(
    "https://api.acme.example/v1/",
    { method: "GET", path: "/orgs/{org}/repos", paramLocations: { org: "path", page: "query" } },
    { org: "momken cloud", page: 2 },
  );
  assert.equal(getReq.method, "GET");
  assert.equal(getReq.url, "https://api.acme.example/v1/orgs/momken%20cloud/repos?page=2");
  assert.equal(getReq.body, undefined);

  const postReq = buildOpenApiRequest(
    "https://api.acme.example/v1",
    {
      method: "POST",
      path: "/tickets",
      paramLocations: { "X-Trace": "header" },
      hasJsonBody: true,
    },
    { "X-Trace": "t-1", title: "Disk full" },
  );
  assert.equal(postReq.headers["X-Trace"], "t-1");
  assert.equal(postReq.headers["Content-Type"], "application/json");
  assert.equal(postReq.body, JSON.stringify({ title: "Disk full" }));
});

test("auth and app type normalizers reject unsupported auth types and SSRF URLs", () => {
  assert.equal(normalizeMarketplaceAuthType("oauth"), "oauth2");
  assert.equal(normalizeMarketplaceAuthType("basic"), "basic");
  assert.equal(normalizeMarketplaceAppType("rest"), "openapi");
  assert.throws(() => normalizeMarketplaceAuthType("magic_auth"));
  assert.throws(() =>
    parseOpenApiSpecToTools({
      openapi: "3.0.0",
      servers: [{ url: "http://127.0.0.1:8080" }],
      paths: {},
    }),
  );
});
