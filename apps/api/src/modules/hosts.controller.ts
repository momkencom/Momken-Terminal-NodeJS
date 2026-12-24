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
import { firstRow, getAsyncDb } from "../db";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { normalizeTags } from "../common/validation";
import { recordAuditEvent, serializeHostSummary } from "../terminal-engine/host-loader";

@Controller("api/v1")
@UseGuards(SessionAuthGuard)
export class HostsController {
  @Get("hosts")
  async listHosts(@CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.hosts)
      .where(eq(tables.hosts.userId, user.id));
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows.map(serializeHostSummary);
  }

  @Put("hosts/:id/name")
  async renameHost(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const nextName = String(body?.name ?? "").trim();
    if (nextName.length < 1 || nextName.length > 80) {
      throw new BadRequestException("Device name must be between 1 and 80 characters");
    }
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Device not found");

    const updatedRows = await db
      .update(tables.hosts)
      .set({ name: nextName, updatedAt: new Date().toISOString() })
      .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
      .returning();
    const updated =
      updatedRows[0] ??
      firstRow(await db.select().from(tables.hosts).where(eq(tables.hosts.id, id)).limit(1))!;
    await recordAuditEvent({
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
  async deleteHost(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select({ id: tables.hosts.id, name: tables.hosts.name })
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Device not found");

    await db
      .delete(tables.hosts)
      .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)));
    await recordAuditEvent({
      userId: user.id,
      action: "host.deleted",
      resourceType: "host",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted" };
  }

  @Get("host-folders")
  async listHostFolders(@CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.hostFolders)
      .where(eq(tables.hostFolders.userId, user.id));
    rows.sort((a, b) => a.name.localeCompare(b.name));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      parent_id: row.parentId ?? null,
      created_at: row.createdAt,
    }));
  }

  @Post("host-folders")
  async createHostFolder(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const name = String(body?.name ?? "").trim();
    if (name.length < 1 || name.length > 60) {
      throw new BadRequestException("Folder name must be between 1 and 60 characters");
    }
    const { db, tables } = getAsyncDb();
    const existing = await db
      .select({ id: tables.hostFolders.id, name: tables.hostFolders.name })
      .from(tables.hostFolders)
      .where(eq(tables.hostFolders.userId, user.id));
    if (existing.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
      throw new BadRequestException("A folder with this name already exists");
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.insert(tables.hostFolders).values({
      id,
      userId: user.id,
      name,
      parentId: null,
      createdAt: now,
    });
    await recordAuditEvent({
      userId: user.id,
      action: "host_folder.created",
      resourceType: "host_folder",
      resourceId: id,
      metadata: { name },
    });
    return { id, name, parent_id: null, created_at: now };
  }

  @Put("host-folders/:id")
  async renameHostFolder(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const name = String(body?.name ?? "").trim();
    if (name.length < 1 || name.length > 60) {
      throw new BadRequestException("Folder name must be between 1 and 60 characters");
    }
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.hostFolders)
        .where(and(eq(tables.hostFolders.id, id), eq(tables.hostFolders.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Folder not found");

    const siblings = await db
      .select({ id: tables.hostFolders.id, name: tables.hostFolders.name })
      .from(tables.hostFolders)
      .where(eq(tables.hostFolders.userId, user.id));
    if (
      siblings.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())
    ) {
      throw new BadRequestException("A folder with this name already exists");
    }

    await db
      .update(tables.hostFolders)
      .set({ name })
      .where(and(eq(tables.hostFolders.id, id), eq(tables.hostFolders.userId, user.id)));
    await recordAuditEvent({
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
  async deleteHostFolder(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select({ id: tables.hostFolders.id, name: tables.hostFolders.name })
        .from(tables.hostFolders)
        .where(and(eq(tables.hostFolders.id, id), eq(tables.hostFolders.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Folder not found");

    await db
      .update(tables.hosts)
      .set({ folderId: null })
      .where(and(eq(tables.hosts.folderId, id), eq(tables.hosts.userId, user.id)));
    await db
      .delete(tables.hostFolders)
      .where(and(eq(tables.hostFolders.id, id), eq(tables.hostFolders.userId, user.id)));
    await recordAuditEvent({
      userId: user.id,
      action: "host_folder.deleted",
      resourceType: "host_folder",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted" };
  }

  @Put("hosts/:id/organization")
  async updateHostOrganization(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.hosts)
        .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Device not found");

    let nextFolderId = existing.folderId ?? null;
    if ("folder_id" in (body ?? {})) {
      const rawFolderId = body.folder_id;
      if (rawFolderId === null || rawFolderId === "" || rawFolderId === undefined) {
        nextFolderId = null;
      } else {
        const candidate = String(rawFolderId).trim();
        const foundFolder = firstRow(
          await db
            .select({ id: tables.hostFolders.id })
            .from(tables.hostFolders)
            .where(
              and(eq(tables.hostFolders.id, candidate), eq(tables.hostFolders.userId, user.id)),
            )
            .limit(1),
        );
        if (!foundFolder) {
          throw new BadRequestException("Selected folder not found");
        }
        nextFolderId = foundFolder.id;
      }
    }

    const nextTags =
      "tags" in (body ?? {})
        ? normalizeTags(body.tags)
        : Array.isArray(existing.tags)
          ? existing.tags
          : [];

    const updatedRows = await db
      .update(tables.hosts)
      .set({
        folderId: nextFolderId,
        tags: nextTags,
        updatedAt: new Date().toISOString(),
      })
      .where(and(eq(tables.hosts.id, id), eq(tables.hosts.userId, user.id)))
      .returning();

    const updated =
      updatedRows[0] ??
      firstRow(await db.select().from(tables.hosts).where(eq(tables.hosts.id, id)).limit(1))!;
    await recordAuditEvent({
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
  async updateHostsOrganizationBatch(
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

    const { db, tables } = getAsyncDb();
    let hasFolderUpdate = false;
    let nextFolderId: string | null = null;
    if ("folder_id" in (body ?? {})) {
      hasFolderUpdate = true;
      const rawFolderId = body.folder_id;
      if (rawFolderId === null || rawFolderId === "" || rawFolderId === undefined) {
        nextFolderId = null;
      } else {
        const candidate = String(rawFolderId).trim();
        const foundFolder = firstRow(
          await db
            .select({ id: tables.hostFolders.id })
            .from(tables.hostFolders)
            .where(
              and(eq(tables.hostFolders.id, candidate), eq(tables.hostFolders.userId, user.id)),
            )
            .limit(1),
        );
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

    const updatedHosts = await db.transaction(async (tx) => {
      for (const hostId of hostIds) {
        const existing = firstRow(
          await tx
            .select()
            .from(tables.hosts)
            .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, user.id)))
            .limit(1),
        );
        if (!existing) {
          throw new NotFoundException(`Device not found: ${hostId}`);
        }
      }

      const results = [];
      for (const hostId of hostIds) {
        const existing = firstRow(
          await tx
            .select()
            .from(tables.hosts)
            .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, user.id)))
            .limit(1),
        )!;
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

        const updatedRows = await tx
          .update(tables.hosts)
          .set({
            folderId: hasFolderUpdate ? nextFolderId : existing.folderId ?? null,
            tags: nextTags,
            updatedAt: now,
          })
          .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, user.id)))
          .returning();

        const updated =
          updatedRows[0] ??
          firstRow(await tx.select().from(tables.hosts).where(eq(tables.hosts.id, hostId)).limit(1))!;
        results.push(serializeHostSummary(updated));
      }
      return results;
    });

    await recordAuditEvent({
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

  @Post("hosts/delete/batch")
  @HttpCode(200)
  async deleteHostsBatch(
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
      throw new BadRequestException("At most 50 devices can be deleted at once");
    }

    const { db, tables } = getAsyncDb();
    const deletedHosts = await db.transaction(async (tx) => {
      const found: Array<{ id: string; name: string }> = [];
      for (const hostId of hostIds) {
        const existing = firstRow(
          await tx
            .select({ id: tables.hosts.id, name: tables.hosts.name })
            .from(tables.hosts)
            .where(and(eq(tables.hosts.id, hostId), eq(tables.hosts.userId, user.id)))
            .limit(1),
        );
        if (!existing) {
          throw new NotFoundException(`Device not found: ${hostId}`);
        }
        found.push(existing);
      }

      for (const host of found) {
        await tx
          .delete(tables.hosts)
          .where(and(eq(tables.hosts.id, host.id), eq(tables.hosts.userId, user.id)));
      }
      return found;
    });

    await recordAuditEvent({
      userId: user.id,
      action: "host.batch_deleted",
      resourceType: "host",
      resourceId: deletedHosts[0].id,
      metadata: {
        count: deletedHosts.length,
        host_ids: deletedHosts.map((host) => host.id),
        names: deletedHosts.map((host) => host.name).slice(0, 20),
      },
    });

    return {
      deleted: deletedHosts.length,
      host_ids: deletedHosts.map((host) => host.id),
    };
  }
}
