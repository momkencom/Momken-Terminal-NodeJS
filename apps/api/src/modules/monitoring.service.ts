import { Injectable } from "@nestjs/common";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { getDatabase } from "../db";
import {
  hostMonitoringSamples,
  hosts,
  remoteJobs,
  resourceAlertEvents,
} from "../db/schema";
import {
  isAgentOnline,
  selectDeviceChannel,
  type RuntimeHostConfig,
} from "../terminal-engine/host-loader";
import { getSshManager } from "../terminal-engine/ssh-manager";
import { AgentsService, shouldFallbackToSSH } from "./agents.service";
import { getEffectiveThresholds } from "./alert-thresholds";
import { getMonitoringSettings } from "./scheduler";
import { WebhooksService } from "./webhooks.service";

export interface SystemMetrics {
  hostname: string;
  os: string;
  kernel: string;
  uptime_seconds: number;
  load_1m: number;
  load_5m: number;
  load_15m: number;
  memory_total_bytes: number;
  memory_available_bytes: number;
  disk_total_bytes: number;
  disk_used_bytes: number;
  disk_available_bytes: number;
  cpu_percent?: number;
}

export interface ProcessItem {
  pid: number;
  ppid: number;
  user: string;
  state: string;
  cpu_percent: number;
  memory_percent: number;
  command: string;
}

export interface ContainerItem {
  id: string;
  image: string;
  name: string;
  status: string;
  ports: string;
}

export interface SystemdServiceItem {
  unit: string;
  load: string;
  active: string;
  sub: string;
  description: string;
}

export interface MonitoringSnapshot {
  collected_at: string;
  metrics: SystemMetrics;
  processes: ProcessItem[];
  containers: ContainerItem[];
  services: SystemdServiceItem[];
  warnings: string[];
}

export interface ExtendedProcessItem extends ProcessItem {
  elapsed: string;
}

export interface NginxSiteItem {
  name: string;
  path: string;
  enabled: boolean;
  server_names: string[];
  listens: string[];
  upstreams: string[];
}

export interface NginxInspection {
  installed: boolean;
  version: string;
  service_status: string;
  config_valid: boolean;
  config_test_output: string;
  sites: NginxSiteItem[];
  error_logs: string[];
}

export interface CoolifyContainerItem extends ContainerItem {
  role: "core" | "managed";
  managed: boolean;
  application_id?: string;
  service_type?: string;
}

export interface CoolifyInspection {
  installed: boolean;
  data_dir_present: boolean;
  proxy_running: boolean;
  core_containers: CoolifyContainerItem[];
  managed_containers: CoolifyContainerItem[];
  warnings: string[];
}

export const METRICS_COMMAND = `. /etc/os-release 2>/dev/null || true; printf 'hostname=%s\n' "$(hostname)"; printf 'os=%s\n' "\${PRETTY_NAME:-Linux}"; printf 'kernel=%s\n' "$(uname -r)"; awk '{printf "uptime_seconds=%.0f\n", $1}' /proc/uptime; awk '{printf "load_1m=%s\nload_5m=%s\nload_15m=%s\n", $1, $2, $3}' /proc/loadavg; awk '/^MemTotal:/ {printf "memory_total_bytes=%.0f\n", $2*1024} /^MemAvailable:/ {printf "memory_available_bytes=%.0f\n", $2*1024}' /proc/meminfo; df -B1 --output=size,used,avail / | tail -n 1 | awk '{printf "disk_total_bytes=%s\ndisk_used_bytes=%s\ndisk_available_bytes=%s\n", $1, $2, $3}'; c1=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat 2>/dev/null || true); if [ -n "$c1" ]; then sleep 0.2; c2=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat 2>/dev/null || true); awk -v c1="$c1" -v c2="$c2" 'BEGIN{split(c1,a," ");split(c2,b," ");dt=b[1]-a[1];di=b[2]-a[2];if(dt>0){pct=(dt-di)*100/dt;if(pct<0)pct=0;if(pct>100)pct=100;printf "cpu_percent=%.1f\n",pct}}'; fi`;
export const PROCESSES_COMMAND = "ps -eo pid,ppid,user,stat,pcpu,pmem,comm --sort=-pcpu --no-headers | head -n 20";
export const EXTENDED_PROCESSES_COMMAND = "ps -eo pid,ppid,user,stat,pcpu,pmem,etime,args --sort=-pcpu --no-headers | head -n 60";
export const DOCKER_LIST_COMMAND = "docker ps -a --format '{{.ID}}\t{{.Image}}\t{{.Names}}\t{{.Status}}\t{{.Ports}}'";
export const SYSTEMD_LIST_COMMAND = "systemctl list-units --type=service --state=running,failed --no-legend --no-pager --plain --full | head -n 30";
export const SYSTEMD_ALL_LIST_COMMAND = "systemctl list-units --type=service --all --no-legend --no-pager --plain --full | head -n 120";
export const NGINX_INSPECT_COMMAND = [
  "printf '__NGINX_META__\\n'",
  "if command -v nginx >/dev/null 2>&1; then echo 'installed=true'; printf 'version=%s\\n' \"$(nginx -v 2>&1 | tr '\\n' ' ')\"; else echo 'installed=false'; echo 'version='; fi",
  "printf 'service_status=%s\\n' \"$(systemctl is-active nginx 2>/dev/null || echo unknown)\"",
  "printf '__NGINX_TEST__\\n'",
  "if command -v nginx >/dev/null 2>&1; then nginx -t 2>&1; printf '__TEST_EXIT__=%s\\n' \"$?\"; fi",
  "printf '__NGINX_SITES__\\n'",
  "for dir in /etc/nginx/sites-available /etc/nginx/conf.d; do [ -d \"$dir\" ] || continue; for f in \"$dir\"/*; do [ -f \"$f\" ] || continue; base=$(basename \"$f\"); enabled=false; if [ \"$dir\" = \"/etc/nginx/conf.d\" ] || [ -e \"/etc/nginx/sites-enabled/$base\" ]; then enabled=true; fi; sn=$(grep -E '^\\s*server_name\\s+' \"$f\" 2>/dev/null | sed 's/.*server_name[[:space:]]*//;s/;.*//' | tr '\\n' ' ' | xargs); ls=$(grep -E '^\\s*listen\\s+' \"$f\" 2>/dev/null | sed 's/.*listen[[:space:]]*//;s/;.*//' | tr '\\n' ',' | sed 's/,$//'); up=$(grep -E '^\\s*proxy_pass\\s+' \"$f\" 2>/dev/null | sed 's/.*proxy_pass[[:space:]]*//;s/;.*//' | tr '\\n' ',' | sed 's/,$//'); printf '%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' \"$base\" \"$f\" \"$enabled\" \"$sn\" \"$ls\" \"$up\"; done; done",
  "printf '__NGINX_LOGS__\\n'",
  "tail -n 40 /var/log/nginx/error.log 2>/dev/null || true",
].join("; ");
export const COOLIFY_INSPECT_COMMAND = [
  "printf '__COOLIFY_META__\\n'",
  "if [ -d /data/coolify ]; then echo 'data_dir=true'; else echo 'data_dir=false'; fi",
  "printf '__COOLIFY_CONTAINERS__\\n'",
  "docker ps -a --format '{{.ID}}\\t{{.Image}}\\t{{.Names}}\\t{{.Status}}\\t{{.Ports}}\\t{{.Label \"coolify.managed\"}}\\t{{.Label \"coolify.applicationId\"}}\\t{{.Label \"coolify.type\"}}' 2>&1 || true",
].join("; ");

export function parseSystemMetrics(raw: string): SystemMetrics {
  const map = new Map<string, string>();
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) throw new Error("invalid system metrics line");
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (map.has(key)) throw new Error(`duplicate system metrics field "${key}"`);
    map.set(key, val);
  }
  const str = (k: string) => {
    const v = map.get(k);
    if (!v) throw new Error(`missing system metrics field "${k}"`);
    return v;
  };
  const int = (k: string) => {
    const n = Number.parseInt(str(k), 10);
    if (!Number.isFinite(n) || n < 0) throw new Error(`invalid system metrics field "${k}"`);
    return n;
  };
  const num = (k: string) => {
    const n = Number.parseFloat(str(k));
    if (!Number.isFinite(n) || n < 0) throw new Error(`invalid system metrics field "${k}"`);
    return n;
  };

  const out: SystemMetrics = {
    hostname: str("hostname"),
    os: str("os"),
    kernel: str("kernel"),
    uptime_seconds: int("uptime_seconds"),
    load_1m: num("load_1m"),
    load_5m: num("load_5m"),
    load_15m: num("load_15m"),
    memory_total_bytes: int("memory_total_bytes"),
    memory_available_bytes: int("memory_available_bytes"),
    disk_total_bytes: int("disk_total_bytes"),
    disk_used_bytes: int("disk_used_bytes"),
    disk_available_bytes: int("disk_available_bytes"),
  };
  if (out.memory_available_bytes > out.memory_total_bytes || out.disk_used_bytes > out.disk_total_bytes) {
    throw new Error("inconsistent system metrics totals");
  }
  if (map.has("cpu_percent")) {
    const cpu = Number.parseFloat(map.get("cpu_percent") ?? "");
    if (!Number.isFinite(cpu) || cpu < 0 || cpu > 100) {
      throw new Error('invalid system metrics field "cpu_percent"');
    }
    out.cpu_percent = cpu;
  }
  return out;
}

export function parseProcessList(raw: string): ProcessItem[] {
  const out: ProcessItem[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (!fields[0]) continue;
    if (fields[0].toUpperCase() === "PID") continue;
    if (fields.length < 7) throw new Error("invalid process row");
    out.push({
      pid: Number.parseInt(fields[0], 10),
      ppid: Number.parseInt(fields[1], 10),
      user: fields[2],
      state: fields[3],
      cpu_percent: Number.parseFloat(fields[4]),
      memory_percent: Number.parseFloat(fields[5]),
      command: fields.slice(6).join(" "),
    });
    if (out.length >= 20) break;
  }
  return out;
}

export function parseExtendedProcessList(raw: string): ExtendedProcessItem[] {
  const out: ExtendedProcessItem[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (!fields[0]) continue;
    if (fields[0].toUpperCase() === "PID") continue;
    if (fields.length < 8) throw new Error("invalid extended process row");
    out.push({
      pid: Number.parseInt(fields[0], 10),
      ppid: Number.parseInt(fields[1], 10),
      user: fields[2],
      state: fields[3],
      cpu_percent: Number.parseFloat(fields[4]),
      memory_percent: Number.parseFloat(fields[5]),
      elapsed: fields[6],
      command: fields.slice(7).join(" "),
    });
    if (out.length >= 60) break;
  }
  return out;
}

export function parseDockerContainers(raw: string): ContainerItem[] {
  const out: ContainerItem[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("ID\t")) continue;
    const fields = line.split("\t").map((f) => f.trim());
    if (fields.length !== 5) throw new Error("invalid Docker container row");
    out.push({
      id: fields[0],
      image: fields[1],
      name: fields[2],
      status: fields[3],
      ports: fields[4],
    });
    if (out.length >= 30) break;
  }
  return out;
}

export function parseSystemdServices(raw: string): SystemdServiceItem[] {
  const out: SystemdServiceItem[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (!fields[0]) continue;
    if (fields.length < 5) throw new Error("invalid systemd service row");
    out.push({
      unit: fields[0],
      load: fields[1],
      active: fields[2],
      sub: fields[3],
      description: fields.slice(4).join(" "),
    });
    if (out.length >= 120) break;
  }
  return out;
}

export function parseNginxInspection(raw: string): NginxInspection {
  let section: "meta" | "test" | "sites" | "logs" | "" = "";
  let installed = false;
  let version = "";
  let serviceStatus = "unknown";
  let configValid = false;
  const testLines: string[] = [];
  const sites: NginxSiteItem[] = [];
  const errorLogs: string[] = [];

  for (const line of raw.split(/\r?\n/)) {
    if (line === "__NGINX_META__") { section = "meta"; continue; }
    if (line === "__NGINX_TEST__") { section = "test"; continue; }
    if (line === "__NGINX_SITES__") { section = "sites"; continue; }
    if (line === "__NGINX_LOGS__") { section = "logs"; continue; }

    if (section === "meta") {
      if (line.startsWith("installed=")) installed = line.slice(10).trim() === "true";
      else if (line.startsWith("version=")) version = line.slice(8).trim();
      else if (line.startsWith("service_status=")) serviceStatus = line.slice(15).trim() || "unknown";
    } else if (section === "test") {
      if (line.startsWith("__TEST_EXIT__=")) {
        configValid = line.slice(14).trim() === "0";
      } else if (line.trim()) {
        testLines.push(line);
      }
    } else if (section === "sites" && line.trim()) {
      const parts = line.split("\t");
      if (parts.length >= 3) {
        sites.push({
          name: parts[0].trim(),
          path: parts[1].trim(),
          enabled: parts[2].trim() === "true",
          server_names: (parts[3] ?? "").split(/\s+/).filter(Boolean),
          listens: (parts[4] ?? "").split(",").map((s) => s.trim()).filter(Boolean),
          upstreams: (parts[5] ?? "").split(",").map((s) => s.trim()).filter(Boolean),
        });
      }
    } else if (section === "logs" && line.trim()) {
      errorLogs.push(line);
    }
  }

  return {
    installed,
    version,
    service_status: serviceStatus,
    config_valid: configValid,
    config_test_output: testLines.join("\n"),
    sites,
    error_logs: errorLogs,
  };
}

export function parseCoolifyInspection(raw: string): CoolifyInspection {
  let section: "meta" | "containers" | "" = "";
  let dataDirPresent = false;
  const coreContainers: CoolifyContainerItem[] = [];
  const managedContainers: CoolifyContainerItem[] = [];
  const warnings: string[] = [];

  const coreNames = new Set(["coolify", "coolify-proxy", "coolify-db", "coolify-redis", "coolify-realtime"]);

  for (const line of raw.split(/\r?\n/)) {
    if (line === "__COOLIFY_META__") { section = "meta"; continue; }
    if (line === "__COOLIFY_CONTAINERS__") { section = "containers"; continue; }

    if (section === "meta") {
      if (line.startsWith("data_dir=")) dataDirPresent = line.slice(9).trim() === "true";
    } else if (section === "containers" && line.trim()) {
      if (!line.includes("\t")) {
        warnings.push(line.trim());
        continue;
      }
      const fields = line.split("\t").map((f) => f.trim());
      if (fields.length < 5) continue;
      const [id, image, name, status, ports, managedLabel = "", appId = "", serviceType = ""] = fields;
      const lowerName = name.toLowerCase();
      const lowerImage = image.toLowerCase();
      const isCore = coreNames.has(lowerName) || lowerImage.includes("coollabsio/coolify");
      const isManaged = managedLabel === "true" || Boolean(appId);
      if (!isCore && !isManaged) continue;

      const item: CoolifyContainerItem = {
        id,
        image,
        name,
        status,
        ports,
        role: isCore ? "core" : "managed",
        managed: isManaged,
        ...(appId ? { application_id: appId } : {}),
        ...(serviceType ? { service_type: serviceType } : {}),
      };
      if (isCore) coreContainers.push(item);
      else managedContainers.push(item);
    }
  }

  const proxyRunning = coreContainers.some(
    (c) => (c.name.toLowerCase() === "coolify-proxy" || c.image.toLowerCase().includes("traefik")) && c.status.toLowerCase().includes("up"),
  );
  const installed = dataDirPresent || coreContainers.length > 0;

  return {
    installed,
    data_dir_present: dataDirPresent,
    proxy_running: proxyRunning,
    core_containers: coreContainers,
    managed_containers: managedContainers,
    warnings,
  };
}

export function validateDockerResource(resource: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(resource)) {
    throw new Error("invalid Docker container ID or name");
  }
  return resource;
}

export function validateSystemdUnit(unit: string): string {
  let clean = unit.trim();
  if (!clean || clean.length > 128 || clean.startsWith("-")) {
    throw new Error("invalid systemd unit name");
  }
  if (!/\.(service|socket|timer|target)$/.test(clean)) {
    clean += ".service";
  }
  if (!/^[A-Za-z0-9@._:-]{1,128}$/.test(clean)) {
    throw new Error("invalid systemd unit name");
  }
  return clean;
}

export function shellQuote(val: string): string {
  return `'${val.replaceAll("'", "'\\''")}'`;
}

export function dockerInspectCommand(resource: string): string {
  const clean = validateDockerResource(resource);
  return `docker inspect --format '{{.Id}}|{{.Name}}|{{.Config.Image}}|{{.State.Status}}|{{.State.Running}}|{{.RestartCount}}' -- ${shellQuote(clean)}`;
}

export function dockerLogsCommand(resource: string, tail = 100): string {
  const clean = validateDockerResource(resource);
  const n = tail === 0 ? 100 : tail;
  if (!Number.isInteger(n) || n < 1 || n > 300) {
    throw new Error("log tail must be between 1 and 300 lines");
  }
  return `docker logs --timestamps --tail ${n} -- ${shellQuote(clean)} 2>&1`;
}

export function dockerActionCommand(resource: string, action: string): string {
  const clean = validateDockerResource(resource);
  if (action !== "start" && action !== "stop" && action !== "restart") {
    throw new Error("unsupported Docker action");
  }
  return action === "start"
    ? `docker start -- ${shellQuote(clean)}`
    : `docker ${action} --time 10 -- ${shellQuote(clean)}`;
}

export function validateMomkenSystemdUnit(unit: string): string {
  let clean = unit.trim();
  if (!clean.endsWith(".service")) clean += ".service";
  if (clean !== "momken-terminal-api.service" && clean !== "momken-terminal-agent.service") {
    throw new Error("systemd service is outside the approved Momken Terminal user-service allowlist");
  }
  return clean;
}

export function systemdShowCommand(unit: string): string {
  const clean = validateMomkenSystemdUnit(unit);
  return `systemctl --user show --no-pager --property=Id,Description,LoadState,ActiveState,SubState,UnitFileState,FragmentPath ${shellQuote(clean)}`;
}

export function systemdLogsCommand(unit: string, tail = 100): string {
  const clean = validateMomkenSystemdUnit(unit);
  const n = tail === 0 ? 100 : tail;
  if (!Number.isInteger(n) || n < 1 || n > 300) {
    throw new Error("log tail must be between 1 and 300 lines");
  }
  return `journalctl --user -u ${shellQuote(clean)} -n ${n} --no-pager -o short-iso 2>&1`;
}

export function systemdActionCommand(unit: string, action: string): string {
  const clean = validateMomkenSystemdUnit(unit);
  if (action !== "start" && action !== "stop" && action !== "restart") {
    throw new Error("unsupported systemd action");
  }
  return `systemctl --user ${action} --no-block ${shellQuote(clean)}`;
}

export function hostSystemdShowCommand(unit: string): string {
  const clean = validateSystemdUnit(unit);
  return `systemctl show --no-pager --property=Id,Description,LoadState,ActiveState,SubState,UnitFileState,FragmentPath,MainPID,ExecMainStartTimestamp -- ${shellQuote(clean)}`;
}

export function hostSystemdLogsCommand(unit: string, tail = 120): string {
  const clean = validateSystemdUnit(unit);
  const n = tail === 0 ? 120 : tail;
  if (!Number.isInteger(n) || n < 1 || n > 300) {
    throw new Error("log tail must be between 1 and 300 lines");
  }
  return `journalctl -u ${shellQuote(clean)} -n ${n} --no-pager -o short-iso 2>&1`;
}

export function hostSystemdActionCommand(unit: string, action: string): string {
  const clean = validateSystemdUnit(unit);
  if (
    action !== "start" &&
    action !== "stop" &&
    action !== "restart" &&
    action !== "reload" &&
    action !== "enable" &&
    action !== "disable"
  ) {
    throw new Error("unsupported systemd action");
  }
  return `systemctl ${action} --no-block -- ${shellQuote(clean)}`;
}

export function processSignalCommand(pid: number, signal: string): string {
  if (!Number.isInteger(pid) || pid <= 1 || pid > 4_194_304) {
    throw new Error("PID must be an integer greater than 1");
  }
  if (signal !== "SIGTERM" && signal !== "SIGHUP") {
    throw new Error("unsupported process signal");
  }
  return `kill -s ${signal} ${pid}`;
}

export function nginxActionCommand(action: string): string {
  if (action === "test") {
    return "nginx -t 2>&1";
  }
  if (action === "reload" || action === "restart") {
    return `nginx -t 2>&1 && systemctl ${action} nginx`;
  }
  if (action === "start" || action === "stop") {
    return `systemctl ${action} nginx`;
  }
  throw new Error("unsupported nginx action");
}

export function devicePowerCommand(action: string): string {
  if (action !== "reboot") {
    throw new Error("unsupported power action");
  }
  return "systemctl reboot --no-wall || reboot";
}

function threshold(name: string, fallback: number): number {
  const parsed = Number.parseFloat(process.env[name] ?? "");
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 100 ? parsed : fallback;
}

@Injectable()
export class MonitoringService {
  private agents = new AgentsService();
  private webhooks = new WebhooksService();

  async runMonitoringCommand(
    host: RuntimeHostConfig,
    command: string,
    timeoutMs = 10_000,
  ): Promise<{ output: string; exitCode: number; truncated: boolean }> {
    const channel = selectDeviceChannel(host);
    if (channel === "agent") {
      try {
        const res = await this.agents.runAgentCommand(host.id, host.userId, command, timeoutMs);
        return { output: res.output, exitCode: res.exitCode, truncated: false };
      } catch (err) {
        if (shouldFallbackToSSH(err) && host.connectionType === "hybrid") {
          return await getSshManager().runCommand(host, command, timeoutMs);
        }
        throw err;
      }
    }
    return await getSshManager().runCommand(host, command, timeoutMs);
  }

  async collectSnapshot(host: RuntimeHostConfig): Promise<MonitoringSnapshot> {
    const warnings: string[] = [];
    const metricsRes = await this.runMonitoringCommand(host, METRICS_COMMAND, 10_000);
    if (metricsRes.exitCode !== 0 || metricsRes.truncated) {
      throw new Error(`system metrics command failed (exit ${metricsRes.exitCode})`);
    }
    const metrics = parseSystemMetrics(metricsRes.output);

    let processes: ProcessItem[] = [];
    try {
      const procRes = await this.runMonitoringCommand(host, PROCESSES_COMMAND, 10_000);
      if (procRes.exitCode === 0) processes = parseProcessList(procRes.output);
      else warnings.push(`process list failed (exit ${procRes.exitCode})`);
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : "process list unavailable");
    }

    let containers: ContainerItem[] = [];
    try {
      const dockerRes = await this.runMonitoringCommand(host, DOCKER_LIST_COMMAND, 10_000);
      if (dockerRes.exitCode === 0) containers = parseDockerContainers(dockerRes.output);
      else warnings.push("Docker unavailable or permission denied");
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : "Docker unavailable");
    }

    let services: SystemdServiceItem[] = [];
    try {
      const sysRes = await this.runMonitoringCommand(host, SYSTEMD_LIST_COMMAND, 10_000);
      if (sysRes.exitCode === 0) services = parseSystemdServices(sysRes.output);
      else warnings.push("systemd listing unavailable");
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : "systemd unavailable");
    }

    return {
      collected_at: new Date().toISOString(),
      metrics,
      processes,
      containers,
      services,
      warnings,
    };
  }

  persistSnapshot(userId: string, hostId: string, snapshot: MonitoringSnapshot): void {
    const { db } = getDatabase();
    db.insert(hostMonitoringSamples)
      .values({
        userId,
        hostId,
        collectedAt: snapshot.collected_at,
        metrics: snapshot.metrics as unknown as Record<string, unknown>,
        processes: snapshot.processes as unknown as Array<Record<string, unknown>>,
        containers: snapshot.containers as unknown as Array<Record<string, unknown>>,
        services: snapshot.services as unknown as Array<Record<string, unknown>>,
        warnings: snapshot.warnings,
      })
      .run();

    this.evaluateAndPersistAlerts(userId, hostId, snapshot);
  }

  private evaluateAndPersistAlerts(
    userId: string,
    hostId: string,
    snapshot: MonitoringSnapshot,
  ): void {
    const { db } = getDatabase();
    const now = snapshot.collected_at;
    const m = snapshot.metrics;
    const effective = getEffectiveThresholds(userId, hostId);
    const memThresh = effective.memory_percent;
    const diskThresh = effective.disk_percent;
    const loadThresh = effective.load_1m;
    const cpuThresh = effective.cpu_percent;

    const active = new Map<
      string,
      { metric: string; value: number; threshold: number; message: string }
    >();

    if (m.cpu_percent !== undefined && Number.isFinite(m.cpu_percent)) {
      if (m.cpu_percent >= cpuThresh) {
        active.set("cpu", {
          metric: "cpu",
          value: m.cpu_percent,
          threshold: cpuThresh,
          message: `CPU usage ${m.cpu_percent.toFixed(1)}% reached the ${cpuThresh.toFixed(1)}% threshold`,
        });
      }
    }
    if (m.memory_total_bytes > 0) {
      const usedPct = ((m.memory_total_bytes - m.memory_available_bytes) / m.memory_total_bytes) * 100;
      if (usedPct >= memThresh) {
        active.set("memory", {
          metric: "memory",
          value: usedPct,
          threshold: memThresh,
          message: `Memory usage ${usedPct.toFixed(1)}% reached the ${memThresh.toFixed(1)}% threshold`,
        });
      }
    }
    if (m.disk_total_bytes > 0) {
      const usedPct = (m.disk_used_bytes / m.disk_total_bytes) * 100;
      if (usedPct >= diskThresh) {
        active.set("disk", {
          metric: "disk",
          value: usedPct,
          threshold: diskThresh,
          message: `Disk usage ${usedPct.toFixed(1)}% reached the ${diskThresh.toFixed(1)}% threshold`,
        });
      }
    }
    if (m.load_1m >= loadThresh) {
      active.set("load", {
        metric: "load_1m",
        value: m.load_1m,
        threshold: loadThresh,
        message: `1-minute load ${m.load_1m.toFixed(2)} reached the ${loadThresh.toFixed(2)} threshold`,
      });
    }

    const existingActive = db
      .select()
      .from(resourceAlertEvents)
      .where(
        and(
          eq(resourceAlertEvents.userId, userId),
          eq(resourceAlertEvents.hostId, hostId),
          eq(resourceAlertEvents.status, "active"),
        ),
      )
      .all();

    for (const row of existingActive) {
      const current = active.get(row.alertKey);
      if (current) {
        db.update(resourceAlertEvents)
          .set({
            value: current.value,
            threshold: current.threshold,
            message: current.message,
            lastSeenAt: now,
          })
          .where(eq(resourceAlertEvents.id, row.id))
          .run();
        active.delete(row.alertKey);
      } else {
        db.update(resourceAlertEvents)
          .set({ status: "resolved", lastSeenAt: now, resolvedAt: now })
          .where(eq(resourceAlertEvents.id, row.id))
          .run();
      }
    }

    for (const [key, item] of active.entries()) {
      db.insert(resourceAlertEvents)
        .values({
          userId,
          hostId,
          alertKey: key,
          metric: item.metric,
          severity: "warning",
          value: item.value,
          threshold: item.threshold,
          message: item.message,
          status: "active",
          firstSeenAt: now,
          lastSeenAt: now,
        })
        .run();

      void this.webhooks.dispatchAlert(userId, hostId, item).catch(() => {});
    }
  }

  getMonitoringHistory(userId: string, hostId: string, hours = 24) {
    const cleanHours = Math.min(Math.max(Number.isInteger(hours) ? hours : 24, 1), 168);
    const cutoff = new Date(Date.now() - cleanHours * 3600 * 1000).toISOString();
    const { db } = getDatabase();
    return db
      .select({
        collected_at: hostMonitoringSamples.collectedAt,
        metrics: hostMonitoringSamples.metrics,
      })
      .from(hostMonitoringSamples)
      .where(
        and(
          eq(hostMonitoringSamples.userId, userId),
          eq(hostMonitoringSamples.hostId, hostId),
          gt(hostMonitoringSamples.collectedAt, cutoff),
        ),
      )
      .orderBy(asc(hostMonitoringSamples.collectedAt))
      .limit(1000)
      .all();
  }

  checkOfflineAgentsAndDispatch(userId: string): { alerted: number; resolved: number } {
    const { db } = getDatabase();
    const now = new Date().toISOString();
    const settings = getMonitoringSettings(userId);
    const thresholdSec = settings.offline_threshold_sec || 90;
    const thresholdMs = thresholdSec * 1000;

    const userHosts = db
      .select()
      .from(hosts)
      .where(eq(hosts.userId, userId))
      .all();

    let alerted = 0;
    let resolved = 0;

    for (const host of userHosts) {
      if (host.connectionType !== "agent" && host.connectionType !== "hybrid") continue;

      const existingAlert = db
        .select()
        .from(resourceAlertEvents)
        .where(
          and(
            eq(resourceAlertEvents.userId, userId),
            eq(resourceAlertEvents.hostId, host.id),
            eq(resourceAlertEvents.alertKey, "agent.offline"),
            inArray(resourceAlertEvents.status, ["active", "acknowledged"]),
          ),
        )
        .get();

      const lastSeenMs = host.agentLastSeenAt ? Date.parse(host.agentLastSeenAt) : NaN;
      const previouslySeen = Number.isFinite(lastSeenMs);
      const online = previouslySeen && Date.now() - lastSeenMs <= thresholdMs;

      if (previouslySeen && !online) {
        const elapsedSec = Math.max(
          thresholdSec,
          Math.floor((Date.now() - lastSeenMs) / 1000),
        );
        const message = `Connector Agent on ${host.name} has been offline for ${elapsedSec}s (threshold: ${thresholdSec}s).`;
        if (existingAlert) {
          db.update(resourceAlertEvents)
            .set({
              value: elapsedSec,
              threshold: thresholdSec,
              message,
              lastSeenAt: now,
            })
            .where(eq(resourceAlertEvents.id, existingAlert.id))
            .run();
        } else {
          db.insert(resourceAlertEvents)
            .values({
              userId,
              hostId: host.id,
              alertKey: "agent.offline",
              metric: "agent_offline",
              severity: "critical",
              value: elapsedSec,
              threshold: thresholdSec,
              message,
              status: "active",
              firstSeenAt: now,
              lastSeenAt: now,
            })
            .run();
          alerted += 1;
          void this.webhooks
            .dispatchAlert(userId, host.id, {
              metric: "agent_offline",
              value: elapsedSec,
              threshold: thresholdSec,
              severity: "critical",
              status: "active",
              message,
            })
            .catch(() => {});
        }
      } else if (online && existingAlert) {
        db.update(resourceAlertEvents)
          .set({ status: "resolved", lastSeenAt: now, resolvedAt: now })
          .where(eq(resourceAlertEvents.id, existingAlert.id))
          .run();
        resolved += 1;
      }
    }

    return { alerted, resolved };
  }

  listAllAlerts(
    userId: string,
    filters: {
      status?: string;
      severity?: string;
      metric?: string;
      hostId?: string;
      q?: string;
      limit?: number;
    } = {},
  ) {
    const { db } = getDatabase();
    const userHosts = db
      .select({ id: hosts.id, name: hosts.name })
      .from(hosts)
      .where(eq(hosts.userId, userId))
      .all();
    const hostNameMap = new Map(userHosts.map((h) => [h.id, h.name]));

    const rows = db
      .select()
      .from(resourceAlertEvents)
      .where(eq(resourceAlertEvents.userId, userId))
      .orderBy(desc(resourceAlertEvents.lastSeenAt))
      .limit(500)
      .all();

    let activeCount = 0;
    let acknowledgedCount = 0;
    let resolvedCount = 0;
    const metricsSet = new Set<string>();

    for (const row of rows) {
      metricsSet.add(row.metric);
      if (row.status === "active") activeCount += 1;
      else if (row.status === "acknowledged") acknowledgedCount += 1;
      else resolvedCount += 1;
    }

    const qLower = (filters.q ?? "").trim().toLowerCase();
    const limit = Math.min(Math.max(filters.limit ?? 200, 10), 500);

    const items = rows
      .map((row) => ({
        id: row.id,
        host_id: row.hostId,
        host_name: hostNameMap.get(row.hostId) ?? row.hostId,
        key: row.alertKey,
        metric: row.metric,
        severity: row.severity,
        value: row.value,
        threshold: row.threshold,
        message: row.message,
        status: row.status as "active" | "acknowledged" | "resolved",
        first_seen_at: row.firstSeenAt,
        last_seen_at: row.lastSeenAt,
        acknowledged_at: row.acknowledgedAt ?? null,
        acknowledged_by: row.acknowledgedBy ?? null,
        resolved_at: row.resolvedAt ?? null,
      }))
      .filter((item) => {
        if (filters.status && filters.status !== "all" && item.status !== filters.status) return false;
        if (filters.severity && filters.severity !== "all" && item.severity !== filters.severity) return false;
        if (filters.metric && filters.metric !== "all" && item.metric !== filters.metric) return false;
        if (filters.hostId && filters.hostId !== "all" && item.host_id !== filters.hostId) return false;
        if (qLower) {
          const hay = [item.host_name, item.metric, item.key, item.message, item.severity]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        return true;
      })
      .slice(0, limit);

    return {
      summary: {
        total: rows.length,
        active: activeCount,
        acknowledged: acknowledgedCount,
        resolved: resolvedCount,
      },
      metrics: Array.from(metricsSet).sort((a, b) => a.localeCompare(b)),
      hosts: userHosts,
      items,
    };
  }

  acknowledgeAlert(userId: string, alertId: number, actorEmail: string) {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(resourceAlertEvents)
      .where(
        and(
          eq(resourceAlertEvents.id, alertId),
          eq(resourceAlertEvents.userId, userId),
        ),
      )
      .get();
    if (!existing) return null;

    const now = new Date().toISOString();
    const nextStatus = existing.status === "resolved" ? "resolved" : "acknowledged";
    db.update(resourceAlertEvents)
      .set({
        status: nextStatus,
        acknowledgedAt: now,
        acknowledgedBy: actorEmail,
        lastSeenAt: now,
      })
      .where(eq(resourceAlertEvents.id, alertId))
      .run();

    return {
      id: alertId,
      host_id: existing.hostId,
      status: nextStatus,
      acknowledged_at: now,
      acknowledged_by: actorEmail,
    };
  }

  resolveAlert(userId: string, alertId: number) {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(resourceAlertEvents)
      .where(
        and(
          eq(resourceAlertEvents.id, alertId),
          eq(resourceAlertEvents.userId, userId),
        ),
      )
      .get();
    if (!existing) return null;

    const now = new Date().toISOString();
    db.update(resourceAlertEvents)
      .set({
        status: "resolved",
        resolvedAt: now,
        lastSeenAt: now,
      })
      .where(eq(resourceAlertEvents.id, alertId))
      .run();

    return {
      id: alertId,
      host_id: existing.hostId,
      status: "resolved",
      resolved_at: now,
    };
  }

  buildFleetOverview(userId: string) {
    this.checkOfflineAgentsAndDispatch(userId);
    const { db } = getDatabase();
    const userHosts = db
      .select()
      .from(hosts)
      .where(eq(hosts.userId, userId))
      .all()
      .sort((a, b) => a.name.localeCompare(b.name));

    const activeAlerts = db
      .select({
        hostId: resourceAlertEvents.hostId,
        severity: resourceAlertEvents.severity,
      })
      .from(resourceAlertEvents)
      .where(
        and(
          eq(resourceAlertEvents.userId, userId),
          eq(resourceAlertEvents.status, "active"),
        ),
      )
      .all();

    const alertCountByHost = new Map<string, number>();
    for (const row of activeAlerts) {
      alertCountByHost.set(row.hostId, (alertCountByHost.get(row.hostId) ?? 0) + 1);
    }

    const cpuValues: number[] = [];
    const memoryValues: number[] = [];
    const diskValues: number[] = [];
    let onlineCount = 0;

    const devices = userHosts.map((host) => {
      const online = isAgentOnline(host.agentLastSeenAt);
      if (online) onlineCount += 1;

      const latest = db
        .select({
          collectedAt: hostMonitoringSamples.collectedAt,
          metrics: hostMonitoringSamples.metrics,
        })
        .from(hostMonitoringSamples)
        .where(
          and(
            eq(hostMonitoringSamples.userId, userId),
            eq(hostMonitoringSamples.hostId, host.id),
          ),
        )
        .orderBy(desc(hostMonitoringSamples.collectedAt))
        .limit(1)
        .get();

      const raw = (latest?.metrics ?? null) as Record<string, unknown> | null;
      let cpuPercent: number | null = null;
      let memoryPercent: number | null = null;
      let diskPercent: number | null = null;
      let load1m: number | null = null;

      if (raw) {
        if (typeof raw.cpu_percent === "number" && Number.isFinite(raw.cpu_percent)) {
          cpuPercent = Math.round(raw.cpu_percent * 10) / 10;
          cpuValues.push(cpuPercent);
        }
        const memTotal = Number(raw.memory_total_bytes);
        const memAvail = Number(raw.memory_available_bytes);
        if (Number.isFinite(memTotal) && memTotal > 0 && Number.isFinite(memAvail)) {
          memoryPercent = Math.round(((memTotal - memAvail) / memTotal) * 1000) / 10;
          memoryValues.push(memoryPercent);
        }
        const diskTotal = Number(raw.disk_total_bytes);
        const diskUsed = Number(raw.disk_used_bytes);
        if (Number.isFinite(diskTotal) && diskTotal > 0 && Number.isFinite(diskUsed)) {
          diskPercent = Math.round((diskUsed / diskTotal) * 1000) / 10;
          diskValues.push(diskPercent);
        }
        if (typeof raw.load_1m === "number" && Number.isFinite(raw.load_1m)) {
          load1m = Math.round(raw.load_1m * 100) / 100;
        }
      }

      return {
        id: host.id,
        name: host.name,
        hostname: host.hostname,
        connection_type: host.connectionType,
        folder_id: host.folderId ?? null,
        tags: Array.isArray(host.tags) ? host.tags : [],
        agent_online: online,
        agent_last_seen_at: host.agentLastSeenAt ?? null,
        agent_version: host.agentVersion ?? null,
        active_alerts: alertCountByHost.get(host.id) ?? 0,
        collected_at: latest?.collectedAt ?? null,
        metrics: raw
          ? {
              cpu_percent: cpuPercent,
              memory_percent: memoryPercent,
              disk_percent: diskPercent,
              load_1m: load1m,
              os: typeof raw.os === "string" ? raw.os : null,
              uptime_seconds:
                typeof raw.uptime_seconds === "number" && Number.isFinite(raw.uptime_seconds)
                  ? raw.uptime_seconds
                  : null,
            }
          : null,
      };
    });

    const avg = (arr: number[]) =>
      arr.length > 0
        ? Math.round((arr.reduce((sum, n) => sum + n, 0) / arr.length) * 10) / 10
        : null;

    return {
      summary: {
        total: devices.length,
        online: onlineCount,
        offline: devices.length - onlineCount,
        active_alerts: activeAlerts.length,
        avg_cpu: avg(cpuValues),
        avg_memory: avg(memoryValues),
        avg_disk: avg(diskValues),
      },
      devices,
    };
  }

  buildDashboardUpdatePayload(userId: string) {
    this.checkOfflineAgentsAndDispatch(userId);
    const { db } = getDatabase();
    const jobs = db
      .select({ id: remoteJobs.id, status: remoteJobs.status })
      .from(remoteJobs)
      .where(eq(remoteJobs.userId, userId))
      .orderBy(desc(remoteJobs.startedAt))
      .limit(25)
      .all();

    const alerts = db
      .select({
        id: resourceAlertEvents.id,
        host_id: resourceAlertEvents.hostId,
        key: resourceAlertEvents.alertKey,
        message: resourceAlertEvents.message,
        status: resourceAlertEvents.status,
      })
      .from(resourceAlertEvents)
      .where(eq(resourceAlertEvents.userId, userId))
      .orderBy(desc(resourceAlertEvents.lastSeenAt))
      .limit(50)
      .all();

    const userHosts = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(eq(hosts.userId, userId))
      .all();

    const services = userHosts.map((h) => {
      const latest = db
        .select({ services: hostMonitoringSamples.services })
        .from(hostMonitoringSamples)
        .where(and(eq(hostMonitoringSamples.userId, userId), eq(hostMonitoringSamples.hostId, h.id)))
        .orderBy(desc(hostMonitoringSamples.collectedAt))
        .limit(1)
        .get();
      return {
        host_id: h.id,
        services: latest?.services ?? [],
      };
    });

    return { jobs, alerts, services };
  }

  async collectExtendedProcesses(host: RuntimeHostConfig) {
    const res = await this.runMonitoringCommand(host, EXTENDED_PROCESSES_COMMAND, 10_000);
    if (res.exitCode !== 0) {
      throw new Error(res.output || `process list failed (exit ${res.exitCode})`);
    }
    return {
      collected_at: new Date().toISOString(),
      processes: parseExtendedProcessList(res.output),
    };
  }

  async collectSystemdUnits(host: RuntimeHostConfig) {
    const res = await this.runMonitoringCommand(host, SYSTEMD_ALL_LIST_COMMAND, 12_000);
    if (res.exitCode !== 0) {
      throw new Error(res.output || `systemd listing failed (exit ${res.exitCode})`);
    }
    return {
      collected_at: new Date().toISOString(),
      units: parseSystemdServices(res.output),
    };
  }

  async collectNginxInspection(host: RuntimeHostConfig): Promise<NginxInspection & { collected_at: string }> {
    const res = await this.runMonitoringCommand(host, NGINX_INSPECT_COMMAND, 12_000);
    return {
      collected_at: new Date().toISOString(),
      ...parseNginxInspection(res.output),
    };
  }

  async collectCoolifyInspection(host: RuntimeHostConfig): Promise<CoolifyInspection & { collected_at: string }> {
    const res = await this.runMonitoringCommand(host, COOLIFY_INSPECT_COMMAND, 12_000);
    return {
      collected_at: new Date().toISOString(),
      ...parseCoolifyInspection(res.output),
    };
  }
}
