import posixPath from "node:path/posix";
import {
  BadGatewayException,
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import {
  CurrentUser,
  SessionAuthGuard,
  type AuthenticatedUser,
} from "../common/auth.guard";
import { normalizeRemotePath } from "../common/validation";
import { firstRow, getAsyncDb } from "../db";
import { isAgentOnline, recordAuditEvent } from "../terminal-engine/host-loader";
import { AgentOfflineError, AgentsService } from "./agents.service";

export const MAX_FILE_PREVIEW_BYTES = 512 * 1024;

export interface RemoteFileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  mode: string;
  mod_time: string | null;
}

export function normalizeRemoteFileEntries(
  basePath: string,
  rawEntries: unknown,
): RemoteFileEntry[] {
  if (!Array.isArray(rawEntries)) return [];
  const entries: RemoteFileEntry[] = [];
  for (const raw of rawEntries) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const name = String(rec.name ?? "").trim();
    if (!name || name === "." || name === ".." || name.includes("/") || name.includes("\0")) {
      continue;
    }
    const isDir = Boolean(
      rec.is_dir ?? rec.isDir ?? (rec.type === "dir" || rec.type === "directory"),
    );
    const sizeNum = Number(rec.size ?? 0);
    const size = Number.isFinite(sizeNum) && sizeNum >= 0 ? Math.floor(sizeNum) : 0;
    const mode = String(rec.mode ?? "").slice(0, 32);
    const modTimeRaw = rec.mod_time ?? rec.modTime ?? rec.mtime;
    const modTime = typeof modTimeRaw === "string" && modTimeRaw.trim() ? modTimeRaw.trim() : null;
    const entryPath =
      basePath === "." || basePath === ""
        ? name
        : posixPath.join(basePath, name);
    entries.push({
      name,
      path: entryPath,
      is_dir: isDir,
      size,
      mode,
      mod_time: modTime,
    });
  }
  entries.sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return entries.slice(0, 500);
}

export function parseFileReadPayload(
  remotePath: string,
  rawOutput: string,
): {
  path: string;
  content: string;
  sha256: string;
  size_bytes: number;
  is_binary: boolean;
} {
  const parsed = JSON.parse(rawOutput) as {
    content_base64?: string;
    sha256?: string;
  };
  const b64 = typeof parsed.content_base64 === "string" ? parsed.content_base64 : "";
  const buffer = Buffer.from(b64, "base64");
  const isBinary = buffer.includes(0);
  return {
    path: remotePath,
    content: isBinary ? "" : buffer.toString("utf8"),
    sha256: typeof parsed.sha256 === "string" ? parsed.sha256 : "",
    size_bytes: buffer.byteLength,
    is_binary: isBinary,
  };
}

@Controller("api/v1/hosts")
@UseGuards(SessionAuthGuard)
export class HostFilesController {
  constructor(private readonly agents: AgentsService) {}

  private async loadOwnedOnlineAgentHost(hostId: string, userId: string) {
    const { db, tables } = getAsyncDb();
    const host = firstRow(
      await db
        .select({
          id: tables.hosts.id,
          name: tables.hosts.name,
          connectionType: tables.hosts.connectionType,
          agentLastSeenAt: tables.hosts.agentLastSeenAt,
        })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, userId)))
        .limit(1),
    );
    if (!host) {
      throw new NotFoundException("Device not found");
    }
    if (host.connectionType !== "agent" || !isAgentOnline(host.agentLastSeenAt)) {
      throw new ServiceUnavailableException("Connector Agent is offline");
    }
    return host;
  }

  private safeNormalizePath(rawPath: string | undefined, allowRootDot: boolean): string {
    try {
      const normalized = normalizeRemotePath(rawPath ?? (allowRootDot ? "." : ""));
      if (!allowRootDot && (!normalized || normalized === ".")) {
        throw new Error("A file path is required");
      }
      if (Buffer.byteLength(normalized, "utf8") > 1024) {
        throw new Error("Remote path exceeds maximum length");
      }
      return normalized;
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Invalid remote path",
      );
    }
  }

  @Get(":id/files")
  async listFiles(
    @Param("id") hostId: string,
    @Query("path") rawPath: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const targetPath = this.safeNormalizePath(rawPath, true);
    const host = await this.loadOwnedOnlineAgentHost(hostId, user.id);

    let output: string;
    try {
      const res = await this.agents.runAgentTask(
        host.id,
        user.id,
        "fs_list",
        { path: targetPath },
        15_000,
      );
      output = res.output;
    } catch (err) {
      if (err instanceof AgentOfflineError) {
        throw new ServiceUnavailableException(err.message);
      }
      throw new BadGatewayException(
        err instanceof Error ? err.message : "Failed to list remote files",
      );
    }

    let entries: RemoteFileEntry[];
    try {
      entries = normalizeRemoteFileEntries(targetPath, JSON.parse(output));
    } catch {
      throw new BadGatewayException("Agent returned an invalid directory listing");
    }

    await recordAuditEvent({
      userId: user.id,
      action: "host.files_listed",
      resourceType: "host",
      resourceId: host.id,
      metadata: { path: targetPath, entry_count: entries.length },
    });

    return {
      path: targetPath,
      entries,
    };
  }

  @Get(":id/files/content")
  async readFilePreview(
    @Param("id") hostId: string,
    @Query("path") rawPath: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const targetPath = this.safeNormalizePath(rawPath, false);
    const host = await this.loadOwnedOnlineAgentHost(hostId, user.id);

    let output: string;
    try {
      const res = await this.agents.runAgentTask(
        host.id,
        user.id,
        "fs_read",
        { path: targetPath, max_bytes: MAX_FILE_PREVIEW_BYTES },
        15_000,
      );
      output = res.output;
    } catch (err) {
      if (err instanceof AgentOfflineError) {
        throw new ServiceUnavailableException(err.message);
      }
      throw new BadGatewayException(
        err instanceof Error ? err.message : "Failed to read remote file",
      );
    }

    let result: ReturnType<typeof parseFileReadPayload>;
    try {
      result = parseFileReadPayload(targetPath, output);
    } catch {
      throw new BadGatewayException("Agent returned an invalid file payload");
    }

    await recordAuditEvent({
      userId: user.id,
      action: "host.file_inspected",
      resourceType: "host",
      resourceId: host.id,
      metadata: {
        path: targetPath,
        size_bytes: result.size_bytes,
        sha256: result.sha256,
        is_binary: result.is_binary,
      },
    });

    return result;
  }
}
