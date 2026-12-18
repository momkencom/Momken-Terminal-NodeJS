export interface SSHConfigEntry {
  alias: string;
  hostname: string;
  port: number;
  username: string;
  identity_file?: string;
  proxy_jump?: string[];
}

const DISALLOWED_DIRECTIVES = new Set([
  "proxycommand",
  "localcommand",
  "remotecommand",
  "include",
  "match",
]);

function validToken(val: string): boolean {
  return Boolean(val) && !/[\s\x00"'`$;&|<>(){}\[\]\\]/.test(val);
}

export function parseSSHConfig(config: string): SSHConfigEntry[] {
  if (Buffer.byteLength(config ?? "", "utf8") > 256 * 1024) {
    throw new Error("SSH config exceeds 256 KiB limit");
  }
  const entries: SSHConfigEntry[] = [];
  let current: SSHConfigEntry | null = null;
  const seenAliases = new Set<string>();

  for (const rawLine of config.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const eqIdx = trimmed.indexOf("=");
    const spMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s+(.+)$/);
    let key = "";
    let value = "";
    if (spMatch) {
      key = spMatch[1].toLowerCase();
      value = spMatch[2].trim();
    } else if (eqIdx > 0) {
      key = trimmed.slice(0, eqIdx).trim().toLowerCase();
      value = trimmed.slice(eqIdx + 1).trim();
    } else {
      throw new Error(`Invalid SSH config directive: ${trimmed}`);
    }

    if (DISALLOWED_DIRECTIVES.has(key)) {
      throw new Error(`Directive "${key}" is rejected for security`);
    }

    if (key === "host") {
      const tokens = value.split(/\s+/).filter(Boolean);
      if (tokens.length !== 1) {
        throw new Error("Each Host block must specify exactly one alias");
      }
      const alias = tokens[0];
      if (alias === "*" || alias.includes("*") || alias.includes("?")) {
        current = null;
        continue;
      }
      if (!validToken(alias) || alias.length > 80) {
        throw new Error(`Invalid Host alias "${alias}"`);
      }
      if (seenAliases.has(alias)) {
        throw new Error(`Duplicate Host alias "${alias}"`);
      }
      seenAliases.add(alias);
      current = {
        alias,
        hostname: alias,
        port: 22,
        username: "root",
      };
      entries.push(current);
      continue;
    }

    if (!current) continue;

    if (key === "hostname") {
      if (!validToken(value) || value.length > 253) {
        throw new Error(`Invalid HostName "${value}"`);
      }
      current.hostname = value;
    } else if (key === "port") {
      const parsed = Number.parseInt(value, 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        throw new Error(`Invalid Port "${value}"`);
      }
      current.port = parsed;
    } else if (key === "user") {
      if (!validToken(value) || value.length > 64) {
        throw new Error(`Invalid User "${value}"`);
      }
      current.username = value;
    } else if (key === "identityfile") {
      const unquoted = value.replace(/^["']|["']$/g, "");
      if (!unquoted || /[\x00`$;&|<>]/.test(unquoted)) {
        throw new Error(`Invalid IdentityFile "${value}"`);
      }
      current.identity_file = unquoted;
    } else if (key === "proxyjump") {
      if (value.toLowerCase() === "none") {
        current.proxy_jump = [];
      } else {
        const hops = value
          .split(",")
          .map((h) => h.trim())
          .filter(Boolean);
        if (hops.length > 3) {
          throw new Error("ProxyJump chain cannot exceed three hops");
        }
        for (const hop of hops) {
          if (!validToken(hop)) {
            throw new Error(`Invalid ProxyJump hop "${hop}"`);
          }
        }
        current.proxy_jump = hops;
      }
    }
  }

  return entries;
}

export function renderSSHConfig(entries: SSHConfigEntry[]): string {
  const blocks: string[] = [];
  for (const entry of entries) {
    if (!validToken(entry.alias) || !validToken(entry.hostname) || !validToken(entry.username)) {
      throw new Error(`Cannot safely render SSH config entry "${entry.alias}"`);
    }
    const lines = [
      `Host ${entry.alias}`,
      `  HostName ${entry.hostname}`,
      `  Port ${entry.port || 22}`,
      `  User ${entry.username}`,
    ];
    if (entry.identity_file) {
      lines.push(`  IdentityFile ${entry.identity_file}`);
    }
    if (entry.proxy_jump && entry.proxy_jump.length > 0) {
      lines.push(`  ProxyJump ${entry.proxy_jump.join(",")}`);
    }
    blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n") + (blocks.length > 0 ? "\n" : "");
}
