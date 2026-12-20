import dns from "node:dns/promises";
import net from "node:net";
import { isPrivateOrReservedIp } from "./webhooks.service";

export type GatewayDefaultPolicy = "allow" | "deny" | "require_approval";
export type GatewayPolicyEffect = "allow" | "deny" | "require_approval";
export type UpstreamTransport = "streamable_http" | "local_stdio" | "builtin" | "openapi";
export type UpstreamAuthType =
  | "none"
  | "bearer"
  | "api_key"
  | "basic"
  | "custom_headers"
  | "oauth2";
export type GatewayScope = "read" | "write" | "exec";

export interface GatewayFirewallConfig {
  enabled: boolean;
  blockCredentialPatterns: boolean;
  blockPrivateNetworkArgs: boolean;
  redactSecretsInResponses: boolean;
  redactSecretsInAudit: boolean;
  blockedKeywords: string[];
}

export const DEFAULT_FIREWALL_CONFIG: GatewayFirewallConfig = {
  enabled: true,
  blockCredentialPatterns: true,
  blockPrivateNetworkArgs: true,
  redactSecretsInResponses: true,
  redactSecretsInAudit: true,
  blockedKeywords: [],
};

export interface FirewallInspectionResult {
  blocked: boolean;
  flags: string[];
  reason: string;
}

export interface FirewallRedactionResult<T = unknown> {
  sanitized: T;
  redactedCount: number;
  flags: string[];
}

export interface GatewayPolicyRuleInput {
  id: string;
  name: string;
  clientTarget?: string | null;
  upstreamId: string | null;
  toolPattern: string;
  effect: GatewayPolicyEffect;
  priority: number;
  enabled: boolean;
  readOnlyOnly?: boolean;
  maxArgsBytes?: number | null;
}

export interface PolicyEvaluationInput {
  upstreamId: string;
  upstreamName: string;
  upstreamEnabled: boolean;
  bindingEnabled: boolean;
  toolName: string;
  toolReadOnly: boolean;
  requiredScope: GatewayScope;
  callerScopes: string[];
  callerClientTargets?: string[];
  argsBytes: number;
  rules: GatewayPolicyRuleInput[];
  defaultPolicy: GatewayDefaultPolicy;
}

export interface PolicyEvaluationResult {
  decision: "allow" | "deny" | "require_approval";
  reason: string;
  matchedRuleId: string | null;
  matchedRuleName: string | null;
}

const SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

const CREDENTIAL_PATTERNS: Array<{ flag: string; regex: RegExp; replacement: string }> = [
  {
    flag: "credential:bearer",
    regex: /Bearer\s+[A-Za-z0-9\-._~+/]{12,}=*/gi,
    replacement: "Bearer [REDACTED]",
  },
  {
    flag: "credential:private_key",
    regex: /-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE\s+KEY-----[\s\S]*?-----END\s+(?:[A-Z0-9]+\s+)?PRIVATE\s+KEY-----/gi,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  {
    flag: "credential:private_key_header",
    regex: /-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE\s+KEY-----/gi,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  {
    flag: "credential:aws_key",
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED_AWS_KEY]",
  },
  {
    flag: "credential:github_token",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: "[REDACTED_GITHUB_TOKEN]",
  },
  {
    flag: "credential:slack_token",
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: "[REDACTED_SLACK_TOKEN]",
  },
  {
    flag: "credential:api_key",
    regex: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    flag: "credential:momken_token",
    regex: /\b(?:mgw|mcp|mcprt)_[A-Za-z0-9_-]{12,}\b/g,
    replacement: "[REDACTED_MOMKEN_TOKEN]",
  },
];

const URL_IN_STRING_REGEX = /https?:\/\/[^\s"'<>`]+/gi;
const SECRET_KEY_REGEX =
  /secret|token|password|passwd|api_?key|authorization|cookie|private_?key|credential/i;

export function normalizeGatewaySlug(raw: string, fallback = "gateway"): string {
  const cleaned = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  if (cleaned && SLUG_REGEX.test(cleaned)) {
    return cleaned;
  }
  return fallback;
}

export function normalizeFirewallConfig(raw: unknown): GatewayFirewallConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_FIREWALL_CONFIG, blockedKeywords: [] };
  }
  const obj = raw as Record<string, unknown>;
  const rawKeywords = Array.isArray(obj.blockedKeywords ?? obj.blocked_keywords)
    ? ((obj.blockedKeywords ?? obj.blocked_keywords) as unknown[])
    : [];
  const blockedKeywords = Array.from(
    new Set(
      rawKeywords
        .map((k) => String(k ?? "").trim().slice(0, 80))
        .filter((k) => k.length > 0),
    ),
  ).slice(0, 50);

  return {
    enabled: obj.enabled !== undefined ? Boolean(obj.enabled) : true,
    blockCredentialPatterns:
      obj.blockCredentialPatterns !== undefined
        ? Boolean(obj.blockCredentialPatterns)
        : obj.block_credential_patterns !== undefined
          ? Boolean(obj.block_credential_patterns)
          : true,
    blockPrivateNetworkArgs:
      obj.blockPrivateNetworkArgs !== undefined
        ? Boolean(obj.blockPrivateNetworkArgs)
        : obj.block_private_network_args !== undefined
          ? Boolean(obj.block_private_network_args)
          : true,
    redactSecretsInResponses:
      obj.redactSecretsInResponses !== undefined
        ? Boolean(obj.redactSecretsInResponses)
        : obj.redact_secrets_in_responses !== undefined
          ? Boolean(obj.redact_secrets_in_responses)
          : true,
    redactSecretsInAudit:
      obj.redactSecretsInAudit !== undefined
        ? Boolean(obj.redactSecretsInAudit)
        : obj.redact_secrets_in_audit !== undefined
          ? Boolean(obj.redact_secrets_in_audit)
          : true,
    blockedKeywords,
  };
}

export function buildNamespacedToolName(upstreamSlug: string, toolName: string): string {
  return `${upstreamSlug}__${toolName}`;
}

export function parseNamespacedToolName(
  namespaced: string,
): { upstreamSlug: string; toolName: string } | null {
  const idx = namespaced.indexOf("__");
  if (idx <= 0 || idx === namespaced.length - 2) {
    return null;
  }
  const upstreamSlug = namespaced.slice(0, idx).trim();
  const toolName = namespaced.slice(idx + 2).trim();
  if (!upstreamSlug || !toolName) {
    return null;
  }
  return { upstreamSlug, toolName };
}

export function buildNamespacedResourceUri(upstreamSlug: string, rawUri: string): string {
  return `gw://${upstreamSlug}/${encodeURIComponent(rawUri)}`;
}

export function parseNamespacedResourceUri(
  uri: string,
): { upstreamSlug: string; rawUri: string } | null {
  const trimmed = String(uri ?? "").trim();
  if (!trimmed.startsWith("gw://")) return null;
  const rest = trimmed.slice(5);
  const slashIdx = rest.indexOf("/");
  if (slashIdx <= 0 || slashIdx >= rest.length - 1) return null;
  const upstreamSlug = rest.slice(0, slashIdx).trim();
  const encodedRaw = rest.slice(slashIdx + 1);
  if (!upstreamSlug || !encodedRaw) return null;
  try {
    return { upstreamSlug, rawUri: decodeURIComponent(encodedRaw) };
  } catch {
    return { upstreamSlug, rawUri: encodedRaw };
  }
}

export function matchesToolGlob(pattern: string, toolName: string): boolean {
  const normalizedPattern = String(pattern ?? "").trim();
  if (!normalizedPattern) return false;
  if (normalizedPattern === "*") return true;
  const escaped = normalizedPattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  const regex = new RegExp(`^${escaped}$`, "i");
  return regex.test(toolName);
}

export function scopeSatisfies(callerScopes: string[], required: GatewayScope): boolean {
  const set = new Set(callerScopes);
  if (required === "read") {
    return set.has("read") || set.has("write") || set.has("exec");
  }
  if (required === "write") {
    return set.has("write") || set.has("exec");
  }
  return set.has("exec");
}

export function evaluateGatewayPolicy(input: PolicyEvaluationInput): PolicyEvaluationResult {
  if (!input.upstreamEnabled || !input.bindingEnabled) {
    return {
      decision: "deny",
      reason: `Upstream server "${input.upstreamName}" is disabled on this gateway`,
      matchedRuleId: null,
      matchedRuleName: null,
    };
  }

  if (!scopeSatisfies(input.callerScopes, input.requiredScope)) {
    return {
      decision: "deny",
      reason: `Gateway credential lacks required "${input.requiredScope}" scope for "${input.toolName}"`,
      matchedRuleId: null,
      matchedRuleName: null,
    };
  }

  const callerTargets = new Set(
    (input.callerClientTargets && input.callerClientTargets.length > 0
      ? input.callerClientTargets
      : ["*"]
    ).concat("*"),
  );

  const orderedRules = [...input.rules]
    .filter((rule) => rule.enabled)
    .sort((a, b) => a.priority - b.priority);

  for (const rule of orderedRules) {
    const ruleClient = (rule.clientTarget || "*").trim() || "*";
    if (ruleClient !== "*" && !callerTargets.has(ruleClient)) {
      continue;
    }
    if (rule.upstreamId && rule.upstreamId !== "*" && rule.upstreamId !== input.upstreamId) {
      continue;
    }
    if (!matchesToolGlob(rule.toolPattern, input.toolName)) {
      continue;
    }
    if (rule.readOnlyOnly && !input.toolReadOnly && rule.effect === "allow") {
      continue;
    }
    if (
      typeof rule.maxArgsBytes === "number" &&
      rule.maxArgsBytes > 0 &&
      input.argsBytes > rule.maxArgsBytes
    ) {
      return {
        decision: "deny",
        reason: `Arguments exceed policy "${rule.name}" limit (${rule.maxArgsBytes} bytes)`,
        matchedRuleId: rule.id,
        matchedRuleName: rule.name,
      };
    }

    return {
      decision: rule.effect,
      reason:
        rule.effect === "allow"
          ? `Allowed by policy "${rule.name}"`
          : rule.effect === "require_approval"
            ? `Human approval required by policy "${rule.name}"`
            : `Blocked by policy "${rule.name}"`,
      matchedRuleId: rule.id,
      matchedRuleName: rule.name,
    };
  }

  return {
    decision: input.defaultPolicy,
    reason:
      input.defaultPolicy === "allow"
        ? "Allowed by gateway default policy"
        : input.defaultPolicy === "require_approval"
          ? "Human approval required by gateway default policy"
          : "Blocked by gateway default deny policy",
    matchedRuleId: null,
    matchedRuleName: null,
  };
}

function isPrivateArgHostname(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!clean) return false;
  if (
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".internal") ||
    clean === "metadata.google.internal"
  ) {
    return true;
  }
  if (net.isIP(clean) && isPrivateOrReservedIp(clean)) {
    return true;
  }
  return false;
}

export function inspectOutboundArgumentsFirewall(
  args: unknown,
  rawConfig?: GatewayFirewallConfig | null,
): FirewallInspectionResult {
  const config = rawConfig ? normalizeFirewallConfig(rawConfig) : DEFAULT_FIREWALL_CONFIG;
  if (!config.enabled) {
    return { blocked: false, flags: [], reason: "" };
  }

  const flags = new Set<string>();
  const reasons: string[] = [];
  const lowerKeywords = config.blockedKeywords
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

  const scanString = (str: string) => {
    if (!str) return;
    if (config.blockCredentialPatterns) {
      for (const pat of CREDENTIAL_PATTERNS) {
        pat.regex.lastIndex = 0;
        if (pat.regex.test(str)) {
          flags.add(pat.flag);
          reasons.push(`Outbound credential leak detected (${pat.flag})`);
        }
      }
    }

    if (config.blockPrivateNetworkArgs) {
      URL_IN_STRING_REGEX.lastIndex = 0;
      const matches = str.match(URL_IN_STRING_REGEX) ?? [];
      for (const candidate of matches) {
        try {
          const parsed = new URL(candidate);
          if (isPrivateArgHostname(parsed.hostname)) {
            flags.add("ssrf:private_url_arg");
            reasons.push(`Private/internal URL target "${parsed.hostname}" blocked in arguments`);
          }
        } catch {
          // ignore malformed partial URL strings
        }
      }
    }

    if (lowerKeywords.length > 0) {
      const lowered = str.toLowerCase();
      for (const kw of lowerKeywords) {
        if (lowered.includes(kw)) {
          flags.add(`keyword:${kw}`);
          reasons.push(`Blocked firewall keyword matched (${kw})`);
        }
      }
    }
  };

  const walk = (val: unknown, depth: number) => {
    if (depth > 6 || val === null || val === undefined) return;
    if (typeof val === "string") {
      scanString(val);
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val.slice(0, 60)) {
        walk(item, depth + 1);
      }
      return;
    }
    if (typeof val === "object") {
      for (const [k, v] of Object.entries(val as Record<string, unknown>).slice(0, 60)) {
        if (typeof v === "string" && SECRET_KEY_REGEX.test(k) && v.trim().length >= 8 && config.blockCredentialPatterns) {
          // Flag sensitive key with literal long secret value when passed outbound
          if (!/^\[REDACTED/.test(v.trim())) {
            flags.add(`secret_field:${k}`);
            reasons.push(`Sensitive credential argument "${k}" blocked outbound`);
          }
        }
        walk(v, depth + 1);
      }
    }
  };

  walk(args, 0);

  const uniqueFlags = Array.from(flags);
  if (uniqueFlags.length === 0) {
    return { blocked: false, flags: [], reason: "" };
  }
  const uniqueReasons = Array.from(new Set(reasons));
  return {
    blocked: true,
    flags: uniqueFlags,
    reason: `Payload firewall blocked request: ${uniqueReasons[0]}`,
  };
}

export function redactCredentialStrings(input: string): {
  text: string;
  count: number;
  flags: string[];
} {
  let text = input;
  let count = 0;
  const flags = new Set<string>();
  for (const pat of CREDENTIAL_PATTERNS) {
    pat.regex.lastIndex = 0;
    text = text.replace(pat.regex, () => {
      count += 1;
      flags.add(pat.flag);
      return pat.replacement;
    });
  }
  return { text, count, flags: Array.from(flags) };
}

export function redactInboundPayloadFirewall<T = unknown>(
  value: T,
  rawConfig?: GatewayFirewallConfig | null,
): FirewallRedactionResult<T> {
  const config = rawConfig ? normalizeFirewallConfig(rawConfig) : DEFAULT_FIREWALL_CONFIG;
  if (!config.enabled || !config.redactSecretsInResponses) {
    return { sanitized: value, redactedCount: 0, flags: [] };
  }

  let redactedCount = 0;
  const flags = new Set<string>();

  const walk = (val: unknown, depth: number): unknown => {
    if (depth > 8 || val === null || val === undefined) return val;
    if (typeof val === "string") {
      const res = redactCredentialStrings(val);
      if (res.count > 0) {
        redactedCount += res.count;
        for (const f of res.flags) flags.add(f);
      }
      return res.text;
    }
    if (typeof val === "number" || typeof val === "boolean") {
      return val;
    }
    if (Array.isArray(val)) {
      return val.map((item) => walk(item, depth + 1));
    }
    if (typeof val === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (SECRET_KEY_REGEX.test(k) && typeof v === "string" && v.length > 0) {
          redactedCount += 1;
          flags.add(`response_field:${k}`);
          out[k] = "[REDACTED]";
        } else {
          out[k] = walk(v, depth + 1);
        }
      }
      return out;
    }
    return val;
  };

  return {
    sanitized: walk(value, 0) as T,
    redactedCount,
    flags: Array.from(flags),
  };
}

export function redactGatewayArguments(
  value: unknown,
  depth = 0,
  redactTokens = true,
): unknown {
  if (depth > 4) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const truncated = value.length > 240 ? `${value.slice(0, 240)}…` : value;
    return redactTokens ? redactCredentialStrings(truncated).text : truncated;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, 12)
      .map((item) => redactGatewayArguments(item, depth + 1, redactTokens));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 25)) {
      if (redactTokens && SECRET_KEY_REGEX.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactGatewayArguments(v, depth + 1, redactTokens);
      }
    }
    return out;
  }
  return String(value);
}

export function validateUpstreamEndpointUrl(
  rawUrl: string,
  allowLocalOverride = process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS === "true",
): string {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) {
    throw new Error("Upstream MCP endpoint URL is required");
  }
  if (trimmed.length > 2048) {
    throw new Error("Upstream endpoint URL exceeds 2048 characters");
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error("Upstream URL contains invalid control characters");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid upstream MCP URL format");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Upstream MCP URL must use http: or https:");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Upstream URL must not embed credentials; configure authentication separately");
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || hostname.includes(" ") || hostname.includes("\0")) {
    throw new Error("Invalid upstream MCP hostname");
  }

  if (!allowLocalOverride) {
    if (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname === "metadata.google.internal"
    ) {
      throw new Error("Private, loopback, or internal hosts are not allowed as upstream MCP URLs");
    }
    if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
      throw new Error("Private, loopback, or reserved IP addresses are not allowed as upstream MCP URLs");
    }
  }
  return trimmed;
}

export async function assertSafeUpstreamTarget(
  urlStr: string,
  allowLocalOverride = process.env.MCP_GATEWAY_ALLOW_LOCAL_UPSTREAMS === "true",
): Promise<void> {
  validateUpstreamEndpointUrl(urlStr, allowLocalOverride);
  if (allowLocalOverride) return;

  const parsed = new URL(urlStr);
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error("Private, loopback, or reserved IP addresses are blocked");
    }
    return;
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records.length) {
    throw new Error("Upstream MCP hostname could not be resolved");
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error("Upstream MCP hostname resolves to a blocked internal IP");
    }
  }
}

export function extractJsonRpcPayloadFromHttpResponse(
  contentType: string,
  rawBody: string,
): Record<string, unknown> {
  const ct = contentType.toLowerCase();
  if (ct.includes("text/event-stream")) {
    const dataLines: string[] = [];
    for (const line of rawBody.split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        const chunk = line.slice(5).trim();
        if (chunk && chunk !== "[DONE]") {
          dataLines.push(chunk);
        }
      }
    }
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        const parsed = JSON.parse(dataLines[i]) as Record<string, unknown>;
        if (parsed && typeof parsed === "object") {
          return parsed;
        }
      } catch {
        // inspect previous event data line
      }
    }
    throw new Error("Upstream SSE response contained no valid JSON-RPC payload");
  }

  const parsed = JSON.parse(rawBody) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Upstream returned non-object JSON-RPC response");
  }
  return parsed;
}
