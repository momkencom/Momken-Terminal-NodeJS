import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import posixPath from "node:path/posix";
import type { Request, Response } from "express";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDatabase } from "../db";
import { ephemeralDownloadLinks } from "../db/schema";
import {
  CurrentUser,
  requestOrigin,
  SessionAuthGuard,
  type AuthenticatedUser,
} from "../common/auth.guard";
import { sha256Hex } from "../common/crypto";
import { normalizeRemotePath } from "../common/validation";
import {
  loadOwnedHostConfig,
  recordAuditEvent,
  selectDeviceChannel,
} from "../terminal-engine/host-loader";
import { getSshManager } from "../terminal-engine/ssh-manager";
import { AgentsService, shouldFallbackToSSH } from "./agents.service";

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

function ephemeralDir(): string {
  return process.env.EPHEMERAL_DOWNLOAD_DIR?.trim() || path.join(os.tmpdir(), "momken-ephemeral-downloads");
}

function parseMultipartUpload(contentType: string, body: Buffer): { pathField: string; fileName: string; fileBuffer: Buffer } {
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) {
    throw new BadRequestException("Multipart boundary missing");
  }
  const boundary = `--${boundaryMatch[1] || boundaryMatch[2]}`;
  const raw = body.toString("latin1");
  const parts = raw.split(boundary).slice(1, -1);

  let pathField = "";
  let fileName = "upload.bin";
  let fileBuffer: Buffer | null = null;

  for (const part of parts) {
    const cleanPart = part.startsWith("\r\n") ? part.slice(2) : part;
    const headerEnd = cleanPart.indexOf("\r\n\r\n");
    if (headerEnd === -1) continue;
    const headersText = cleanPart.slice(0, headerEnd);
    let contentText = cleanPart.slice(headerEnd + 4);
    if (contentText.endsWith("\r\n")) contentText = contentText.slice(0, -2);

    const nameMatch = headersText.match(/name="([^"]+)"/i);
    const filenameMatch = headersText.match(/filename="([^"]*)"/i);
    const fieldName = nameMatch?.[1] ?? "";
    if (fieldName === "path") {
      pathField = Buffer.from(contentText, "latin1").toString("utf8").trim();
    } else if (fieldName === "file" || filenameMatch) {
      fileName = posixPath.basename(filenameMatch?.[1] || "upload.bin");
      fileBuffer = Buffer.from(contentText, "latin1");
    }
  }

  if (!fileBuffer) {
    throw new BadRequestException("Uploaded file field is required");
  }
  return { pathField, fileName, fileBuffer };
}

@Controller()
export class FilesController {
  private agents = new AgentsService();

  @Get("api/v1/hosts/:id/files")
  @UseGuards(SessionAuthGuard)
  async listFiles(
    @Param("id") id: string,
    @Query("path") remotePath = ".",
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }

    const channel = selectDeviceChannel(host);
    try {
      if (channel === "agent") {
        try {
          const { output } = await this.agents.runAgentTask(id, user.id, "fs_list", { path: remotePath || "." });
          const entries = JSON.parse(output);
          return { path: remotePath || ".", entries };
        } catch (err) {
          if (shouldFallbackToSSH(err) && host.connectionType === "hybrid") {
            return await getSshManager().listFiles(host, remotePath);
          }
          throw err;
        }
      }
      return await getSshManager().listFiles(host, remotePath);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Could not list files");
    }
  }

  @Get("api/v1/hosts/:id/files/edit")
  @UseGuards(SessionAuthGuard)
  async readTextFile(
    @Param("id") id: string,
    @Query("path") remotePath = "",
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    try {
      if (selectDeviceChannel(host) === "agent") {
        try {
          const { output } = await this.agents.runAgentTask(id, user.id, "fs_read", {
            path: remotePath,
            max_bytes: 2 * 1024 * 1024,
          });
          const parsed = JSON.parse(output) as { content_base64: string; sha256: string };
          return {
            content: Buffer.from(parsed.content_base64, "base64").toString("utf8"),
            version: parsed.sha256,
            max_bytes: 2 * 1024 * 1024,
          };
        } catch (err) {
          if (shouldFallbackToSSH(err) && host.connectionType === "hybrid") {
            const res = await getSshManager().readTextFile(host, remotePath);
            return { content: res.content, version: res.sha256, max_bytes: 2 * 1024 * 1024 };
          }
          throw err;
        }
      }
      const res = await getSshManager().readTextFile(host, remotePath);
      return { content: res.content, version: res.sha256, max_bytes: 2 * 1024 * 1024 };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Could not read file");
    }
  }

  @Put("api/v1/hosts/:id/files/edit")
  @UseGuards(SessionAuthGuard)
  async saveTextFile(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const remotePath = String(body?.path ?? "");
    const expectedHash = String(body?.version ?? body?.expected_sha256 ?? "");
    const content = String(body?.content ?? "");

    try {
      let result: { sha256: string; backupPath: string };
      if (selectDeviceChannel(host) === "agent") {
        try {
          const { output } = await this.agents.runAgentTask(id, user.id, "fs_write", {
            path: remotePath,
            content_base64: Buffer.from(content, "utf8").toString("base64"),
            expected_sha256: expectedHash,
            max_bytes: 2 * 1024 * 1024,
          });
          const parsed = JSON.parse(output) as { sha256: string; backup_path: string };
          result = { sha256: parsed.sha256, backupPath: parsed.backup_path };
        } catch (err) {
          if (shouldFallbackToSSH(err) && host.connectionType === "hybrid") {
            result = await getSshManager().saveTextFile(host, remotePath, expectedHash, content);
          } else {
            throw err;
          }
        }
      } else {
        result = await getSshManager().saveTextFile(host, remotePath, expectedHash, content);
      }

      recordAuditEvent({
        userId: user.id,
        action: "files.edited",
        resourceType: "host",
        resourceId: id,
        metadata: { path: remotePath, sha256: result.sha256, backup: result.backupPath },
      });
      return { version: result.sha256, backup: result.backupPath };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Could not save file");
    }
  }

  @Get("api/v1/hosts/:id/files/download")
  @UseGuards(SessionAuthGuard)
  async downloadFile(
    @Param("id") id: string,
    @Query("path") remotePath = "",
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    try {
      let data: Buffer;
      let fileName: string;
      if (selectDeviceChannel(host) === "agent") {
        try {
          const { output } = await this.agents.runAgentTask(id, user.id, "fs_download", {
            path: remotePath,
            max_bytes: MAX_UPLOAD_BYTES,
          }, 5 * 60_000);
          const parsed = JSON.parse(output) as { content_base64: string };
          data = Buffer.from(parsed.content_base64, "base64");
          fileName = posixPath.basename(normalizeRemotePath(remotePath));
        } catch (err) {
          if (shouldFallbackToSSH(err) && host.connectionType === "hybrid") {
            const out = await getSshManager().downloadFile(host, remotePath);
            data = out.data;
            fileName = out.fileName;
          } else {
            throw err;
          }
        }
      } else {
        const out = await getSshManager().downloadFile(host, remotePath);
        data = out.data;
        fileName = out.fileName;
      }

      const safeFileName = fileName.replace(/[^A-Za-z0-9._-]/g, "_");
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${safeFileName}"`);
      res.send(data);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Could not download file");
    }
  }

  @Post("api/v1/hosts/:id/files/upload")
  @UseGuards(SessionAuthGuard)
  async uploadFile(
    @Param("id") id: string,
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const ct = String(req.headers["content-type"] ?? "");
    const rawBody = await new Promise<Buffer>((resolve, reject) => {
      if (Buffer.isBuffer(req.body)) {
        resolve(req.body);
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      req.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_UPLOAD_BYTES + 1024 * 1024) {
          reject(new BadRequestException("Upload exceeds 200 MiB limit"));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });

    const { pathField, fileName, fileBuffer } = parseMultipartUpload(ct, rawBody);
    const destPath = pathField ? posixPath.join(pathField, fileName) : fileName;

    try {
      if (selectDeviceChannel(host) === "agent") {
        try {
          await this.agents.runAgentTask(id, user.id, "fs_upload", {
            path: destPath,
            content_base64: fileBuffer.toString("base64"),
            max_bytes: MAX_UPLOAD_BYTES,
          }, 5 * 60_000);
        } catch (err) {
          if (shouldFallbackToSSH(err) && host.connectionType === "hybrid") {
            await getSshManager().uploadFile(host, destPath, fileBuffer);
          } else {
            throw err;
          }
        }
      } else {
        await getSshManager().uploadFile(host, destPath, fileBuffer);
      }

      recordAuditEvent({
        userId: user.id,
        action: "files.uploaded",
        resourceType: "host",
        resourceId: id,
        metadata: { path: destPath, bytes: fileBuffer.length },
      });
      return { path: destPath, bytes: fileBuffer.length };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Upload failed");
    }
  }

  @Post("api/v1/hosts/:id/files/mkdir")
  @UseGuards(SessionAuthGuard)
  async makeDirectory(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const remotePath = String(body?.path ?? "");
    try {
      await getSshManager().makeDirectory(host, remotePath);
      return { status: "created", path: remotePath };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Could not create folder");
    }
  }

  @Post("api/v1/hosts/:id/files/rename")
  @UseGuards(SessionAuthGuard)
  async renameFile(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const fromPath = String(body?.from ?? "");
    const toPath = String(body?.to ?? "");
    try {
      await getSshManager().renameFile(host, fromPath, toPath);
      return { status: "renamed", from: fromPath, to: toPath };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Could not rename entry");
    }
  }

  @Delete("api/v1/hosts/:id/files")
  @UseGuards(SessionAuthGuard)
  @HttpCode(200)
  async deleteFile(
    @Param("id") id: string,
    @Query("path") remotePath = "",
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    try {
      await getSshManager().deleteFile(host, remotePath);
      return { status: "deleted", path: remotePath };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Could not delete entry");
    }
  }

  @Post("api/v1/hosts/:id/files/share-link")
  @UseGuards(SessionAuthGuard)
  async createShareLink(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, id);
    } catch {
      throw new NotFoundException("Device not found");
    }
    const remotePath = String(body?.path ?? "").trim();
    const ttlMinutes = Math.min(Math.max(Number(body?.expires_minutes ?? 30), 1), 1440);
    if (!remotePath) throw new BadRequestException("path is required");

    const { data, fileName } = await getSshManager()
      .downloadFile(host, remotePath)
      .catch((err) => {
        throw new BadRequestException(err instanceof Error ? err.message : "Could not prepare share link");
      });

    const token = crypto.randomBytes(24).toString("base64url");
    const tokenHash = sha256Hex(token);
    const dir = ephemeralDir();
    fs.mkdirSync(dir, { recursive: true });
    const storedPath = path.join(dir, `${tokenHash}.bin`);
    fs.writeFileSync(storedPath, data, { mode: 0o600 });

    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);
    const { db } = getDatabase();
    db.insert(ephemeralDownloadLinks)
      .values({
        tokenHash,
        userId: user.id,
        hostId: id,
        filePath: storedPath,
        fileName,
        fileSize: data.length,
        createdAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
      })
      .run();

    const origin = process.env.MCP_PUBLIC_ORIGIN?.trim() || requestOrigin(req);
    return {
      url: `${origin.replace(/\/+$/, "")}/d/${token}`,
      expires_at: expiresAt.toISOString(),
      expires_in_seconds: ttlMinutes * 60,
      max_downloads: 1,
    };
  }

  @Get("d/:token")
  redeemShareLink(@Param("token") token: string, @Res() res: Response) {
    const tokenHash = sha256Hex(token);
    const { db, sqlite } = getDatabase();
    const now = new Date().toISOString();

    const record = sqlite.transaction(() => {
      const row = db
        .select()
        .from(ephemeralDownloadLinks)
        .where(
          and(
            eq(ephemeralDownloadLinks.tokenHash, tokenHash),
            isNull(ephemeralDownloadLinks.redeemedAt),
            gt(ephemeralDownloadLinks.expiresAt, now),
          ),
        )
        .get();
      if (!row) return null;
      db.update(ephemeralDownloadLinks)
        .set({ redeemedAt: now })
        .where(
          and(
            eq(ephemeralDownloadLinks.tokenHash, tokenHash),
            isNull(ephemeralDownloadLinks.redeemedAt),
          ),
        )
        .run();
      return row;
    })();

    if (!record || !fs.existsSync(record.filePath)) {
      throw new NotFoundException("Download link is invalid, expired, or already redeemed");
    }

    const bytes = fs.readFileSync(record.filePath);
    try {
      fs.unlinkSync(record.filePath);
    } catch {
      // ignore cleanup error
    }
    const safeName = record.fileName.replace(/[^A-Za-z0-9._-]/g, "_");
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
    res.send(bytes);
  }
}
