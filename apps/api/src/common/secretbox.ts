import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const globalForSecretKey = globalThis as typeof globalThis & {
  __momkenEncryptionKey?: Buffer;
};

function decodeKeyMaterial(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  for (const encoding of ["base64", "base64url"] as const) {
    try {
      const buf = Buffer.from(trimmed, encoding);
      if (buf.length === 32) return buf;
    } catch {
      // try next encoding
    }
  }
  if (Buffer.byteLength(trimmed, "utf8") === 32) {
    return Buffer.from(trimmed, "utf8");
  }
  return crypto.createHash("sha256").update(trimmed, "utf8").digest();
}

export function getEncryptionKey(): Buffer {
  const fromEnv = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (fromEnv) {
    const decoded = decodeKeyMaterial(fromEnv);
    if (!decoded) {
      throw new Error(
        "CREDENTIAL_ENCRYPTION_KEY must be 32 bytes encoded as 64 hex chars or base64",
      );
    }
    return decoded;
  }

  if (globalForSecretKey.__momkenEncryptionKey) {
    return globalForSecretKey.__momkenEncryptionKey;
  }

  // Persist a random local key next to the SQLite file in development so credentials remain readable across restarts
  const keyFile = process.env.SQLITE_DB_PATH?.trim() === ":memory:"
    ? ""
    : path.join(path.dirname(process.env.SQLITE_DB_PATH?.trim() || "/tmp/momken-terminal.sqlite"), ".momken-credential.key");

  if (keyFile && fs.existsSync(keyFile)) {
    const existing = decodeKeyMaterial(fs.readFileSync(keyFile, "utf8"));
    if (existing) {
      globalForSecretKey.__momkenEncryptionKey = existing;
      return existing;
    }
  }

  const generated = crypto.randomBytes(32);
  if (keyFile) {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, generated.toString("hex"), { mode: 0o600 });
  }
  globalForSecretKey.__momkenEncryptionKey = generated;
  return generated;
}

export function encryptSecret(key: Buffer, plaintext: string): string {
  if (key.length !== 32) {
    throw new Error("encryption key must be 32 bytes");
  }
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Format matches Go AES-256-GCM: nonce (12 bytes) + ciphertext + tag (16 bytes), base64 unpadded
  return Buffer.concat([nonce, encrypted, tag]).toString("base64").replace(/=+$/, "");
}

export function decryptSecret(key: Buffer, encoded: string): string {
  if (key.length !== 32) {
    throw new Error("encryption key must be 32 bytes");
  }
  const padded = encoded + "=".repeat((4 - (encoded.length % 4)) % 4);
  const raw = Buffer.from(padded, "base64");
  if (raw.length < 12 + 16) {
    throw new Error("ciphertext is malformed");
  }
  const nonce = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ciphertext = raw.subarray(12, raw.length - 16);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
