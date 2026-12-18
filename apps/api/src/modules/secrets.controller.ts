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
import { getDatabase } from "../db";
import { hosts, secrets } from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { decryptSecret, encryptSecret, getEncryptionKey } from "../common/secretbox";
import {
  SUPPORTED_SECRET_ENVIRONMENTS,
  SUPPORTED_SECRET_SCOPES,
  SUPPORTED_SECRET_TYPES,
  validateSecretEnvironmentVariables,
} from "../common/validation";
import { recordAuditEvent } from "../terminal-engine/host-loader";

function serializeSecret(row: typeof secrets.$inferSelect) {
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

export function resolveJobSecretBindings(
  userId: string,
  hostId: string,
  environment: string,
  secretRefs: Record<string, string> | undefined,
): { env: Record<string, string>; secretIds: string[] } {
  validateSecretEnvironmentVariables(environment, secretRefs);
  if (!secretRefs || Object.keys(secretRefs).length === 0) {
    return { env: {}, secretIds: [] };
  }
  const { db } = getDatabase();
  const encKey = getEncryptionKey();
  const resolved: Record<string, string> = {};
  const secretIds: string[] = [];

  for (const [envVar, ref] of Object.entries(secretRefs)) {
    const secretId = ref.replace("vault://secrets/", "");
    const row = db
      .select()
      .from(secrets)
      .where(and(eq(secrets.id, secretId), eq(secrets.userId, userId)))
      .get();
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
  listSecrets(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    return db
      .select()
      .from(secrets)
      .where(eq(secrets.userId, user.id))
      .orderBy(desc(secrets.updatedAt))
      .all()
      .map(serializeSecret);
  }

  @Post()
  createSecret(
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

    const { db } = getDatabase();
    if (scope === "host") {
      if (!scopeRef) throw new BadRequestException("scope_ref is required for host-scoped secret");
      const host = db
        .select({ id: hosts.id })
        .from(hosts)
        .where(and(eq(hosts.id, scopeRef), eq(hosts.userId, user.id)))
        .get();
      if (!host) throw new BadRequestException("Selected host not found");
    } else if (scope === "global" || scope === "environment") {
      scopeRef = "";
    }

    const encKey = getEncryptionKey();
    const valueCiphertext = encryptSecret(encKey, value);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    try {
      db.insert(secrets)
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
        .run();
    } catch {
      throw new ConflictException("A secret with this name and scope already exists");
    }

    const created = db.select().from(secrets).where(eq(secrets.id, id)).get()!;
    recordAuditEvent({
      userId: user.id,
      action: "secret.created",
      resourceType: "secret",
      resourceId: id,
      metadata: { name, type, scope, environment },
    });
    return serializeSecret(created);
  }

  @Put(":id")
  updateSecret(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const { db } = getDatabase();
    const existing = db
      .select()
      .from(secrets)
      .where(and(eq(secrets.id, id), eq(secrets.userId, user.id)))
      .get();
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
    try {
      db.update(secrets)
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
        .where(and(eq(secrets.id, id), eq(secrets.userId, user.id)))
        .run();
    } catch {
      throw new ConflictException("Secret name/scope conflicts with an existing secret");
    }

    const updated = db.select().from(secrets).where(eq(secrets.id, id)).get()!;
    recordAuditEvent({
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
  deleteSecret(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const existing = db
      .select({ id: secrets.id, name: secrets.name })
      .from(secrets)
      .where(and(eq(secrets.id, id), eq(secrets.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("Secret not found");

    db.delete(secrets).where(and(eq(secrets.id, id), eq(secrets.userId, user.id))).run();
    recordAuditEvent({
      userId: user.id,
      action: "secret.deleted",
      resourceType: "secret",
      resourceId: id,
      metadata: { name: existing.name },
    });
    return { status: "deleted" };
  }
}
