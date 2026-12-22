import http from "node:http";
import { MomkenMcpRpcRouter } from "./rpc-router";
import { SqliteMcpPlatformDataSource } from "./sqlite-provider";
import type { JsonRpcRequest, McpPlatformDataSource } from "./types";

export interface McpHttpServerOptions {
  dataSource: McpPlatformDataSource;
  publicOrigin?: string;
}

function normalizePathname(rawUrl: string | undefined): string {
  const pathPart = (rawUrl || "/").split("?")[0] || "/";
  return pathPart.length > 1 ? pathPart.replace(/\/+$/, "") : pathPart;
}

function extractBearerToken(headerValue: string | string[] | undefined): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!raw) return "";
  const match = raw.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function requestOrigin(req: http.IncomingMessage, override?: string): string {
  if (override && override.trim()) return override.trim().replace(/\/+$/, "");
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "127.0.0.1:3002")
    .split(",")[0]
    .trim();
  return `${proto}://${host}`;
}

async function readJsonBody(req: http.IncomingMessage): Promise<JsonRpcRequest> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 2 * 1024 * 1024) {
      throw new Error("Request payload exceeds 2 MiB limit");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as JsonRpcRequest;
}

export function createMcpHttpServer(options: McpHttpServerOptions): http.Server {
  const appName = process.env.APP_NAME?.trim();
  const appSlug = process.env.APP_SLUG?.trim();
  const router = new MomkenMcpRpcRouter({
    dataSource: options.dataSource,
    serverName: appSlug ? `${appSlug.toLowerCase()}-mcp-server` : undefined,
    serverTitle: appName ? `${appName} MCP Server` : undefined,
  });

  return http.createServer(async (req, res) => {
    const pathname = normalizePathname(req.url);
    const method = (req.method || "GET").toUpperCase();
    const origin = requestOrigin(req, options.publicOrigin);

    if (pathname === "/healthz" && method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          service: `${(process.env.APP_SLUG?.trim() || "momken").toLowerCase()}-mcp-server`,
          mcp_endpoint: "/mcp",
          tools_count: router.getToolsCatalog().length,
        }),
      );
      return;
    }

    // Serve canonical /mcp (and /.well-known/oauth-protected-resource/mcp); never /api/mcp
    if (pathname === "/.well-known/oauth-protected-resource/mcp" && method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          resource: `${origin}/mcp`,
          authorization_servers: [origin],
          scopes_supported: ["read", "write", "exec"],
          bearer_methods_supported: ["header"],
        }),
      );
      return;
    }

    if (pathname !== "/mcp") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: `Route "${pathname}" not found. Canonical MCP Streamable HTTP endpoint is /mcp`,
        }),
      );
      return;
    }

    if (method === "OPTIONS") {
      res.writeHead(204, { Allow: "GET, POST, DELETE, OPTIONS" });
      res.end();
      return;
    }

    if (method === "DELETE") {
      res.writeHead(204);
      res.end();
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    const caller = (await options.dataSource.authenticateBearerToken?.(token)) ?? null;
    if (!caller) {
      res.writeHead(401, {
        "Content-Type": "application/json",
        "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="read"`,
      });
      res.end(JSON.stringify({ error: "Valid MCP Bearer token or Gateway API key required" }));
      return;
    }

    if (method === "GET") {
      res.writeHead(405, {
        "Content-Type": "application/json",
        Allow: "GET, POST, DELETE, OPTIONS",
      });
      res.end(JSON.stringify({ error: "Use POST /mcp for JSON-RPC Streamable HTTP requests" }));
      return;
    }

    if (method !== "POST") {
      res.writeHead(405, {
        "Content-Type": "application/json",
        Allow: "GET, POST, DELETE, OPTIONS",
      });
      res.end(JSON.stringify({ error: "Method not allowed; use POST /mcp" }));
      return;
    }

    let rpcBody: JsonRpcRequest;
    try {
      rpcBody = await readJsonBody(req);
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32700,
            message: err instanceof Error ? err.message : "Malformed JSON payload",
          },
        }),
      );
      return;
    }

    const outcome = await router.handleRpc({ caller, rpcBody, origin });
    if (outcome.status === 204 || outcome.body === null) {
      res.writeHead(204, outcome.headers);
      res.end();
      return;
    }

    res.writeHead(outcome.status, {
      "Content-Type": "application/json",
      ...outcome.headers,
    });
    res.end(JSON.stringify(outcome.body));
  });
}

function startStandalone() {
  const dbPath = process.env.SQLITE_DB_PATH?.trim() || "/tmp/momken-terminal.sqlite";
  const port = Number.parseInt(process.env.MCP_SERVER_PORT || "3002", 10) || 3002;
  const host = process.env.MCP_SERVER_HOST?.trim() || "127.0.0.1";
  const dataSource = new SqliteMcpPlatformDataSource(dbPath);
  const server = createMcpHttpServer({
    dataSource,
    publicOrigin: process.env.MCP_PUBLIC_ORIGIN?.trim() || process.env.APP_URL?.trim(),
  });
  const appName = process.env.APP_NAME?.trim() || "Momken Terminal";
  server.listen(port, host, () => {
    console.log(`${appName} MCP Server listening on http://${host}:${port}/mcp`);
  });
}

if (require.main === module) {
  startStandalone();
}
