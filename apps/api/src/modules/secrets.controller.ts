import crypto from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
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
import { and, desc, eq } from "drizzle-orm";
import { firstRow, getAsyncDb, isUniqueConstraintError } from "../db";
import type { secrets as secretsTable } from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { decryptSecret, encryptSecret, getEncryptionKey } from "../common/secretbox";
import {
  SUPPORTED_SECRET_ENVIRONMENTS,
  SUPPORTED_SECRET_SCOPES,
  SUPPORTED_SECRET_TYPES,
  validateSecretEnvironmentVariables,
} from "../common/validation";
import { recordAuditEvent } from "../terminal-engine/host-loader";

function serializeSecret(row: typeof secretsTable.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    type: row.type,
    scope: row.scope,
    scope_ref: row.scopeRef,
    environment: row.environment,
    version: row.version,
    has_value: true,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export async function resolveJobSecretBindings(
  userId: string,
  hostId: string,
  environment: string,
  secretRefs: Record<string, string> | undefined,
): Promise<{ env: Record<string, string>; secretIds: string[] }> {
  validateSecretEnvironmentVariables(environment, secretRefs);
  if (!secretRefs || Object.keys(secretRefs).length === 0) {
    return { env: {}, secretIds: [] };
  }
  const { db, tables } = getAsyncDb();
  const encKey = getEncryptionKey();
  const resolved: Record<string, string> = {};
  const secretIds: string[] = [];

  for (const [envVar, ref] of Object.entries(secretRefs)) {
    const secretId = ref.replace("vault://secrets/", "");
    const row = firstRow(
      await db
        .select()
        .from(tables.secrets)
        .where(and(eq(tables.secrets.id, secretId), eq(tables.secrets.userId, userId)))
        .limit(1),
    );
    if (!row) {
      throw new Error(`Referenced secret "${secretId}" not found`);
    }
    if (row.environment && row.environment !== environment) {
      throw new Error(`Secret "${row.name}" is scoped to environment "${row.environment}"`);
    }
    if (row.scope === "host" && row.scopeRef !== hostId) {
      throw new Error(`Secret "${row.name}" is scoped to a different device`);
    }
    resolved[envVar] = decryptSecret(encKey, row.valueCiphertext);
    secretIds.push(row.id);
  }
  return { env: resolved, secretIds: secretIds.sort() };
}

@Controller("api/v1/secrets")
@UseGuards(SessionAuthGuard)
export class SecretsController {
  @Get()
  async listSecrets(@CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const rows = await db
      .select()
      .from(tables.secrets)
      .where(eq(tables.secrets.userId, user.id))
      .orderBy(desc(tables.secrets.updatedAt));
    return rows.map(serializeSecret);
  }

  @Post()
  async createSecret(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const name = String(body?.name ?? "").trim();
    const description = String(body?.description ?? "").trim();
    const type = String(body?.type ?? "api_key").trim();
    const scope = String(body?.scope ?? "global").trim();
    let scopeRef = String(body?.scope_ref ?? "").trim();
    const environment = String(body?.environment ?? "").trim();
    const value = String(body?.value ?? "");

    if (!name || name.length > 120 || !/^[A-Za-z0-9._:/-]+$/.test(name)) {
      throw new BadRequestException("Secret name must be 1-120 alphanumeric/._:- characters");
    }
    if (!SUPPORTED_SECRET_TYPES.has(type)) {
      throw new BadRequestException("Unsupported secret type");
    }
    if (!SUPPORTED_SECRET_SCOPES.has(scope)) {
      throw new BadRequestException("Unsupported secret scope");
    }
    if (!SUPPORTED_SECRET_ENVIRONMENTS.has(environment)) {
      throw new BadRequestException("Unsupported environment");
    }
    if (!value || Buffer.byteLength(value, "utf8") > 32768) {
      throw new BadRequestException("Secret value is required and must be at most 32 KiB");
    }

    const { db, tables } = getAsyncDb();
    if (scope === "host") {
      if (!scopeRef) throw new BadRequestException("scope_ref is required for host-scoped secret");
      const host = firstRow(
        await db
          .select({ id: tables.hosts.id })
          .from(tables.hosts)
          .where(and(eq(tables.hosts.id, scopeRef), eq(tables.hosts.userId, user.id)))
          .limit(1),
      );
      if (!host) throw new BadRequestException("Selected host not found");
    } else if (scope === "global" || scope === "environment") {
      scopeRef = "";
    }

    const encKey = getEncryptionKey();
    const valueCiphertext = encryptSecret(encKey, value);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    let createdRow: typeof secretsTable.$inferSelect | undefined;
    try {
      const inserted = await db
        .insert(tables.secrets)
        .values({
          id,
          userId: user.id,
          name,
          description,
          type,
          scope,
          scopeRef,
          environment,
          valueCiphertext,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      createdRow = inserted[0];
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException("A secret with this name and scope already exists");
      }
      throw err;
    }

    const created =
      createdRow ??
      firstRow(await db.select().from(tables.secrets).where(eq(tables.secrets.id, id)).limit(1))!;
    await recordAuditEvent({
      userId: user.id,
      action: "secret.created",
      resourceType: "secret",
      resourceId: id,
      metadata: { name, type, scope, environment },
    });
    return serializeSecret(created);
  }

  @Put(":id")
  async updateSecret(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select()
        .from(tables.secrets)
        .where(and(eq(tables.secrets.id, id), eq(tables.secrets.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Secret not found");

    const name = body?.name !== undefined ? String(body.name).trim() : existing.name;
    const description =
      body?.description !== undefined ? String(body.description).trim() : existing.description;
    const type = body?.type !== undefined ? String(body.type).trim() : existing.type;
    const scope = body?.scope !== undefined ? String(body.scope).trim() : existing.scope;
    const scopeRef =
      body?.scope_ref !== undefined ? String(body.scope_ref).trim() : existing.scopeRef;
    const environment =
      body?.environment !== undefined ? String(body.environment).trim() : existing.environment;
    const newValue = body?.value !== undefined ? String(body.value) : "";

    if (!name || name.length > 120) throw new BadRequestException("Invalid secret name");
    if (!SUPPORTED_SECRET_TYPES.has(type)) throw new BadRequestException("Unsupported secret type");
    if (!SUPPORTED_SECRET_SCOPES.has(scope)) throw new BadRequestException("Unsupported secret scope");
    if (!SUPPORTED_SECRET_ENVIRONMENTS.has(environment)) {
      throw new BadRequestException("Unsupported environment");
    }

    let valueCiphertext = existing.valueCiphertext;
    let nextVersion = existing.version;
    if (newValue) {
      if (Buffer.byteLength(newValue, "utf8") > 32768) {
        throw new BadRequestException("Secret value exceeds 32 KiB");
      }
      valueCiphertext = encryptSecret(getEncryptionKey(), newValue);
      nextVersion += 1;
    }

    const now = new Date().toISOString();
    let updatedRow: typeof secretsTable.$inferSelect | undefined;
    try {
      const updatedRows = await db
        .update(tables.secrets)
        .set({
          name,
          description,
          type,
          scope,
          scopeRef: scope === "global" || scope === "environment" ? "" : scopeRef,
          environment,
          valueCiphertext,
          version: nextVersion,
          updatedAt: now,
        })
        .where(and(eq(tables.secrets.id, id), eq(tables.secrets.userId, user.id)))
        .returning();
      updatedRow = updatedRows[0];
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictException("Secret name/scope conflicts with an existing secret");
      }
      throw err;
    }

    const updated =
      updatedRow ??
      firstRow(await db.select().from(tables.secrets).where(eq(tables.secrets.id, id)).limit(1))!;
    await recordAuditEvent({
      userId: user.id,
      action: "secret.updated",
      resourceType: "secret",
      resourceId: id,
      metadata: { name, version: nextVersion, rotated: Boolean(newValue) },
    });
    return serializeSecret(updated);
  }

  @Delete(":id")
  @HttpCode(200)
  async deleteSecret(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db, tables } = getAsyncDb();
    const existing = firstRow(
      await db
        .select({ id: tables.secrets.id, name: tables.secrets.name })
        .from(tables.secrets)
        .where(and(eq(tables.secrets.id, id), eq(tables.secrets.userId, user.id)))
        .limit(1),
    );
    if (!existing) throw new NotFoundException("Secret not found");

    await db
      .delete(tables.secrets)
      .where(and(eq(tables.secrets.id, id), eq(tables.secrets.userId, user.id)));
    await recordAuditEvent({
      userId: user.id,
      action: "secret.deleted",
      resourceType: "secret",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted" };
  }
}
