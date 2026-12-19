import crypto from "node:crypto";
import { Injectable, BadRequestException } from "@nestjs/common";
import { type RuntimeHostConfig } from "../terminal-engine/host-loader";
import { MonitoringService } from "./monitoring.service";

export interface DiscoveredService {
  id: string;
  name: string;
  port: number;
  protocol: "tcp" | "udp";
  bound_address: string;
  process_name?: string;
  pid?: number;
  container_name?: string;
  container_image?: string;
  is_proxied: boolean;
  proxy_domain?: string;
  proxy_upstream?: string;
  category: "web" | "database" | "control_plane" | "api" | "cache" | "custom";
}

export interface ProxyHubDiscoveryResult {
  collected_at: string;
  services: DiscoveredService[];
  total_listening: number;
  proxied_count: number;
  unproxied_count: number;
}

export const PROXY_HUB_DISCOVER_COMMAND = [
  "printf '__DISCOVER_PORTS__\\n'",
  "ss -tulpn 2>/dev/null || netstat -tulpn 2>/dev/null || cat /proc/net/tcp 2>/dev/null || true",
  "printf '__DISCOVER_DOCKER__\\n'",
  "docker ps -a --format '{{.ID}}\\t{{.Names}}\\t{{.Image}}\\t{{.Ports}}\\t{{.Status}}' 2>/dev/null || true",
  "printf '__DISCOVER_NGINX__\\n'",
  "for dir in /etc/nginx/sites-available /etc/nginx/conf.d; do [ -d \"$dir\" ] || continue; for f in \"$dir\"/*; do [ -f \"$f\" ] || continue; base=$(basename \"$f\"); enabled=false; if [ \"$dir\" = \"/etc/nginx/conf.d\" ] || [ -e \"/etc/nginx/sites-enabled/$base\" ]; then enabled=true; fi; sn=$(grep -E '^\\s*server_name\\s+' \"$f\" 2>/dev/null | sed 's/.*server_name[[:space:]]*//;s/;.*//' | tr '\\n' ' ' | xargs); ls=$(grep -E '^\\s*listen\\s+' \"$f\" 2>/dev/null | sed 's/.*listen[[:space:]]*//;s/;.*//' | tr '\\n' ',' | sed 's/,$//'); up=$(grep -E '^\\s*proxy_pass\\s+' \"$f\" 2>/dev/null | sed 's/.*proxy_pass[[:space:]]*//;s/;.*//' | tr '\\n' ',' | sed 's/,$//'); printf '%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' \"$base\" \"$f\" \"$enabled\" \"$sn\" \"$ls\" \"$up\"; done; done 2>/dev/null || true",
].join("; ");

export function categorizePort(port: number, name: string): DiscoveredService["category"] {
  const lower = name.toLowerCase();
  if (lower.includes("postgres") || lower.includes("mysql") || lower.includes("mariadb") || lower.includes("mongo") || [5432, 3306, 27017].includes(port)) {
    return "database";
  }
  if (lower.includes("redis") || lower.includes("memcached") || [6379, 11211].includes(port)) {
    return "cache";
  }
  if (lower.includes("coolify") || lower.includes("portainer") || lower.includes("traefik") || [8000, 9000, 9443].includes(port)) {
    return "control_plane";
  }
  if ([80, 443, 3000, 5000, 8080, 8081, 8888, 4173, 5173].includes(port) || lower.includes("nginx") || lower.includes("caddy") || lower.includes("apache") || lower.includes("node")) {
    return "web";
  }
  return "custom";
}

export function parseProxyHubDiscovery(raw: string): ProxyHubDiscoveryResult {
  const sections: Record<string, string[]> = {
    ports: [],
    docker: [],
    nginx: [],
  };

  let currentSection = "ports";
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "__DISCOVER_PORTS__") {
      currentSection = "ports";
      continue;
    }
    if (trimmed === "__DISCOVER_DOCKER__") {
      currentSection = "docker";
      continue;
    }
    if (trimmed === "__DISCOVER_NGINX__") {
      currentSection = "nginx";
      continue;
    }
    if (trimmed) {
      sections[currentSection]?.push(trimmed);
    }
  }

  // Parse Nginx upstreams to check what is already proxied
  const proxiedPorts = new Map<number, { domain: string; upstream: string }>();
  for (const row of sections.nginx) {
    const parts = row.split("\t");
    if (parts.length >= 6) {
      const serverNames = parts[3] || "";
      const upstreams = parts[5] || "";
      for (const up of upstreams.split(",")) {
        const portMatch = up.match(/:(\d+)/);
        if (portMatch?.[1]) {
          const p = Number.parseInt(portMatch[1], 10);
          if (p > 0 && p <= 65535) {
            proxiedPorts.set(p, { domain: serverNames.trim(), upstream: up.trim() });
          }
        }
      }
    }
  }

  // Parse Docker containers
  const dockerByPort = new Map<number, { name: string; image: string }>();
  for (const row of sections.docker) {
    const parts = row.split("\t");
    if (parts.length >= 4) {
      const name = parts[1] || "";
      const image = parts[2] || "";
      const ports = parts[3] || "";
      for (const m of ports.matchAll(/(\d+)(?:->|\/)/g)) {
        const p = Number.parseInt(m[1] ?? "", 10);
        if (p > 0 && p <= 65535) {
          dockerByPort.set(p, { name, image });
        }
      }
    }
  }

  // Parse Listening Ports (ss or netstat)
  const discoveredMap = new Map<number, DiscoveredService>();

  for (const line of sections.ports) {
    // ss format: LISTEN 0 128 0.0.0.0:3000 0.0.0.0:* users:(("node",pid=1234,fd=18))
    // netstat format: tcp 0 0 0.0.0.0:3000 0.0.0.0:* LISTEN 1234/node
    if (line.includes("LISTEN") || line.includes("127.0.0.1") || line.includes("0.0.0.0") || line.includes(":::")) {
      const portMatch = line.match(/(?:[:.])(\d+)\s+/);
      if (!portMatch?.[1]) continue;
      const port = Number.parseInt(portMatch[1], 10);
      if (!Number.isFinite(port) || port <= 0 || port > 65535) continue;
      if (discoveredMap.has(port)) continue;

      let boundAddress = "127.0.0.1";
      if (line.includes("0.0.0.0:") || line.includes("0.0.0.0.")) boundAddress = "0.0.0.0";
      else if (line.includes(":::*") || line.includes("[::]:")) boundAddress = "::";

      let processName = "";
      let pid: number | undefined;

      const procMatch = line.match(/users:\(\("([^"]+)",pid=(\d+)/) || line.match(/(\d+)\/([A-Za-z0-9._-]+)/);
      if (procMatch) {
        if (procMatch[2] && Number.isFinite(Number(procMatch[2]))) {
          processName = procMatch[1] ?? "";
          pid = Number(procMatch[2]);
        } else if (procMatch[1] && Number.isFinite(Number(procMatch[1]))) {
          pid = Number(procMatch[1]);
          processName = procMatch[2] ?? "";
        }
      }

      const docker = dockerByPort.get(port);
      const proxied = proxiedPorts.get(port);

      const resolvedName =
        docker?.name ||
        processName ||
        (port === 22 ? "sshd" : port === 80 ? "nginx/http" : port === 443 ? "nginx/https" : `Service :${port}`);

      discoveredMap.set(port, {
        id: `srv-${port}`,
        name: resolvedName,
        port,
        protocol: "tcp",
        bound_address: boundAddress,
        process_name: processName,
        pid,
        container_name: docker?.name,
        container_image: docker?.image,
        is_proxied: Boolean(proxied),
        proxy_domain: proxied?.domain,
        proxy_upstream: proxied?.upstream,
        category: categorizePort(port, resolvedName),
      });
    }
  }

  // Also include any Docker containers that exposed ports even if ss didn't show host process
  for (const [port, dock] of dockerByPort.entries()) {
    if (!discoveredMap.has(port)) {
      const proxied = proxiedPorts.get(port);
      discoveredMap.set(port, {
        id: `srv-docker-${port}`,
        name: dock.name,
        port,
        protocol: "tcp",
        bound_address: "0.0.0.0",
        container_name: dock.name,
        container_image: dock.image,
        is_proxied: Boolean(proxied),
        proxy_domain: proxied?.domain,
        proxy_upstream: proxied?.upstream,
        category: categorizePort(port, dock.name),
      });
    }
  }

  const services = Array.from(discoveredMap.values()).sort((a, b) => a.port - b.port);
  const proxiedCount = services.filter((s) => s.is_proxied).length;
  const unproxiedCount = services.length - proxiedCount;

  return {
    collected_at: new Date().toISOString(),
    services,
    total_listening: services.length,
    proxied_count: proxiedCount,
    unproxied_count: unproxiedCount,
  };
}

const DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$|^localhost$/i;
const UPSTREAM_HOST_PATTERN = /^(?:127\.0\.0\.1|localhost|\[::1\]|[0-9]{1,3}(?:\.[0-9]{1,3}){3}|[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)$/i;
const MAX_BODY_SIZE_PATTERN = /^[1-9][0-9]{0,4}[kKmMgG]?$/;

export function generateNginxReverseProxyConfig(params: {
  domain: string;
  port: number;
  upstreamHost?: string;
  websocket?: boolean;
  maxBodySize?: string;
}): { config: string; suggestedFileName: string } {
  const rawDomain = String(params.domain ?? "").trim().toLowerCase();
  if (!rawDomain || rawDomain.length > 253 || !DOMAIN_PATTERN.test(rawDomain)) {
    throw new BadRequestException("Valid domain name is required (letters, numbers, dots, and hyphens only)");
  }
  const domain = rawDomain;

  const port = Number(params.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new BadRequestException("Valid integer port between 1 and 65535 is required");
  }

  const upstreamHost = String(params.upstreamHost ?? "127.0.0.1").trim();
  if (!upstreamHost || upstreamHost.length > 253 || !UPSTREAM_HOST_PATTERN.test(upstreamHost)) {
    throw new BadRequestException("Valid upstream host (IP or hostname) is required");
  }

  const maxBodySize = String(params.maxBodySize ?? "50M").trim();
  if (!MAX_BODY_SIZE_PATTERN.test(maxBodySize)) {
    throw new BadRequestException("max_body_size must match e.g. 10M, 50M, or 1G");
  }

  const websocket = params.websocket !== false;

  const config = [
    `# Momken Terminal Proxy Hub - Auto Generated for ${domain}`,
    `server {`,
    `    listen 80;`,
    `    listen [::]:80;`,
    `    server_name ${domain};`,
    ``,
    `    access_log /var/log/nginx/${domain}.access.log;`,
    `    error_log /var/log/nginx/${domain}.error.log;`,
    ``,
    `    client_max_body_size ${maxBodySize};`,
    ``,
    `    location / {`,
    `        proxy_pass http://${upstreamHost}:${port};`,
    `        proxy_http_version 1.1;`,
    ...(websocket
      ? [
          `        proxy_set_header Upgrade $http_upgrade;`,
          `        proxy_set_header Connection "upgrade";`,
        ]
      : []),
    `        proxy_set_header Host $host;`,
    `        proxy_set_header X-Real-IP $remote_addr;`,
    `        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`,
    `        proxy_set_header X-Forwarded-Proto $scheme;`,
    `        proxy_read_timeout 90s;`,
    `        proxy_send_timeout 90s;`,
    `    }`,
    `}`,
  ].join("\n");

  return {
    config,
    suggestedFileName: `${domain}.conf`,
  };
}

export interface ProxyHubDeployResult {
  ok: boolean;
  status: "deployed" | "rolled_back" | "reload_failed" | "error";
  rolled_back: boolean;
  file_path: string;
  enabled_path: string;
  suggestedFileName: string;
  config: string;
  output: string;
}

const SAFE_CONF_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\.conf$/i;

export function buildNginxDeployScript(params: {
  domain: string;
  port: number;
  upstreamHost?: string;
  websocket?: boolean;
  maxBodySize?: string;
  nonce?: string;
}): {
  script: string;
  filePath: string;
  enabledPath: string;
  suggestedFileName: string;
  config: string;
} {
  const { config, suggestedFileName } = generateNginxReverseProxyConfig(params);
  if (
    !SAFE_CONF_NAME_PATTERN.test(suggestedFileName) ||
    suggestedFileName.includes("..") ||
    suggestedFileName.includes("/")
  ) {
    throw new BadRequestException("Generated Nginx filename failed safety validation");
  }

  const filePath = `/etc/nginx/sites-available/${suggestedFileName}`;
  const enabledPath = `/etc/nginx/sites-enabled/${suggestedFileName}`;
  const safeNonce = (params.nonce || crypto.randomBytes(6).toString("hex")).replace(/[^a-z0-9]/gi, "");
  const bakAvail = `/tmp/momken-nginx-bak-${safeNonce}.conf`;
  const tmpNew = `/tmp/momken-nginx-new-${safeNonce}.conf`;
  const b64 = Buffer.from(`${config}\n`, "utf8").toString("base64");

  const script = [
    `set -u`,
    `if ! command -v nginx >/dev/null 2>&1; then printf '__DEPLOY_STATUS__=error\\nnginx is not installed on this device\\n'; exit 127; fi`,
    `mkdir -p /etc/nginx/sites-available /etc/nginx/sites-enabled || { printf '__DEPLOY_STATUS__=error\\nCould not access Nginx directories\\n'; exit 1; }`,
    `HAD_AVAIL=0; HAD_ENABLED=0; PREV_TARGET=""`,
    `if [ -f '${filePath}' ]; then cp -p '${filePath}' '${bakAvail}' && HAD_AVAIL=1; fi`,
    `if [ -L '${enabledPath}' ]; then HAD_ENABLED=2; PREV_TARGET=$(readlink '${enabledPath}'); elif [ -e '${enabledPath}' ]; then HAD_ENABLED=1; fi`,
    `printf '%s' '${b64}' | base64 -d > '${tmpNew}' || { rm -f '${tmpNew}' '${bakAvail}'; printf '__DEPLOY_STATUS__=error\\nCould not stage config file\\n'; exit 1; }`,
    `mv '${tmpNew}' '${filePath}' && chmod 644 '${filePath}' || { rm -f '${tmpNew}' '${bakAvail}'; printf '__DEPLOY_STATUS__=error\\nCould not write ${filePath}\\n'; exit 1; }`,
    `ln -sf '${filePath}' '${enabledPath}' || { if [ "$HAD_AVAIL" = "1" ]; then cp -p '${bakAvail}' '${filePath}'; else rm -f '${filePath}'; fi; rm -f '${bakAvail}'; printf '__DEPLOY_STATUS__=rolled_back\\nCould not enable symlink\\n'; exit 1; }`,
    `TEST_OUT=$(nginx -t 2>&1); TEST_RC=$?`,
    `if [ "$TEST_RC" -ne 0 ]; then`,
    `  if [ "$HAD_AVAIL" = "1" ]; then cp -p '${bakAvail}' '${filePath}'; else rm -f '${filePath}'; fi`,
    `  if [ "$HAD_ENABLED" = "2" ] && [ -n "$PREV_TARGET" ]; then ln -sfn "$PREV_TARGET" '${enabledPath}'; elif [ "$HAD_ENABLED" = "0" ]; then rm -f '${enabledPath}'; fi`,
    `  rm -f '${bakAvail}'`,
    `  printf '__DEPLOY_STATUS__=rolled_back\\n%s\\n' "$TEST_OUT"`,
    `  exit 1`,
    `fi`,
    `rm -f '${bakAvail}'`,
    `RELOAD_OUT=$( (systemctl reload nginx 2>&1 || nginx -s reload 2>&1) ); RELOAD_RC=$?`,
    `if [ "$RELOAD_RC" -ne 0 ]; then printf '__DEPLOY_STATUS__=reload_failed\\n%s\\n%s\\n' "$TEST_OUT" "$RELOAD_OUT"; exit 2; fi`,
    `printf '__DEPLOY_STATUS__=deployed\\n%s\\n' "$TEST_OUT"`,
  ].join("\n");

  return { script, filePath, enabledPath, suggestedFileName, config };
}

export function parseNginxDeployOutput(raw: string, exitCode: number): {
  status: ProxyHubDeployResult["status"];
  rolled_back: boolean;
  output: string;
} {
  const lines = raw.split(/\r?\n/);
  let status: ProxyHubDeployResult["status"] = exitCode === 0 ? "deployed" : "error";
  const body: string[] = [];

  for (const line of lines) {
    if (line.startsWith("__DEPLOY_STATUS__=")) {
      const value = line.slice("__DEPLOY_STATUS__=".length).trim();
      if (value === "deployed" || value === "rolled_back" || value === "reload_failed" || value === "error") {
        status = value;
      }
      continue;
    }
    body.push(line);
  }

  return {
    status,
    rolled_back: status === "rolled_back",
    output: body.join("\n").trim(),
  };
}

@Injectable()
export class ProxyHubService {
  constructor(private readonly monitoring: MonitoringService) {}

  async discover(host: RuntimeHostConfig): Promise<ProxyHubDiscoveryResult> {
    const res = await this.monitoring.runMonitoringCommand(
      host,
      PROXY_HUB_DISCOVER_COMMAND,
      15_000,
    );
    return parseProxyHubDiscovery(res.output);
  }

  async deploy(
    host: RuntimeHostConfig,
    params: {
      domain: string;
      port: number;
      upstreamHost?: string;
      websocket?: boolean;
      maxBodySize?: string;
    },
  ): Promise<ProxyHubDeployResult> {
    const built = buildNginxDeployScript(params);
    const res = await this.monitoring.runMonitoringCommand(host, built.script, 20_000);
    const parsed = parseNginxDeployOutput(res.output, res.exitCode);
    return {
      ok: parsed.status === "deployed" && res.exitCode === 0,
      status: parsed.status,
      rolled_back: parsed.rolled_back,
      file_path: built.filePath,
      enabled_path: built.enabledPath,
      suggestedFileName: built.suggestedFileName,
      config: built.config,
      output: parsed.output,
    };
  }
}
