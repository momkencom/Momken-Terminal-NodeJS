import { Injectable, BadRequestException, NotFoundException } from "@nestjs/common";
import { loadOwnedHostConfig, type RuntimeHostConfig } from "../terminal-engine/host-loader";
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

export function generateNginxReverseProxyConfig(params: {
  domain: string;
  port: number;
  upstreamHost?: string;
  websocket?: boolean;
  maxBodySize?: string;
}): { config: string; suggestedFileName: string } {
  const domain = params.domain.trim().toLowerCase().replace(/[^a-z0-9.-]/g, "");
  if (!domain) throw new BadRequestException("Valid domain name is required");
  const port = Number(params.port);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new BadRequestException("Valid port between 1 and 65535 is required");
  }
  const upstreamHost = params.upstreamHost?.trim() || "127.0.0.1";
  const websocket = params.websocket !== false;
  const maxBodySize = params.maxBodySize || "50M";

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
}
