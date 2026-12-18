import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import posixPath from "node:path/posix";
import { EventEmitter } from "node:events";
import type { Readable } from "node:stream";
import ssh2, { type Client, type ClientChannel, type SFTPWrapper } from "ssh2";
import type { RuntimeHostConfig } from "./host-loader";
import { sshPublicKeyFingerprint } from "./keyvault";
import { isPathWithinRoots, normalizeRemotePath } from "../common/validation";

const MAX_EDITABLE_BYTES = 2 * 1024 * 1024; // 2 MiB
const MAX_TRANSFER_BYTES = 200 * 1024 * 1024; // 200 MiB
const MAX_COMMAND_OUTPUT_BYTES = 64 * 1024; // 64 KiB
const MAX_BUFFER_CHUNKS = 4096;

export interface RemoteFileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  mode: string;
  mod_time: string;
}

export interface TunnelConfigInput {
  type: "local" | "remote" | "dynamic";
  listen_host?: string;
  listen_port: number;
  target_host?: string;
  target_port?: number;
  allow_public_bind?: boolean;
}

export interface TunnelInfo {
  id: string;
  type: "local" | "remote" | "dynamic";
  listen_host: string;
  listen_port: number;
  target_host?: string;
  target_port?: number;
  allow_public_bind?: boolean;
  state: string;
  address: string;
  started_at: string;
}

interface ActiveTunnel {
  info: TunnelInfo;
  close: () => void;
}

export interface ActiveTerminalSession {
  id: string;
  hostId: string;
  userId: string;
  transportType: "ssh" | "agent";
  cols: number;
  rows: number;
  state: "active" | "closed" | "failed";
  emitter: EventEmitter;
  chunks: Array<{ seq: number; data: Buffer }>;
  nextSeq: number;
  writeInput: (data: Buffer) => void;
  resize: (cols: number, rows: number) => void;
  close: () => void;
  tunnels: Map<string, ActiveTunnel>;
  client?: Client;
}

function isLoopbackHost(host: string): boolean {
  const lower = host.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1";
}

function validateTunnelConfig(cfg: TunnelConfigInput): Required<Pick<TunnelConfigInput, "type" | "listen_host" | "listen_port">> & TunnelConfigInput {
  if (cfg.type !== "local" && cfg.type !== "remote" && cfg.type !== "dynamic") {
    throw new Error("tunnel type must be local, remote, or dynamic");
  }
  const listenPort = Number(cfg.listen_port);
  if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535) {
    throw new Error("listen_port must be between 1 and 65535");
  }
  const listenHost = (cfg.listen_host ?? "").trim() || "127.0.0.1";
  if ((cfg.type === "local" || cfg.type === "dynamic") && !isLoopbackHost(listenHost)) {
    throw new Error("local and SOCKS listeners must bind to loopback");
  }
  if (cfg.type === "remote" && !isLoopbackHost(listenHost) && !cfg.allow_public_bind) {
    throw new Error("non-loopback remote bind requires explicit allow_public_bind=true");
  }
  if (cfg.type !== "dynamic") {
    const targetHost = (cfg.target_host ?? "").trim();
    const targetPort = Number(cfg.target_port);
    if (!targetHost || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      throw new Error("target_host and target_port are required");
    }
    if (/[/\\\x00]/.test(targetHost)) {
      throw new Error("invalid target_host");
    }
  }
  return { ...cfg, listen_host: listenHost, listen_port: listenPort };
}

function verifyHostKey(host: RuntimeHostConfig, rawKey: Buffer): boolean {
  if (!host.trustedHostKeyBase64 && !host.trustedHostKeyFingerprint) {
    return false;
  }
  if (host.trustedHostKeyBase64) {
    const expected = Buffer.from(host.trustedHostKeyBase64, "base64");
    if (expected.length === rawKey.length && crypto.timingSafeEqual(expected, rawKey)) {
      return true;
    }
  }
  if (host.trustedHostKeyFingerprint) {
    return sshPublicKeyFingerprint(rawKey) === host.trustedHostKeyFingerprint;
  }
  return false;
}

function buildConnectConfig(
  host: RuntimeHostConfig,
  opts: { allowProbe?: boolean; onProbedKey?: (key: Buffer) => void; sock?: Readable } = {},
): ssh2.ConnectConfig {
  const cfg: ssh2.ConnectConfig = {
    host: host.hostname,
    port: host.port,
    username: host.username,
    readyTimeout: 10_000,
    sock: opts.sock,
    hostVerifier: (key: Buffer) => {
      if (opts.allowProbe) {
        opts.onProbedKey?.(Buffer.from(key));
        return true;
      }
      return verifyHostKey(host, key);
    },
  };

  if (host.authType === "password") {
    cfg.password = host.credential;
  } else if (host.authType === "private_key" || host.authType === "vault_key") {
    cfg.privateKey = host.credential;
  }

  return cfg;
}

export class SshManager {
  private sessions = new Map<string, ActiveTerminalSession>();

  private async connectSingle(
    host: RuntimeHostConfig,
    sock?: Readable,
  ): Promise<Client> {
    return new Promise((resolve, reject) => {
      const client = new ssh2.Client();
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          client.end();
          reject(new Error(`SSH connection timed out connecting to ${host.name}`));
        }
      }, 12_000);

      client.once("ready", () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(client);
        }
      });

      client.once("error", (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          if (!host.trustedHostKeyBase64 && !host.trustedHostKeyFingerprint) {
            reject(
              new Error(
                `SSH host key for "${host.name}" is not trusted yet. Probe and trust the host key before connecting.`,
              ),
            );
          } else {
            reject(err);
          }
        }
      });

      client.connect(buildConnectConfig(host, { sock }));
    });
  }

  async connectWithChain(host: RuntimeHostConfig): Promise<{ client: Client; close: () => void }> {
    const chain = [...(host.jumpChain ?? []), host];
    const clients: Client[] = [];

    const closeAll = () => {
      for (let i = clients.length - 1; i >= 0; i--) {
        try {
          clients[i].end();
        } catch {
          // ignore
        }
      }
    };

    try {
      let currentSock: Readable | undefined;
      for (let i = 0; i < chain.length; i++) {
        const hop = chain[i];
        if (!hop.trustedHostKeyBase64 && !hop.trustedHostKeyFingerprint) {
          throw new Error(
            `SSH host key for "${hop.name}" is not trusted yet. Probe and trust its host key first.`,
          );
        }
        const client = await this.connectSingle(hop, currentSock);
        clients.push(client);
        if (i < chain.length - 1) {
          const nextHop = chain[i + 1];
          currentSock = await new Promise<ClientChannel>((resolve, reject) => {
            client.forwardOut("127.0.0.1", 0, nextHop.hostname, nextHop.port, (err, stream) => {
              if (err) reject(err);
              else resolve(stream);
            });
          });
        }
      }
      return { client: clients[clients.length - 1], close: closeAll };
    } catch (err) {
      closeAll();
      throw err;
    }
  }

  async probeHostKey(host: RuntimeHostConfig): Promise<{
    algorithm: string;
    fingerprint: string;
    public_key: string;
    status: "trusted" | "untrusted" | "changed";
  }> {
    const chain = host.jumpChain ?? [];
    const jumpClients: Client[] = [];
    const closeJumps = () => {
      for (let i = jumpClients.length - 1; i >= 0; i--) {
        try {
          jumpClients[i].end();
        } catch {
          // ignore
        }
      }
    };

    try {
      let sock: Readable | undefined;
      for (let i = 0; i < chain.length; i++) {
        const hop = chain[i];
        const jc = await this.connectSingle(hop, sock);
        jumpClients.push(jc);
        const target = i < chain.length - 1 ? chain[i + 1] : host;
        sock = await new Promise<ClientChannel>((resolve, reject) => {
          jc.forwardOut("127.0.0.1", 0, target.hostname, target.port, (err, stream) => {
            if (err) reject(err);
            else resolve(stream);
          });
        });
      }

      const rawKey = await new Promise<Buffer>((resolve, reject) => {
        const probeClient = new ssh2.Client();
        let capturedKey: Buffer | null = null;
        let done = false;
        const finish = (err?: Error) => {
          if (done) return;
          done = true;
          try {
            probeClient.end();
          } catch {
            // ignore
          }
          if (capturedKey) {
            resolve(capturedKey);
          } else {
            reject(err ?? new Error("could not retrieve SSH host key"));
          }
        };

        probeClient.once("ready", () => finish());
        probeClient.once("error", (err) => finish(err));

        probeClient.connect({
          host: host.hostname,
          port: host.port,
          username: host.username || "probe",
          readyTimeout: 8_000,
          sock,
          hostVerifier: (key: Buffer) => {
            capturedKey = Buffer.from(key);
            // Reject handshake right after capturing the presented host key if probing
            return false;
          },
        });
      });

      const parsed = ssh2.utils.parseKey(
        `${this.readWireAlgorithm(rawKey)} ${rawKey.toString("base64")}`,
      );
      const algorithm =
        !Array.isArray(parsed) && !(parsed instanceof Error)
          ? parsed.type
          : this.readWireAlgorithm(rawKey);
      const fingerprint = sshPublicKeyFingerprint(rawKey);
      const publicKeyB64 = rawKey.toString("base64");

      let status: "trusted" | "untrusted" | "changed" = "untrusted";
      if (host.trustedHostKeyBase64) {
        status =
          host.trustedHostKeyBase64 === publicKeyB64 ? "trusted" : "changed";
      }

      return { algorithm, fingerprint, public_key: publicKeyB64, status };
    } finally {
      closeJumps();
    }
  }

  private readWireAlgorithm(wire: Buffer): string {
    if (wire.length < 4) return "ssh-unknown";
    const len = wire.readUInt32BE(0);
    if (4 + len > wire.length) return "ssh-unknown";
    return wire.subarray(4, 4 + len).toString("utf8");
  }

  async diagnose(host: RuntimeHostConfig): Promise<{
    ok: boolean;
    dns: string;
    tcp: string;
    host_key: string;
    auth: string;
    latency_ms: number;
    message: string;
  }> {
    const start = Date.now();
    if (host.connectionType === "agent") {
      return {
        ok: host.agentOnline,
        dns: "n/a",
        tcp: host.agentOnline ? "outbound_agent" : "offline",
        host_key: "agent_bearer",
        auth: host.agentOnline ? "verified" : "disconnected",
        latency_ms: Date.now() - start,
        message: host.agentOnline
          ? "Outbound agent heartbeat active"
          : "Outbound agent offline",
      };
    }

    let dnsStatus = "ok";
    if (!net.isIP(host.hostname)) {
      try {
        await dns.lookup(host.hostname);
      } catch {
        dnsStatus = "failed";
        return {
          ok: false,
          dns: dnsStatus,
          tcp: "skipped",
          host_key: "skipped",
          auth: "skipped",
          latency_ms: Date.now() - start,
          message: `DNS resolution failed for ${host.hostname}`,
        };
      }
    }

    if (!host.jumpChain?.length) {
      const tcpOk = await new Promise<boolean>((resolve) => {
        const sock = net.createConnection({ host: host.hostname, port: host.port });
        sock.setTimeout(5000);
        sock.once("connect", () => {
          sock.destroy();
          resolve(true);
        });
        sock.once("error", () => {
          sock.destroy();
          resolve(false);
        });
        sock.once("timeout", () => {
          sock.destroy();
          resolve(false);
        });
      });
      if (!tcpOk) {
        return {
          ok: false,
          dns: dnsStatus,
          tcp: "failed",
          host_key: "skipped",
          auth: "skipped",
          latency_ms: Date.now() - start,
          message: `TCP connection failed to ${host.hostname}:${host.port}`,
        };
      }
    }

    if (!host.trustedHostKeyBase64 && !host.trustedHostKeyFingerprint) {
      return {
        ok: false,
        dns: dnsStatus,
        tcp: "ok",
        host_key: "untrusted",
        auth: "skipped",
        latency_ms: Date.now() - start,
        message: "Host key is not trusted yet",
      };
    }

    try {
      const { close } = await this.connectWithChain(host);
      close();
      return {
        ok: true,
        dns: dnsStatus,
        tcp: "ok",
        host_key: "trusted",
        auth: "ok",
        latency_ms: Date.now() - start,
        message: "SSH connectivity, pinned host key, and authentication succeeded",
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "SSH connection failed";
      const keyFailed = msg.toLowerCase().includes("host key") || msg.toLowerCase().includes("handshake");
      return {
        ok: false,
        dns: dnsStatus,
        tcp: "ok",
        host_key: keyFailed ? "mismatch" : "trusted",
        auth: keyFailed ? "skipped" : "failed",
        latency_ms: Date.now() - start,
        message: msg,
      };
    }
  }

  async runCommand(
    host: RuntimeHostConfig,
    command: string,
    timeoutMs = 15_000,
    env: Record<string, string> = {},
  ): Promise<{ output: string; exitCode: number; truncated: boolean }> {
    if (!command || Buffer.byteLength(command, "utf8") > 16384 || command.includes("\0")) {
      throw new Error("command must be non-empty and at most 16 KiB");
    }
    const boundedTimeout = Math.min(Math.max(timeoutMs, 1000), 60_000);
    const { client, close } = await this.connectWithChain(host);
    try {
      return await new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let truncated = false;
        let exitCode = 0;
        let finished = false;

        const timer = setTimeout(() => {
          if (!finished) {
            finished = true;
            reject(new Error(`command timed out after ${Math.round(boundedTimeout / 1000)}s`));
          }
        }, boundedTimeout);

        const wrappedCommand = this.prefixEnvCommand(command, env);
        client.exec(wrappedCommand, (err, stream) => {
          if (err) {
            clearTimeout(timer);
            finished = true;
            reject(err);
            return;
          }
          const appendChunk = (chunk: Buffer) => {
            if (total >= MAX_COMMAND_OUTPUT_BYTES) {
              truncated = true;
              return;
            }
            const remaining = MAX_COMMAND_OUTPUT_BYTES - total;
            if (chunk.length > remaining) {
              chunks.push(chunk.subarray(0, remaining));
              total += remaining;
              truncated = true;
            } else {
              chunks.push(chunk);
              total += chunk.length;
            }
          };

          stream.on("data", appendChunk);
          stream.stderr.on("data", appendChunk);
          stream.on("exit", (code) => {
            exitCode = typeof code === "number" ? code : 0;
          });
          stream.on("close", () => {
            clearTimeout(timer);
            if (!finished) {
              finished = true;
              resolve({
                output: Buffer.concat(chunks).toString("utf8"),
                exitCode,
                truncated,
              });
            }
          });
        });
      });
    } finally {
      close();
    }
  }

  private prefixEnvCommand(command: string, env: Record<string, string>): string {
    const entries = Object.entries(env);
    if (entries.length === 0) return command;
    const exports = entries
      .map(([k, v]) => `export ${k}='${v.replaceAll("'", "'\\''")}'`)
      .join("; ");
    return `${exports}; ${command}`;
  }

  async openSftp(host: RuntimeHostConfig): Promise<{ sftp: SFTPWrapper; close: () => void }> {
    const { client, close } = await this.connectWithChain(host);
    try {
      const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
        client.sftp((err, wrapper) => {
          if (err) reject(err);
          else resolve(wrapper);
        });
      });
      return { sftp, close };
    } catch (err) {
      close();
      throw err;
    }
  }

  private validateAndCleanPath(remotePath: string, allowedRoots?: string[]): string {
    const clean = normalizeRemotePath(remotePath);
    if (allowedRoots) {
      if (!isPathWithinRoots(clean, allowedRoots)) {
        throw new Error("MCP token is not allowed to access this path");
      }
    }
    return clean;
  }

  async listFiles(
    host: RuntimeHostConfig,
    remotePath: string,
    allowedRoots?: string[],
  ): Promise<{ path: string; entries: RemoteFileEntry[] }> {
    const clean = this.validateAndCleanPath(remotePath || ".", allowedRoots);
    const { sftp, close } = await this.openSftp(host);
    try {
      const resolvedPath =
        clean === "."
          ? await new Promise<string>((resolve, reject) => {
              sftp.realpath(".", (err, abs) => (err ? reject(err) : resolve(abs)));
            })
          : clean;
      if (allowedRoots && !isPathWithinRoots(resolvedPath, allowedRoots)) {
        throw new Error("MCP token is not allowed to access this path");
      }
      const list = await new Promise<ssh2.FileEntryWithStats[]>((resolve, reject) => {
        sftp.readdir(resolvedPath, (err, items) => (err ? reject(err) : resolve(items)));
      });
      const entries: RemoteFileEntry[] = list
        .filter((item) => item.filename !== "." && item.filename !== "..")
        .map((item) => ({
          name: item.filename,
          path: posixPath.join(resolvedPath, item.filename),
          is_dir: (item.attrs.mode & 0o170000) === 0o040000,
          size: item.attrs.size,
          mode: (item.attrs.mode & 0o777).toString(8).padStart(4, "0"),
          mod_time: new Date((item.attrs.mtime ?? 0) * 1000).toISOString(),
        }))
        .sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name));
      return { path: resolvedPath, entries };
    } finally {
      close();
    }
  }

  async readTextFile(
    host: RuntimeHostConfig,
    remotePath: string,
    allowedRoots?: string[],
  ): Promise<{ content: string; sha256: string }> {
    const clean = this.validateAndCleanPath(remotePath, allowedRoots);
    if (clean === "." || clean === "/") {
      throw new Error("a file path is required");
    }
    const { sftp, close } = await this.openSftp(host);
    try {
      const data = await this.readSftpBytes(sftp, clean, MAX_EDITABLE_BYTES);
      if (data.includes(0)) {
        throw new Error("binary files cannot be opened in the text editor");
      }
      const content = data.toString("utf8");
      const sha256 = crypto.createHash("sha256").update(data).digest("hex");
      return { content, sha256 };
    } finally {
      close();
    }
  }

  async saveTextFile(
    host: RuntimeHostConfig,
    remotePath: string,
    expectedHash: string,
    content: string,
    allowedRoots?: string[],
  ): Promise<{ sha256: string; backupPath: string }> {
    const clean = this.validateAndCleanPath(remotePath, allowedRoots);
    if (clean === "." || clean === "/") throw new Error("a file path is required");
    const newBuf = Buffer.from(content, "utf8");
    if (newBuf.length > MAX_EDITABLE_BYTES) {
      throw new Error("text file exceeds the 2 MiB editor limit");
    }
    if (!/^[a-f0-9]{64}$/i.test(expectedHash)) {
      throw new Error("a valid file version is required");
    }
    const { sftp, close } = await this.openSftp(host);
    try {
      const existing = await this.readSftpBytes(sftp, clean, MAX_EDITABLE_BYTES);
      const currentHash = crypto.createHash("sha256").update(existing).digest("hex");
      if (currentHash !== expectedHash) {
        throw new Error("file changed on the server; reload it before saving");
      }
      const dir = posixPath.dirname(clean);
      const base = posixPath.basename(clean);
      const backupDir = posixPath.join(dir, ".momken-backups");
      await new Promise<void>((resolve) => sftp.mkdir(backupDir, () => resolve()));
      const stamp = new Date().toISOString().replaceAll(":", "").replaceAll("-", "");
      const backupPath = posixPath.join(backupDir, `${base}.${stamp}.bak`);
      const tempPath = posixPath.join(dir, `.${base}.momken-${stamp}.tmp`);

      await this.writeSftpBytes(sftp, tempPath, newBuf);
      await new Promise<void>((resolve, reject) => {
        sftp.rename(clean, backupPath, (err) => (err ? reject(err) : resolve()));
      });
      await new Promise<void>((resolve, reject) => {
        sftp.rename(tempPath, clean, (err) => {
          if (err) {
            sftp.rename(backupPath, clean, () => reject(err));
          } else {
            resolve();
          }
        });
      });

      return {
        sha256: crypto.createHash("sha256").update(newBuf).digest("hex"),
        backupPath,
      };
    } finally {
      close();
    }
  }

  async downloadFile(
    host: RuntimeHostConfig,
    remotePath: string,
    allowedRoots?: string[],
  ): Promise<{ data: Buffer; fileName: string }> {
    const clean = this.validateAndCleanPath(remotePath, allowedRoots);
    if (clean === "." || clean === "/") throw new Error("a file path is required");
    const { sftp, close } = await this.openSftp(host);
    try {
      const data = await this.readSftpBytes(sftp, clean, MAX_TRANSFER_BYTES);
      return { data, fileName: posixPath.basename(clean) };
    } finally {
      close();
    }
  }

  async uploadFile(
    host: RuntimeHostConfig,
    remotePath: string,
    data: Buffer,
    allowedRoots?: string[],
  ): Promise<void> {
    const clean = this.validateAndCleanPath(remotePath, allowedRoots);
    if (clean === "." || clean === "/") throw new Error("a file path is required");
    if (data.length > MAX_TRANSFER_BYTES) {
      throw new Error("upload exceeds 200 MiB limit");
    }
    const { sftp, close } = await this.openSftp(host);
    try {
      const exists = await new Promise<boolean>((resolve) => {
        sftp.stat(clean, (err) => resolve(!err));
      });
      if (exists) {
        throw new Error("destination file already exists; existing files are never overwritten");
      }
      await this.writeSftpBytes(sftp, clean, data);
    } finally {
      close();
    }
  }

  async makeDirectory(
    host: RuntimeHostConfig,
    remotePath: string,
    allowedRoots?: string[],
  ): Promise<void> {
    const clean = this.validateAndCleanPath(remotePath, allowedRoots);
    const { sftp, close } = await this.openSftp(host);
    try {
      await new Promise<void>((resolve, reject) => {
        sftp.mkdir(clean, (err) => (err ? reject(err) : resolve()));
      });
    } finally {
      close();
    }
  }

  async renameFile(
    host: RuntimeHostConfig,
    fromPath: string,
    toPath: string,
    allowedRoots?: string[],
  ): Promise<void> {
    const cleanFrom = this.validateAndCleanPath(fromPath, allowedRoots);
    const cleanTo = this.validateAndCleanPath(toPath, allowedRoots);
    const { sftp, close } = await this.openSftp(host);
    try {
      const exists = await new Promise<boolean>((resolve) => {
        sftp.stat(cleanTo, (err) => resolve(!err));
      });
      if (exists) throw new Error("destination already exists");
      await new Promise<void>((resolve, reject) => {
        sftp.rename(cleanFrom, cleanTo, (err) => (err ? reject(err) : resolve()));
      });
    } finally {
      close();
    }
  }

  async deleteFile(
    host: RuntimeHostConfig,
    remotePath: string,
    allowedRoots?: string[],
  ): Promise<void> {
    const clean = this.validateAndCleanPath(remotePath, allowedRoots);
    const { sftp, close } = await this.openSftp(host);
    try {
      const st = await new Promise<ssh2.Stats>((resolve, reject) => {
        sftp.stat(clean, (err, stats) => (err ? reject(err) : resolve(stats)));
      });
      if (st.isDirectory()) {
        await new Promise<void>((resolve, reject) => {
          sftp.rmdir(clean, (err) => (err ? reject(err) : resolve()));
        });
      } else {
        await new Promise<void>((resolve, reject) => {
          sftp.unlink(clean, (err) => (err ? reject(err) : resolve()));
        });
      }
    } finally {
      close();
    }
  }

  async installAuthorizedKey(
    host: RuntimeHostConfig,
    publicKeyLine: string,
  ): Promise<{ installed: boolean; backupPath: string }> {
    const trimmed = publicKeyLine.trim();
    const { sftp, close } = await this.openSftp(host);
    try {
      const home = await new Promise<string>((resolve, reject) => {
        sftp.realpath(".", (err, abs) => (err ? reject(err) : resolve(abs)));
      });
      const sshDir = posixPath.join(home, ".ssh");
      await new Promise<void>((resolve) => sftp.mkdir(sshDir, { mode: 0o700 }, () => resolve()));
      const authKeysPath = posixPath.join(sshDir, "authorized_keys");
      let current = "";
      try {
        current = (await this.readSftpBytes(sftp, authKeysPath, 512 * 1024)).toString("utf8");
      } catch {
        current = "";
      }
      const lines = current
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.includes(trimmed)) {
        return { installed: false, backupPath: "" };
      }
      let backupPath = "";
      if (current.length > 0) {
        const stamp = new Date().toISOString().replaceAll(":", "").replaceAll("-", "");
        backupPath = `${authKeysPath}.${stamp}.bak`;
        await this.writeSftpBytes(sftp, backupPath, Buffer.from(current, "utf8"), 0o600);
      }
      const nextContent = [...lines, trimmed].join("\n") + "\n";
      await this.writeSftpBytes(sftp, authKeysPath, Buffer.from(nextContent, "utf8"), 0o600);
      return { installed: true, backupPath };
    } finally {
      close();
    }
  }

  private async readSftpBytes(sftp: SFTPWrapper, filePath: string, maxBytes: number): Promise<Buffer> {
    const stats = await new Promise<ssh2.Stats>((resolve, reject) => {
      sftp.stat(filePath, (err, st) => (err ? reject(err) : resolve(st)));
    });
    if (stats.size > maxBytes) {
      throw new Error(`file exceeds maximum limit of ${maxBytes} bytes`);
    }
    return new Promise<Buffer>((resolve, reject) => {
      const stream = sftp.createReadStream(filePath);
      const chunks: Buffer[] = [];
      let total = 0;
      stream.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          stream.destroy(new Error(`file exceeds maximum limit of ${maxBytes} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      stream.on("error", reject);
      stream.on("end", () => resolve(Buffer.concat(chunks)));
    });
  }

  private async writeSftpBytes(
    sftp: SFTPWrapper,
    filePath: string,
    data: Buffer,
    mode = 0o644,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const stream = sftp.createWriteStream(filePath, { mode });
      stream.on("error", reject);
      stream.on("close", () => resolve());
      stream.end(data);
    });
  }

  async startTerminalSession(
    sessionId: string,
    host: RuntimeHostConfig,
    cols: number,
    rows: number,
    onClosed?: () => void,
  ): Promise<ActiveTerminalSession> {
    const { client, close } = await this.connectWithChain(host);
    try {
      const stream = await new Promise<ClientChannel>((resolve, reject) => {
        client.shell(
          { term: "xterm-256color", cols, rows },
          (err, shellStream) => {
            if (err) reject(err);
            else resolve(shellStream);
          },
        );
      });

      const session: ActiveTerminalSession = {
        id: sessionId,
        hostId: host.id,
        userId: host.userId,
        transportType: "ssh",
        cols,
        rows,
        state: "active",
        emitter: new EventEmitter(),
        chunks: [],
        nextSeq: 1,
        tunnels: new Map(),
        client,
        writeInput: (data: Buffer) => {
          stream.write(data);
        },
        resize: (c: number, r: number) => {
          session.cols = c;
          session.rows = r;
          stream.setWindow(r, c, r * 16, c * 8);
        },
        close: () => {
          if (session.state === "closed") return;
          session.state = "closed";
          for (const t of session.tunnels.values()) t.close();
          session.tunnels.clear();
          try {
            stream.end();
          } catch {
            // ignore
          }
          close();
          session.emitter.emit("closed");
          this.sessions.delete(sessionId);
        },
      };

      const pushOutput = (chunk: Buffer) => {
        const entry = { seq: session.nextSeq++, data: Buffer.from(chunk) };
        session.chunks.push(entry);
        if (session.chunks.length > MAX_BUFFER_CHUNKS) {
          session.chunks.shift();
        }
        session.emitter.emit("data", entry);
      };

      stream.on("data", pushOutput);
      stream.stderr.on("data", pushOutput);
      stream.on("close", () => {
        session.close();
        onClosed?.();
      });

      this.sessions.set(sessionId, session);
      return session;
    } catch (err) {
      close();
      throw err;
    }
  }

  registerAgentSession(
    sessionId: string,
    hostId: string,
    userId: string,
    cols: number,
    rows: number,
    onInput: (data: Buffer) => void,
    onResize: (cols: number, rows: number) => void,
    onClose: () => void,
  ): ActiveTerminalSession {
    const session: ActiveTerminalSession = {
      id: sessionId,
      hostId,
      userId,
      transportType: "agent",
      cols,
      rows,
      state: "active",
      emitter: new EventEmitter(),
      chunks: [],
      nextSeq: 1,
      tunnels: new Map(),
      writeInput: onInput,
      resize: (c, r) => {
        session.cols = c;
        session.rows = r;
        onResize(c, r);
      },
      close: () => {
        if (session.state === "closed") return;
        session.state = "closed";
        for (const t of session.tunnels.values()) t.close();
        session.tunnels.clear();
        onClose();
        session.emitter.emit("closed");
        this.sessions.delete(sessionId);
      },
    };
    this.sessions.set(sessionId, session);
    return session;
  }

  pushAgentOutput(sessionId: string, chunk: Buffer): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const entry = { seq: session.nextSeq++, data: chunk };
    session.chunks.push(entry);
    if (session.chunks.length > MAX_BUFFER_CHUNKS) session.chunks.shift();
    session.emitter.emit("data", entry);
  }

  getSession(sessionId: string): ActiveTerminalSession | undefined {
    return this.sessions.get(sessionId);
  }

  readOutputSince(
    session: ActiveTerminalSession,
    cursor: number,
    maxBytes = 65536,
  ): { output: string; cursor: number } {
    const pieces: Buffer[] = [];
    let nextCursor = cursor;
    let total = 0;
    for (const chunk of session.chunks) {
      if (chunk.seq <= cursor) continue;
      if (total + chunk.data.length > maxBytes && pieces.length > 0) break;
      pieces.push(chunk.data);
      total += chunk.data.length;
      nextCursor = chunk.seq;
    }
    return { output: Buffer.concat(pieces).toString("utf8"), cursor: nextCursor };
  }

  async addTunnel(sessionId: string, rawCfg: TunnelConfigInput): Promise<TunnelInfo> {
    const session = this.sessions.get(sessionId);
    if (!session || session.state !== "active" || !session.client) {
      throw new Error("active SSH terminal session required for tunnels");
    }
    if (session.tunnels.size >= 16) {
      throw new Error("maximum of 16 tunnels per SSH session reached");
    }
    const cfg = validateTunnelConfig(rawCfg);
    const id = `tun-${crypto.randomBytes(6).toString("hex")}`;
    const sshClient = session.client;

    if (cfg.type === "local") {
      const server = net.createServer((localSock) => {
        sshClient.forwardOut(
          localSock.remoteAddress || "127.0.0.1",
          localSock.remotePort || 0,
          cfg.target_host!,
          cfg.target_port!,
          (err, channel) => {
            if (err) {
              localSock.destroy();
              return;
            }
            localSock.pipe(channel).pipe(localSock);
            localSock.on("error", () => channel.close());
            channel.on("error", () => localSock.destroy());
          },
        );
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(cfg.listen_port, cfg.listen_host, () => resolve());
      });
      const addr = server.address() as net.AddressInfo;
      const info: TunnelInfo = {
        id,
        type: "local",
        listen_host: cfg.listen_host,
        listen_port: addr.port,
        target_host: cfg.target_host,
        target_port: cfg.target_port,
        state: "active",
        address: `${addr.address}:${addr.port}`,
        started_at: new Date().toISOString(),
      };
      session.tunnels.set(id, { info, close: () => server.close() });
      return info;
    }

    if (cfg.type === "remote") {
      await new Promise<void>((resolve, reject) => {
        sshClient.forwardIn(cfg.listen_host, cfg.listen_port, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      const onConn = (
        details: { destIP: string; destPort: number },
        accept: () => ClientChannel,
        reject: () => void,
      ) => {
        if (details.destPort !== cfg.listen_port) {
          reject();
          return;
        }
        const channel = accept();
        const localSock = net.createConnection({
          host: cfg.target_host!,
          port: cfg.target_port!,
        });
        localSock.on("error", () => channel.close());
        channel.on("error", () => localSock.destroy());
        localSock.pipe(channel).pipe(localSock);
      };
      sshClient.on("tcp connection", onConn);
      const info: TunnelInfo = {
        id,
        type: "remote",
        listen_host: cfg.listen_host,
        listen_port: cfg.listen_port,
        target_host: cfg.target_host,
        target_port: cfg.target_port,
        allow_public_bind: Boolean(cfg.allow_public_bind),
        state: "active",
        address: `${cfg.listen_host}:${cfg.listen_port}`,
        started_at: new Date().toISOString(),
      };
      session.tunnels.set(id, {
        info,
        close: () => {
          sshClient.off("tcp connection", onConn);
          sshClient.unforwardIn(cfg.listen_host, cfg.listen_port, () => {});
        },
      });
      return info;
    }

    // Dynamic SOCKS5 listener
    const socksServer = net.createServer((sock) => {
      sock.once("data", (greeting: Buffer) => {
        if (greeting.length < 3 || greeting[0] !== 5) {
          sock.destroy();
          return;
        }
        sock.write(Buffer.from([5, 0]));
        sock.once("data", (reqBuf: Buffer) => {
          if (reqBuf.length < 7 || reqBuf[0] !== 5 || reqBuf[1] !== 1) {
            sock.end(Buffer.from([5, 7, 0, 1, 0, 0, 0, 0, 0, 0]));
            return;
          }
          let destHost = "";
          let offset = 4;
          const atyp = reqBuf[3];
          if (atyp === 1 && reqBuf.length >= 10) {
            destHost = `${reqBuf[4]}.${reqBuf[5]}.${reqBuf[6]}.${reqBuf[7]}`;
            offset = 8;
          } else if (atyp === 3) {
            const len = reqBuf[4];
            destHost = reqBuf.subarray(5, 5 + len).toString("utf8");
            offset = 5 + len;
          } else {
            sock.end(Buffer.from([5, 8, 0, 1, 0, 0, 0, 0, 0, 0]));
            return;
          }
          const destPort = reqBuf.readUInt16BE(offset);
          sshClient.forwardOut("127.0.0.1", 0, destHost, destPort, (err, channel) => {
            if (err) {
              sock.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]));
              return;
            }
            sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
            sock.pipe(channel).pipe(sock);
          });
        });
      });
    });
    await new Promise<void>((resolve, reject) => {
      socksServer.once("error", reject);
      socksServer.listen(cfg.listen_port, cfg.listen_host, () => resolve());
    });
    const addr = socksServer.address() as net.AddressInfo;
    const info: TunnelInfo = {
      id,
      type: "dynamic",
      listen_host: cfg.listen_host,
      listen_port: addr.port,
      state: "active",
      address: `${addr.address}:${addr.port}`,
      started_at: new Date().toISOString(),
    };
    session.tunnels.set(id, { info, close: () => socksServer.close() });
    return info;
  }

  listTunnels(sessionId: string): TunnelInfo[] {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    return Array.from(session.tunnels.values()).map((t) => t.info);
  }

  closeTunnel(sessionId: string, tunnelId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    const tunnel = session.tunnels.get(tunnelId);
    if (!tunnel) return false;
    tunnel.close();
    session.tunnels.delete(tunnelId);
    return true;
  }
}

const globalForSsh = globalThis as typeof globalThis & {
  __momkenSshManager?: SshManager;
};

export function getSshManager(): SshManager {
  if (!globalForSsh.__momkenSshManager) {
    globalForSsh.__momkenSshManager = new SshManager();
  }
  return globalForSsh.__momkenSshManager;
}
