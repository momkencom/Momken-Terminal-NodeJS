# Full Multi-Server MCP Gateway (Self-Hosted Composio Alternative)

Transform the existing Coolify OAuth2 proxy into a unified, vendor-independent **Model Context Protocol (MCP) Gateway** that serves as a single control plane between AI agents and any number of upstream MCP servers—handling federated tool routing, per-server credential isolation, declarative access policies, payload firewalling, approval workflows, and unified audit tracing.

## User Review & Critical Decisions

> [!IMPORTANT]
> Because your previous response shared an architectural blueprint for a self-hosted **Momken / Composio-alternative MCP Gateway** rather than selecting options in the question prompt, the plan adopts the recommended defaults below. Please review and approve or request changes before implementation begins.

- **Coolify Backward Compatibility**: Keep existing Coolify support seamlessly intact—migrate any configured Coolify upstream automatically into a first-class `"coolify"` MCP server entry, keep `/api/*` active when a Coolify server is configured, and support registering any standard Streamable HTTP / JSON-RPC MCP server alongside it.
- **Unified Routing & Namespacing**: Expose one canonical OAuth2-protected gateway endpoint (`/mcp`) that aggregates tools and resources across all enabled upstream servers using collision-free prefixes (`<serverSlug>__<toolName>`), plus optional server-scoped virtual endpoints (`/mcp/[serverSlug]`).
- **Per-Server Credential Vault**: Store per-server outbound authentication (`Bearer Token`, `API Key Header`, `Custom Headers`, or `None`) encrypted with AES-256-GCM on the server, injecting credentials strictly at execution time so AI agents never receive upstream secrets.
- **Policy, Firewall & Approval Controls**: Add a deterministic policy engine (server/tool Allow, Deny, Read-Only, Require Approval), outbound/inbound payload firewall rules (secret-leak blocking and sensitive argument redaction), per-server circuit-breaker health tracking, and an interactive Human-in-the-Loop Approval Queue.

---

## 1. Overview & Core Concept

- **What It Does**: AI agents (ChatGPT, Claude Desktop, Cursor, or custom agent runtimes) connect to one OAuth2-authenticated gateway endpoint (`/mcp`). The gateway discovers tools from registered upstream MCP servers, authorizes each call against client OAuth2 scopes and gateway policies, inspects arguments and responses through the payload firewall, injects the target server's vaulted credentials, executes the tool call, and records every hop in a single searchable audit and trace ledger.
- **Target Audience**: Platform engineers, AI infrastructure teams, and self-hosted automation builders who want Composio-grade MCP routing, governance, and credential isolation without external SaaS lock-in.
- **Key Value**:
  - **1 Endpoint for All Agents**: Agents manage a single OAuth2 connection instead of juggling dozens of upstream URLs and tokens.
  - **Zero Secret Exposure**: Upstream API keys and tokens stay locked inside the encrypted SQLite vault—never placed into prompts or agent contexts.
  - **Infrastructure-Enforced Safety**: Access rules, read-only guards, prompt-injection/secret-leak firewall checks, and manual approvals execute deterministically at the gateway layer before any external mutation runs.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **First-Time Initialization & Migration**: On a fresh instance, the operator configures an 8-digit approval access key and optionally adds their first MCP server (or imports a Coolify/GitHub/Custom MCP starter preset). Existing deployments with a configured Coolify upstream seamlessly migrate their connection into the multi-server registry without losing clients, RS256 keys, or audit history.
2. **Registering Upstream MCP Servers (`/servers`)**: Operators click **Add MCP Server**, pick a starter preset (Coolify, GitHub, Slack, Linear, Supabase/Postgres, or Custom HTTP MCP) or enter a custom URL, choose an outbound auth method (`Bearer Token`, `API Key Header`, `Custom Headers`, or `Public`), save encrypted credentials, and trigger **Discover Tools** to inspect live upstream schemas and latency.
3. **Configuring Access Policies & Firewall (`/policies`)**: Operators create rule-based policies binding specific AI clients (or global defaults) to upstream servers or tool patterns with actions `Allow`, `Deny`, or `Require Approval`, and toggle payload firewall protections (block credential patterns, block private/SSRF targets in arguments, redact secrets from outputs/logs).
4. **Approving Sensitive Tool Calls (`/policies` Approval Queue)**: When an agent calls a tool governed by a `Require Approval` rule, the gateway blocks immediate execution, records a pending approval item with redacted arguments, and responds with a clear approval reference; the operator reviews and approves/rejects it in one click, allowing subsequent agent retries to proceed and logging the operator decision.
5. **Inspecting Live Traffic (`/audit` & `/mcp-tester`)**: Operators inspect unified cross-server traces (showing agent, server slug, tool name, policy/firewall verdict, latency, and redacted payloads) and test federated `tools/list`, `tools/call`, and `resources/read` directly through the `/mcp` Inspector.

### Visual Identity & Theme

- **Aesthetic Direction**: High-precision **Enterprise Control Plane** built on crisp neutral surfaces, hairline borders, high-density operational tables, and restrained single-accent focus—preserving full **English (`LTR`)** and **Arabic (`RTL`)** parity plus **Light / Dark mode** switching.
- **Color Palette & Mood (60-30-10 Discipline)**:
  - *60% Neutral Canvas*: Crisp slate-50 (`#F8FAFC`) in Light mode and deep slate (`#090D16`) in Dark mode.
  - *30% Structural Surfaces*: Pure white (`#FFFFFF`) / dark panel (`#111827`) cards with 1px hairline borders (`#E2E8F0` / `#273449`)—strictly single-elevation depth with no nested card boxes or thick left accent bars.
  - *10% Semantic & Primary Accent*: Indigo (`#4F46E5`) strictly for primary CTAs and active navigation states; semantic status colors (`#16A34A` Green for Allowed/Healthy, `#D97706` Amber for Pending Approval/Warning, `#DC2626` Crimson for Denied/Firewall Block/Error) always paired with explicit text labels and icons.
- **Typography & Hierarchy**: `Plus Jakarta Sans` for English headings/body, `Noto Sans Arabic` for Arabic UI, paired with `IBM Plex Mono` (`tabular-nums`) for endpoints, client IDs, server slugs, latency timings, and JSON-RPC payloads. Static metadata uses clean unboxed typography separated by `·` rather than pill capsules.
- **Layout & Navigation**: Persistent `256px` desktop sidebar (`Overview`, `MCP Servers`, `Agents & Clients`, `Policies & Approvals`, `Audit & Traces`, `MCP Inspector`, `Settings`), clean 3-zone top breadcrumb/action header (`Language`, `Theme`, `Register Agent`), and responsive mobile drawer + bottom bar. Every data table implements populated, empty (with primary CTA), loading, and filtered states cleanly at a `1440px` desktop baseline.

---

## 3. Key Product Decisions & Trade-Offs

- **Federated Tool Namespacing (`serverSlug__toolName`)**:
  - *Chosen Approach*: Namespace all aggregated tools on `/mcp` as `<serverSlug>__<toolName>` (while also offering `/mcp/[serverSlug]` for single-server mounting when a legacy agent expects unprefixed tool names).
  - *Why*: Eliminates collisions when two servers expose tools like `search` or `list_projects`, and makes routing deterministic without requiring LLMs to pass an extra `server` argument.
  - *Alternatives Considered*: Unprefixed merging (breaks when multiple servers share tool names) or router-only meta-tools (`call_tool`) (adds extra round-trips for agents).

- **Deterministic Policy & Firewall Layer Outside LLM Prompts**:
  - *Chosen Approach*: Evaluate rules in a fixed server-side pipeline (`OAuth2 Auth -> Client Lifecycle -> Rate Limit -> Policy Matrix -> Argument Firewall -> Upstream Call -> Response Redaction Firewall -> Audit Ledger`).
  - *Why*: Prompt-level rules can be bypassed by prompt injection inside untrusted external data; server-side enforcement guarantees that denied tools and leaked secret patterns never cross trust boundaries.
  - *Alternatives Considered*: Relying on OAuth2 scopes alone (insufficient granularity for multi-server tool-by-tool governance or payload inspection).

- **Synchronous Pending-Approval Pattern for Standard MCP Clients**:
  - *Chosen Approach*: When a `Require Approval` rule triggers, the gateway logs a pending approval ticket with an explicit approval ID and hash of the `(clientId, serverId, toolName, args)`, returning a structured JSON-RPC error/message telling the agent approval is required; once an operator clicks **Approve** in the console (for a single call or short time window), the matching retry executes seamlessly and consumes the one-time approval grant.
  - *Why*: Standard MCP clients (`ChatGPT`, `Claude Desktop`, `Cursor`) expect JSON-RPC calls to resolve within HTTP timeouts rather than holding connections open indefinitely.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        AI AGENTS & MCP CLIENTS                             │
│         ChatGPT · Claude Desktop · Cursor · Momken Agent Runtime           │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ OAuth2 RS256 Bearer (PKCE / Client Creds)
                                ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                  UNIFIED MCP GATEWAY ENDPOINT (/mcp)                       │
│                & Scoped Server Routes (/mcp/[serverSlug])                  │
│  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────────────┐  │
│  │ 1. OAuth2 & JWKS │─▶│ 2. Policy Engine │─▶│ 3. Firewall & Redaction  │  │
│  │  Verify + Scopes │  │ Allow/Deny/Apprv │  │ Secret Leak & SSRF Guard │  │
│  └──────────────────┘  └──────────────────┘  └─────────────┬────────────┘  │
└────────────────────────────────────────────────────────────┼───────────────┘
                                                             │
       ┌────────────────────────┬────────────────────────────┼────────────────┐
       ▼                        ▼                            ▼                ▼
┌─────────────┐          ┌─────────────┐              ┌─────────────┐  ┌──────────────┐
│  Federated  │          │ Credential  │              │  Approval   │  │ Unified Audit│
│   Router    │─────────▶│    Vault    │              │    Queue    │  │ & Trace Log  │
│ & Circuit   │          │ AES-256-GCM │              │  (Pending   │  │ (All Servers │
│   Breaker   │          │  Injection  │              │  Grants)    │  │  & Verdicts) │
└──────┬──────┘          └─────────────┘              └─────────────┘  └──────────────┘
       │ Outbound JSON-RPC / Streamable HTTP (Vaulted Auth Headers)
       ├────────────────────────┬────────────────────────────┐
       ▼                        ▼                            ▼
┌─────────────┐          ┌─────────────┐              ┌─────────────┐
│ Coolify MCP │          │  GitHub MCP │              │ Custom HTTP │
│  & REST API │          │   Server    │              │ MCP Servers │
└─────────────┘          └─────────────┘              └─────────────┘
```

### Data Model & State

All gateway state persists in the encrypted SQLite database (`oauth.sqlite` + `oauth.sqlite.key`):

- **Upstream MCP Server (`McpServerEntry`)**: `id`, `slug` (unique URL-safe identifier, e.g. `coolify`, `github`), `name`, `description`, `transport` (`streamable_http`), `mcpUrl`, `authType` (`bearer` | `api_key_header` | `custom_headers` | `none`), `authConfig` (encrypted secret/header map, strictly masked in public APIs), `enabled`, `rateLimitPerMinute`, `circuitBreakerThreshold`, `healthStatus`, `lastCheckedAt`, `cachedTools[]`, `cachedResources[]`.
- **Policy Rule (`GatewayPolicyRule`)**: `id`, `name`, `enabled`, `priority`, `clientId` (`*` for all agents or specific `clientId`), `serverSlug` (`*` or specific server), `toolPattern` (`*`, prefix `delete_*`, or exact name), `effect` (`allow` | `deny` | `require_approval`), `readOnlyOnly`, `description`, `createdAt`.
- **Firewall Configuration (`GatewayFirewallConfig`)**: `enabled`, `blockCredentialPatterns` (blocks outbound args or flags/redacts inbound outputs containing bearer tokens, PEM private keys, AWS/GitHub tokens), `blockPrivateNetworkArgs` (blocks loopback/private/metadata IP arguments in tool params), `redactSecretsInResponses`, `redactSecretsInAudit`, `blockedKeywords[]`.
- **Approval Request (`ToolApprovalRequest`)**: `id`, `clientId`, `clientName`, `serverSlug`, `toolName`, `argsHash`, `redactedArgsSummary`, `status` (`pending` | `approved` | `rejected` | `consumed` | `expired`), `requestedAt`, `decidedAt`, `expiresAt`, `policyRuleName`.
- **Unified Audit & Trace Record (`AuditLog` extended)**: Adds optional structured fields `traceId`, `serverSlug`, `toolName`, `verdict` (`allowed` | `blocked_policy` | `blocked_firewall` | `pending_approval` | `rate_limited` | `upstream_error`), and `latencyMs` while staying fully compatible with existing audit records.

### Interactive Component & State Mapping

- **Servers Registry (`/servers`)**: Create/edit/enable/disable/delete upstream servers, validate SSRF-safe URLs, save encrypted credentials without returning plaintext secrets to the browser, test upstream health (`tools/list`), and expand discovered tool schemas per server.
- **Policies & Firewall (`/policies`)**: Create/reorder/toggle policy rules, edit firewall toggles and keyword/pattern blocks, and act on live pending approval items (`Approve` / `Reject`) with immediate persistence.
- **Clients Directory (`/clients`)**: Manage OAuth2 agents, allowed scopes, per-agent server/tool allowlists, and copy unified `/mcp` or server-scoped `/mcp/[serverSlug]` connection snippets.
- **Audit & Traces (`/audit`)**: Filter traces by agent, upstream server, verdict, or text query, inspect masked request/response metadata, revoke active OAuth2 tokens, and export CSV/JSON reports.
- **MCP Inspector (`/mcp-tester`)**: Automatically discovers federated `<serverSlug>__<toolName>` tools across all connected servers via `/mcp`, executes live calls against active policies/approvals/firewall rules, and displays structured trace verdicts alongside raw JSON-RPC envelopes.

### Security & Verification Safeguards

- **Credential Vault Isolation**: All upstream server tokens, API keys, and custom headers remain encrypted in server-side SQLite (`AES-256-GCM`), are injected solely inside server-side outbound fetch calls, and are never returned in plaintext to client UIs or agent contexts.
- **Deterministic Gateway Policy & Firewall Checks**: Every `/mcp` and `/mcp/[serverSlug]` request enforces RS256 OAuth2 token + audience verification, client lifecycle/rate-limit checks, policy-rule matching, private-network URL validation (`isSafeUpstreamUrl`), and secret-pattern inspection before forwarding to any upstream server.
- **Automated & Live Verification**: Pure domain modules (`gateway-router`, `policy-engine`, `firewall`, `mcp-federation`) will be decoupled and covered with `node:test` unit suites, built cleanly via TypeScript/Next.js compilation and ESLint, and verified in a real headless browser across English LTR, Arabic RTL, Light, and Dark modes.
