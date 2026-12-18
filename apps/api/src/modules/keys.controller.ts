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
  UseGuards,
} from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { getDatabase } from "../db";
import { hosts, sshKeys } from "../db/schema";
import { CurrentUser, SessionAuthGuard, type AuthenticatedUser } from "../common/auth.guard";
import { encryptSecret, getEncryptionKey } from "../common/secretbox";
import { loadOwnedHostConfig, recordAuditEvent } from "../terminal-engine/host-loader";
import { generateEd25519Keypair, importPrivateKey } from "../terminal-engine/keyvault";
import { getSshManager } from "../terminal-engine/ssh-manager";

@Controller("api/v1")
@UseGuards(SessionAuthGuard)
export class KeysController {
  @Get("keys")
  listKeys(@CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    return db
      .select({
        id: sshKeys.id,
        name: sshKeys.name,
        key_type: sshKeys.keyType,
        public_key: sshKeys.publicKey,
        fingerprint: sshKeys.fingerprint,
        created_at: sshKeys.createdAt,
      })
      .from(sshKeys)
      .where(eq(sshKeys.userId, user.id))
      .orderBy(desc(sshKeys.createdAt))
      .all();
  }

  @Post("keys")
  createKey(
    @Body() body: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const name = String(body?.name ?? "").trim();
    const rawPrivateKey = body?.private_key ? String(body.private_key) : "";
    const passphrase = body?.passphrase ? String(body.passphrase) : undefined;

    let generated;
    try {
      generated = rawPrivateKey
        ? importPrivateKey(name, rawPrivateKey, passphrase)
        : generateEd25519Keypair(name);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : "Invalid SSH key");
    }

    const encKey = getEncryptionKey();
    const sealed = encryptSecret(encKey, generated.privateKey);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const { db } = getDatabase();
    db.insert(sshKeys)
      .values({
        id,
        userId: user.id,
        name: generated.name,
        keyType: generated.keyType,
        publicKey: generated.publicKey,
        fingerprint: generated.fingerprint,
        privateKeyCiphertext: sealed,
        createdAt: now,
      })
      .run();

    recordAuditEvent({
      userId: user.id,
      action: "ssh_key.created",
      resourceType: "ssh_key",
      resourceId: id,
      metadata: { fingerprint: generated.fingerprint, key_type: generated.keyType },
    });

    const item = {
      id,
      name: generated.name,
      key_type: generated.keyType,
      public_key: generated.publicKey,
      fingerprint: generated.fingerprint,
      created_at: now,
    };

    return {
      key: item,
      private_key: rawPrivateKey ? undefined : generated.privateKey,
      warning: rawPrivateKey
        ? "Private key encrypted and stored in the account vault."
        : "Store this private key safely. It is shown only once; future vault connections decrypt the encrypted copy stored on the server.",
    };
  }

  @Delete("keys/:id")
  @HttpCode(200)
  deleteKey(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    const { db } = getDatabase();
    const inUse = db
      .select({ id: hosts.id })
      .from(hosts)
      .where(and(eq(hosts.sshKeyId, id), eq(hosts.userId, user.id)))
      .get();
    if (inUse) {
      throw new ConflictException(
        "SSH key is attached to a saved device; remove or update that device first",
      );
    }

    const existing = db
      .select({ id: sshKeys.id })
      .from(sshKeys)
      .where(and(eq(sshKeys.id, id), eq(sshKeys.userId, user.id)))
      .get();
    if (!existing) throw new NotFoundException("SSH key not found");

    db.delete(sshKeys).where(and(eq(sshKeys.id, id), eq(sshKeys.userId, user.id))).run();
    recordAuditEvent({
      userId: user.id,
      action: "ssh_key.deleted",
      resourceType: "ssh_key",
      resourceId: id,
    });
    return { status: "deleted" };
  }

  @Post("hosts/:id/keys/:keyID/install")
  @HttpCode(200)
  async installKey(
    @Param("id") hostId: string,
    @Param("keyID") keyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    let host;
    try {
      host = loadOwnedHostConfig(user.id, hostId);
    } catch {
      throw new NotFoundException("Device not found");
    }
    if (host.connectionType === "agent") {
      throw new BadRequestException("Cannot install SSH authorized_keys on an agent-only host");
    }
    const { db } = getDatabase();
    const keyRow = db
      .select()
      .from(sshKeys)
      .where(and(eq(sshKeys.id, keyId), eq(sshKeys.userId, user.id)))
      .get();
    if (!keyRow) throw new NotFoundException("SSH key not found");

    const result = await getSshManager()
      .installAuthorizedKey(host, keyRow.publicKey)
      .catch((err) => {
        throw new BadRequestException(
          err instanceof Error ? err.message : "Could not install SSH key",
        );
      });

    recordAuditEvent({
      userId: user.id,
      action: "ssh_key.installed",
      resourceType: "host",
      resourceId: hostId,
      metadata: {
        key_id: keyId,
        fingerprint: keyRow.fingerprint,
        installed: result.installed,
        backup_path: result.backupPath,
      },
    });

    return {
      installed: result.installed,
      already_installed: !result.installed,
      fingerprint: keyRow.fingerprint,
      backup_path: result.backupPath,
    };
  }
}
