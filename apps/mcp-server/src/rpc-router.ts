import crypto from "node:crypto";
import {
  buildEnhancedMcpTools,
  ENHANCED_MCP_PROMPTS,
  ENHANCED_MCP_RESOURCES,
  readEnhancedResource,
  renderEnhancedPrompt,
} from "./enhanced-capabilities";
import type {
  EnhancedMcpToolDefinition,
  JsonRpcRequest,
  JsonRpcResponse,
  McpCallerContext,
  McpPlatformDataSource,
  McpScope,
} from "./types";

export interface McpRouterOptions {
  dataSource: McpPlatformDataSource;
  serverName?: string;
  serverTitle?: string;
  serverVersion?: string;
  extraTools?: EnhancedMcpToolDefinition[];
}

export interface HttpHandlerOutcome {
  status: number;
  headers: Record<string, string>;
  body: unknown | null;
}

export class MomkenMcpRpcRouter {
  private readonly dataSource: McpPlatformDataSource;
  private readonly serverName: string;
  private readonly serverTitle: string;
  private readonly serverVersion: string;
  private readonly tools: EnhancedMcpToolDefinition[];

  constructor(options: McpRouterOptions) {
    this.dataSource = options.dataSource;
    this.serverName = options.serverName || "momken-mcp-server";
    this.serverTitle = options.serverTitle || "Momken Unified MCP Server";
    this.serverVersion = options.serverVersion || "0.4.0";
    this.tools = [...buildEnhancedMcpTools(), ...(options.extraTools ?? [])];
  }

  public getToolsCatalog(): EnhancedMcpToolDefinition[] {
    return this.tools;
  }

  public async handleRpc(input: {
    caller: McpCallerContext;
    rpcBody: JsonRpcRequest;
    origin: string;
  }): Promise<HttpHandlerOutcome> {
    const id = input.rpcBody?.id ?? null;
    const method = String(input.rpcBody?.method ?? "").trim();
    const params =
      input.rpcBody?.params && typeof input.rpcBody.params === "object"
        ? input.rpcBody.params
        : {};

    if (!method) {
      return {
        status: 400,
        headers: {},
        body: {
          jsonrpc: "2.0",
          id,
          error: { code: -32600, message: "Invalid JSON-RPC request: method is required" },
        } satisfies JsonRpcResponse,
      };
    }

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return { status: 204, headers: {}, body: null };
    }

    if (method === "initialize") {
      return {
        status: 200,
        headers: { "MCP-Session-Id": crypto.randomUUID() },
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2025-11-25",
            capabilities: {
              tools: { listChanged: true },
              resources: { listChanged: true },
              prompts: { listChanged: true },
            },
            serverInfo: {
              name: this.serverName,
              title: this.serverTitle,
              version: this.serverVersion,
            },
            instructions:
              "Connected to Momken Unified MCP Server (/mcp). Use read scope for fleet, marketplace, gateway, billing, and secret metadata inspection; write scope for alert triage and gateway circuit resets.",
          },
        } satisfies JsonRpcResponse,
      };
    }

    if (method === "ping") {
      return {
        status: 200,
        headers: {},
        body: { jsonrpc: "2.0", id, result: {} } satisfies JsonRpcResponse,
      };
    }

    if (method === "tools/list") {
      return {
        status: 200,
        headers: {},
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            tools: this.tools.map((t) => ({
              name: t.name,
              title: t.title,
              description: t.description,
              inputSchema: t.inputSchema,
              annotations: {
                readOnlyHint: t.readOnly,
                destructiveHint: !t.readOnly,
                openWorldHint: !t.readOnly,
              },
              _meta: {
                required_scope: t.requiredScope,
              },
            })),
          },
        } satisfies JsonRpcResponse,
      };
    }

    if (method === "tools/call") {
      const toolName = String(params.name ?? "").trim();
      const toolArgs =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      const tool = this.tools.find((t) => t.name === toolName);
      if (!tool) {
        return {
          status: 200,
          headers: {},
          body: {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown MCP tool "${toolName}"` },
          } satisfies JsonRpcResponse,
        };
      }

      if (!hasScope(input.caller.scopes, tool.requiredScope)) {
        return {
          status: 200,
          headers: {},
          body: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: `MCP token requires the "${tool.requiredScope}" scope to call "${tool.name}"`,
                },
              ],
            },
          } satisfies JsonRpcResponse,
        };
      }

      try {
        const resultData = await tool.handler(
          {
            caller: input.caller,
            origin: input.origin,
            dataSource: this.dataSource,
          },
          toolArgs,
        );
        const text =
          typeof resultData === "string" ? resultData : JSON.stringify(resultData, null, 2);
        return {
          status: 200,
          headers: {},
          body: {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text }],
              structuredContent: Array.isArray(resultData)
                ? { items: resultData }
                : typeof resultData === "object" && resultData !== null
                  ? (resultData as Record<string, unknown>)
                  : { value: resultData },
            },
          } satisfies JsonRpcResponse,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Tool execution failed";
        return {
          status: 200,
          headers: {},
          body: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: message }],
            },
          } satisfies JsonRpcResponse,
        };
      }
    }

    if (method === "resources/list") {
      return {
        status: 200,
        headers: {},
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            resources: ENHANCED_MCP_RESOURCES,
          },
        } satisfies JsonRpcResponse,
      };
    }

    if (method === "resources/read") {
      const uri = String(params.uri ?? "").trim();
      const resourcePayload = await readEnhancedResource(uri, input.caller, this.dataSource);
      if (!resourcePayload) {
        return {
          status: 200,
          headers: {},
          body: {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown MCP resource "${uri}"` },
          } satisfies JsonRpcResponse,
        };
      }
      return {
        status: 200,
        headers: {},
        body: {
          jsonrpc: "2.0",
          id,
          result: resourcePayload,
        } satisfies JsonRpcResponse,
      };
    }

    if (method === "prompts/list") {
      return {
        status: 200,
        headers: {},
        body: {
          jsonrpc: "2.0",
          id,
          result: {
            prompts: ENHANCED_MCP_PROMPTS,
          },
        } satisfies JsonRpcResponse,
      };
    }

    if (method === "prompts/get") {
      const name = String(params.name ?? "").trim();
      const promptArgs =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      const rendered = renderEnhancedPrompt(name, promptArgs);
      if (!rendered) {
        return {
          status: 200,
          headers: {},
          body: {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown MCP prompt "${name}"` },
          } satisfies JsonRpcResponse,
        };
      }
      return {
        status: 200,
        headers: {},
        body: {
          jsonrpc: "2.0",
          id,
          result: rendered,
        } satisfies JsonRpcResponse,
      };
    }

    return {
      status: 200,
      headers: {},
      body: {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unsupported MCP method "${method}"` },
      } satisfies JsonRpcResponse,
    };
  }
}

export function hasScope(scopes: McpScope[], required: McpScope): boolean {
  return scopes.includes(required);
}
