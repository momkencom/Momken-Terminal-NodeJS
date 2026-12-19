import crypto from "node:crypto";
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
  UseGuards,
} from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import { getDatabase } from "../db";
import { hostFolders, hosts } from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { normalizeTags } from "../common/validation";
import {
  recordAuditEvent,
  serializeHostSummary,
} from "../terminal-engine/host-loader";

@Controller("api/v1")
@UseGuards(SessionAuthGuard)
export class HostsController {
  @Get("hosts")
  listHosts(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const rows = db
      .select()
      .from(hosts)
      .where(eq(hosts.userId, user.id))
      .all();
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows.map(serializeHostSummary);
  }

  @Put("hosts/:id/name")
  renameHost(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const nextName = String(body?.name ?? "").trim();
    if (nextName.length < 1 || nextName.length > 80) {
      throw new BadRequestException("Device name must be between 1 and 80 characters");
    }
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Device not found");

    db.update(hosts)
      .set({ name: nextName, updatedAt: new Date().toISOString() })
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .run();
    const updated = db.select().from(hosts).where(eq(hosts.id, id)).get()!;
    recordAuditEvent({
      userId: user.id,
      action: "host.renamed",
      resourceType: "host",
      resourceId: id,
      metadata: { previous_name: existing.name, name: nextName },
    });
    return serializeHostSummary(updated);
  }

  @Delete("hosts/:id")
  @HttpCode(200)
  deleteHost(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const existing = db
      .select({ id: hosts.id, name: hosts.name })
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Device not found");

    db.delete(hosts).where(and(eq(hosts.id, id), eq(hosts.userId, user.id))).run();
    recordAuditEvent({
      userId: user.id,
      action: "host.deleted",
      resourceType: "host",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted" };
  }

  @Get("host-folders")
  listHostFolders(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const rows = db
      .select()
      .from(hostFolders)
      .where(eq(hostFolders.userId, user.id))
      .all();
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      parent_id: row.parentId ?? null,
      created_at: row.createdAt,
    }));
  }

  @Post("host-folders")
  createHostFolder(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const name = String(body?.name ?? "").trim();
    if (name.length < 1 || name.length > 60) {
      throw new BadRequestException("Folder name must be between 1 and 60 characters");
    }
    const { db } = getDatabase();
    const existing = db
      .select({ id: hostFolders.id, name: hostFolders.name })
      .from(hostFolders)
      .where(eq(hostFolders.userId, user.id))
      .all();
    if (existing.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
      throw new BadRequestException("A folder with this name already exists");
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.insert(hostFolders)
      .values({
        id,
        userId: user.id,
        name,
        parentId: null,
        createdAt: now,
      })
      .run();
    recordAuditEvent({
      userId: user.id,
      action: "host_folder.created",
      resourceType: "host_folder",
      resourceId: id,
      metadata: { name },
    });
    return { id, name, parent_id: null, created_at: now };
  }

  @Put("host-folders/:id")
  renameHostFolder(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const name = String(body?.name ?? "").trim();
    if (name.length < 1 || name.length > 60) {
      throw new BadRequestException("Folder name must be between 1 and 60 characters");
    }
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(hostFolders)
      .where(and(eq(hostFolders.id, id), eq(hostFolders.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Folder not found");

    const siblings = db
      .select({ id: hostFolders.id, name: hostFolders.name })
      .from(hostFolders)
      .where(eq(hostFolders.userId, user.id))
      .all();
    if (
      siblings.some(
        (item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw new BadRequestException("A folder with this name already exists");
    }

    db.update(hostFolders)
      .set({ name })
      .where(and(eq(hostFolders.id, id), eq(hostFolders.userId, user.id)))
      .run();
    recordAuditEvent({
      userId: user.id,
      action: "host_folder.renamed",
      resourceType: "host_folder",
      resourceId: id,
      metadata: { previous_name: existing.name, name },
    });
    return { id, name, parent_id: existing.parentId ?? null, created_at: existing.createdAt };
  }

  @Delete("host-folders/:id")
  @HttpCode(200)
  deleteHostFolder(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const existing = db
      .select({ id: hostFolders.id, name: hostFolders.name })
      .from(hostFolders)
      .where(and(eq(hostFolders.id, id), eq(hostFolders.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Folder not found");

    db.update(hosts)
      .set({ folderId: null })
      .where(and(eq(hosts.folderId, id), eq(hosts.userId, user.id)))
      .run();
    db.delete(hostFolders)
      .where(and(eq(hostFolders.id, id), eq(hostFolders.userId, user.id)))
      .run();
    recordAuditEvent({
      userId: user.id,
      action: "host_folder.deleted",
      resourceType: "host_folder",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted" };
  }

  @Put("hosts/:id/organization")
  updateHostOrganization(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(hosts)
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Device not found");

    let nextFolderId = existing.folderId ?? null;
    if ("folder_id" in (body ?? {})) {
      const rawFolderId = body.folder_id;
      if (rawFolderId === null || rawFolderId === "" || rawFolderId === undefined) {
        nextFolderId = null;
      } else {
        const candidate = String(rawFolderId).trim();
        const foundFolder = db
          .select({ id: hostFolders.id })
          .from(hostFolders)
          .where(and(eq(hostFolders.id, candidate), eq(hostFolders.userId, user.id)))
          .get();
        if (!foundFolder) {
          throw new BadRequestException("Selected folder not found");
        }
        nextFolderId = foundFolder.id;
      }
    }

    const nextTags =
      "tags" in (body ?? {}) ? normalizeTags(body.tags) : Array.isArray(existing.tags) ? existing.tags : [];

    db.update(hosts)
      .set({
        folderId: nextFolderId,
        tags: nextTags,
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(hosts.id, id), eq(hosts.userId, user.id)))
      .run();

    const updated = db.select().from(hosts).where(eq(hosts.id, id)).get()!;
    recordAuditEvent({
      userId: user.id,
      action: "host.organization_updated",
      resourceType: "host",
      resourceId: id,
      metadata: {
        folder_id: nextFolderId,
        tags: nextTags,
      },
    });
    return serializeHostSummary(updated);
  }

  @Put("hosts/organization/batch")
  updateHostsOrganizationBatch(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const rawIds = Array.isArray(body?.host_ids) ? body.host_ids : [];
    const hostIds = Array.from(
      new Set(rawIds.map((item) => String(item ?? "").trim()).filter(Boolean)),
    );
    if (hostIds.length === 0) {
      throw new BadRequestException("Select at least one device in host_ids");
    }
    if (hostIds.length > 50) {
      throw new BadRequestException("At most 50 devices can be updated at once");
    }

    const { db } = getDatabase();
    let hasFolderUpdate = false;
    let nextFolderId: string | null = null;
    if ("folder_id" in (body ?? {})) {
      hasFolderUpdate = true;
      const rawFolderId = body.folder_id;
      if (rawFolderId === null || rawFolderId === "" || rawFolderId === undefined) {
        nextFolderId = null;
      } else {
        const candidate = String(rawFolderId).trim();
        const foundFolder = db
          .select({ id: hostFolders.id })
          .from(hostFolders)
          .where(and(eq(hostFolders.id, candidate), eq(hostFolders.userId, user.id)))
          .get();
        if (!foundFolder) {
          throw new BadRequestException("Selected folder not found");
        }
        nextFolderId = foundFolder.id;
      }
    }

    const tagsMode = String(body?.tags_mode ?? "add").trim();
    const hasTagsUpdate = "tags" in (body ?? {});
    const inputTags = hasTagsUpdate ? normalizeTags(body.tags) : [];
    const now = new Date().toISOString();

    const updatedHosts = [];
    for (const hostId of hostIds) {
      const existing = db
        .select()
        .from(hosts)
        .where(and(eq(hosts.id, hostId), eq(hosts.userId, user.id)))
        .get();
      if (!existing) {
        throw new NotFoundException(`Device not found: ${hostId}`);
      }
    }

    for (const hostId of hostIds) {
      const existing = db
        .select()
        .from(hosts)
        .where(and(eq(hosts.id, hostId), eq(hosts.userId, user.id)))
        .get()!;
      const existingTags = Array.isArray(existing.tags) ? existing.tags : [];
      let nextTags = existingTags;
      if (hasTagsUpdate) {
        if (tagsMode === "replace") {
          nextTags = inputTags;
        } else if (tagsMode === "remove") {
          const toRemove = new Set(inputTags);
          nextTags = existingTags.filter((tag) => !toRemove.has(tag));
        } else {
          nextTags = normalizeTags([...existingTags, ...inputTags]);
        }
      }

      db.update(hosts)
        .set({
          folderId: hasFolderUpdate ? nextFolderId : existing.folderId ?? null,
          tags: nextTags,
          updatedAt: now,
        })
        .where(and(eq(hosts.id, hostId), eq(hosts.userId, user.id)))
        .run();

      const updated = db.select().from(hosts).where(eq(hosts.id, hostId)).get()!;
      updatedHosts.push(serializeHostSummary(updated));
    }

    recordAuditEvent({
      userId: user.id,
      action: "host.organization_batch_updated",
      resourceType: "host",
      resourceId: hostIds[0],
      metadata: {
        count: updatedHosts.length,
        host_ids: hostIds,
        ...(hasFolderUpdate ? { folder_id: nextFolderId } : {}),
        ...(hasTagsUpdate ? { tags_mode: tagsMode, tags: inputTags } : {}),
      },
    });

    return { updated: updatedHosts.length, hosts: updatedHosts };
  }
}
