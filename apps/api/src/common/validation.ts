import posixPath from "node:path/posix";

export const SUPPORTED_AUTH_TYPES = new Set([
  "password",
  "private_key",
  "agent",
  "vault_key",
]);

export const SUPPORTED_SECRET_TYPES = new Set([
  "api_key",
  "token",
  "password",
  "env",
  "certificate",
  "encryption_key",
  "oauth_client_secret",
]);

export const SUPPORTED_SECRET_SCOPES = new Set([
  "global",
  "host",
  "environment",
  "agent",
  "mcp_tool",
]);

export const SUPPORTED_SECRET_ENVIRONMENTS = new Set([
  "",
  "development",
  "staging",
  "production",
]);

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return (
    email.length >= 3 &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

export function validatePasswordStrength(password: string): string | null {
  if (password.length < 12) return "Password must be at least 12 characters";
  if (Buffer.byteLength(password, "utf8") > 72) {
    return "Password must be at most 72 bytes";
  }
  return null;
}

export interface HostValidationInput {
  name: string;
  hostname: string;
  port?: number;
  username: string;
  auth_type: string;
  key_id?: string;
  jump_host_id?: string;
  credential?: string;
  notes?: string;
}

export function validateHostInput(input: HostValidationInput): {
  name: string;
  hostname: string;
  port: number;
  username: string;
  auth_type: "password" | "private_key" | "agent" | "vault_key";
  key_id: string;
  jump_host_id: string;
  credential: string;
  notes: string;
} {
  const name = (input.name ?? "").trim();
  const hostname = (input.hostname ?? "").trim();
  const port = input.port === undefined || input.port === 0 ? 22 : Number(input.port);
  const username = (input.username ?? "").trim();
  const authType = (input.auth_type ?? "").trim();
  const keyId = (input.key_id ?? "").trim();
  const jumpHostId = (input.jump_host_id ?? "").trim();
  const credential = input.credential ?? "";
  const notes = (input.notes ?? "").trim();

  if (name.length < 1 || name.length > 80) {
    throw new Error("name must be between 1 and 80 characters");
  }
  if (hostname.length < 1 || hostname.length > 253 || /[\s/\\]/.test(hostname)) {
    throw new Error("invalid hostname");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("port must be between 1 and 65535");
  }
  if (username.length < 1 || username.length > 64 || /[\s\x00]/.test(username)) {
    throw new Error("invalid username");
  }
  if (!SUPPORTED_AUTH_TYPES.has(authType)) {
    throw new Error("auth_type must be password, private_key, agent, or vault_key");
  }
  if (authType === "vault_key") {
    if (!keyId) throw new Error("key_id is required for vault_key auth");
    if (credential) throw new Error("credential must be empty when auth_type is vault_key");
  } else if (authType === "agent") {
    if (credential) throw new Error("credential must be empty when auth_type is agent");
  } else {
    if (!credential) throw new Error("credential is required");
    if (credential.length > 16384) throw new Error("credential is too large");
  }
  if (notes.length > 2000) {
    throw new Error("notes must be at most 2000 characters");
  }

  return {
    name,
    hostname,
    port,
    username,
    auth_type: authType as "password" | "private_key" | "agent" | "vault_key",
    key_id: keyId,
    jump_host_id: jumpHostId,
    credential,
    notes,
  };
}

export function normalizeRemotePath(remotePath: string): string {
  const trimmed = (remotePath ?? "").trim();
  if (!trimmed || trimmed === ".") return ".";
  if (trimmed.includes("\0") || trimmed.includes("\\")) {
    throw new Error("invalid remote path");
  }
  const clean = posixPath.normalize(trimmed);
  if (clean.split("/").includes("..")) {
    throw new Error("path traversal is not allowed");
  }
  return clean;
}

export function isPathWithinRoots(candidate: string, allowedRoots: string[]): boolean {
  if (!candidate.startsWith("/") || posixPath.normalize(candidate) !== candidate || candidate.includes("\\")) {
    return false;
  }
  for (const root of allowedRoots) {
    if (root === "/" || candidate === root || candidate.startsWith(root.replace(/\/+$/, "") + "/")) {
      return true;
    }
  }
  return false;
}

export function normalizeMCPScopes(input?: string[]): string[] {
  const set = new Set<string>();
  for (const scope of input ?? []) {
    if (scope === "") continue;
    if (scope !== "read" && scope !== "write" && scope !== "exec") {
      throw new Error(`unsupported MCP scope "${scope}"`);
    }
    set.add(scope);
  }
  if (set.size === 0) set.add("read");
  if (set.has("exec")) set.add("write");
  if (set.has("write")) set.add("read");
  return (["read", "write", "exec"] as const).filter((s) => set.has(s));
}

export function normalizeMCPPaths(input?: string[]): string[] {
  const arr = input ?? [];
  if (arr.length > 100) throw new Error("at most 100 allowed paths are supported");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of arr) {
    const val = raw.trim();
    if (!val || !val.startsWith("/") || posixPath.normalize(val) !== val || val.includes("\\")) {
      throw new Error(`allowed path "${val}" must be a clean absolute POSIX path`);
    }
    if (!seen.has(val)) {
      seen.add(val);
      out.push(val);
    }
  }
  return out;
}

export function normalizeMCPCommands(input?: string[]): string[] {
  const arr = input ?? [];
  if (arr.length > 100) throw new Error("at most 100 allowed commands are supported");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of arr) {
    const cmd = raw.trim();
    if (!cmd || Buffer.byteLength(cmd, "utf8") > 16384 || cmd.includes("\0")) {
      throw new Error("allowed commands must be non-empty and at most 16 KiB");
    }
    if (!seen.has(cmd)) {
      seen.add(cmd);
      out.push(cmd);
    }
  }
  return out;
}

export function validateSecretEnvironmentVariables(
  environment: string,
  secretRefs: Record<string, string> | undefined,
): void {
  if (!SUPPORTED_SECRET_ENVIRONMENTS.has(environment)) {
    throw new Error("unsupported job environment");
  }
  if (!secretRefs) return;
  const entries = Object.entries(secretRefs);
  if (entries.length > 32) {
    throw new Error("at most 32 secret bindings are allowed per job");
  }
  for (const [envName, ref] of entries) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(envName)) {
      throw new Error(`invalid environment variable name "${envName}"`);
    }
    if (!/^vault:\/\/secrets\/[0-9a-fA-F-]{16,64}$/.test(ref)) {
      throw new Error(`invalid secret reference "${ref}"`);
    }
  }
}

export function redactSecretValues(text: string, env: Record<string, string>): string {
  let result = text;
  const values = Object.values(env)
    .filter((v) => v.length >= 3)
    .sort((a, b) => b.length - a.length);
  for (const secret of values) {
    result = result.split(secret).join("[REDACTED]");
  }
  return result;
}

export function normalizeTags(raw: unknown, maxTags = 12, maxLength = 32): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = String(item ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\r\n\t\0]+/g, " ")
      .replace(/\s+/g, "-");
    if (!clean || clean.length > maxLength) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxTags) break;
  }
  return out;
}

