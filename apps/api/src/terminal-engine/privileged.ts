import {
  createPrivateKey,
  createPublicKey,
  createHash,
  randomBytes,
  randomUUID,
  sign as signEd25519,
  type KeyObject,
} from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { ServiceUnavailableException } from "@nestjs/common";

type PrivilegedOperation = {
  mutating: true;
  approvalRequired: true;
};

type SignRequestInput = {
  userId: string;
  deviceId: string;
  deviceKeyId: string;
  actorId: string;
  operation: string;
  argumentsObj: Record<string, unknown>;
  approvalId: string;
  policyVersion: number;
};

type Signer = {
  keyId: string;
  publicKeyRaw: Buffer;
  signRequest(input: SignRequestInput): { request_id: string; key_id: string; envelope: Record<string, unknown> & { signature: string } };
};

export const PRIVILEGED_OPERATIONS: Record<string, PrivilegedOperation> = {
  "agent.config.update": { mutating: true, approvalRequired: true },
};

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

export function argumentsDigestHex(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonicalize(value)), "utf8").digest("hex");
}

export function validatePrivilegedArguments(
  operation: string,
  value: unknown,
): Record<string, unknown> {
  if (!PRIVILEGED_OPERATIONS[operation]) throw new Error("Unsupported privileged operation");
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Arguments must be an object");
  }

  const args = value as Record<string, unknown>;
  if (Object.keys(args).some((key) => key !== "field" && key !== "value")) {
    throw new Error("Unknown privileged argument");
  }
  const field = args.field;
  const rawValue = args.value;
  if (field !== "server_url" && field !== "api_url") {
    throw new Error("Unsupported agent configuration field");
  }
  if (typeof rawValue !== "string" || rawValue.length > 2048) {
    throw new Error("Agent URL must be a string of at most 2048 characters");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawValue);
  } catch {
    throw new Error("Agent URL must be an absolute HTTPS URL");
  }
  if (
    parsed.protocol !== "https:" ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.hash
  ) {
    throw new Error("Agent URL must use HTTPS and cannot contain credentials or a fragment");
  }

  return { field, value: parsed.toString() };
}

let cachedSigner: Signer | undefined;

export function getPrivilegedSigner(): Signer {
  if (cachedSigner) return cachedSigner;

  const keyId = process.env.PRIVILEGED_SIGNING_KEY_ID?.trim() ?? "";
  const keyPath = process.env.PRIVILEGED_SIGNING_PRIVATE_KEY_FILE?.trim() ?? "";
  if (!keyId || !keyPath) {
    throw new ServiceUnavailableException("Privileged signing is not configured");
  }

  try {
    const metadata = statSync(keyPath);
    if (!metadata.isFile() || (metadata.mode & 0o077) !== 0) {
      throw new Error("Signing key file permissions are too broad");
    }

    const privateKey: KeyObject = createPrivateKey(readFileSync(keyPath));
    if (privateKey.asymmetricKeyType !== "ed25519") {
      throw new Error("Signing key must be Ed25519");
    }

    const publicKey = createPublicKey(privateKey);
    const spki = publicKey.export({ format: "der", type: "spki" });
    const publicKeyRaw = Buffer.from(spki).subarray(-32);
    if (publicKeyRaw.length !== 32) throw new Error("Invalid Ed25519 public key");

    cachedSigner = {
      keyId,
      publicKeyRaw,
      signRequest(input) {
        if (!PRIVILEGED_OPERATIONS[input.operation]) {
          throw new ServiceUnavailableException("Privileged operation is not supported");
        }
        const issuedAt = new Date();
        const expiresAt = new Date(issuedAt.getTime() + 90_000);
        const unsigned = {
          key_id: keyId,
          request_id: randomUUID(),
          nonce: randomBytes(32).toString("base64url"),
          user_id: input.userId,
          device_id: input.deviceId,
          device_key_id: input.deviceKeyId,
          actor_id: input.actorId,
          operation: input.operation,
          arguments: canonicalize(input.argumentsObj),
          arguments_sha256: argumentsDigestHex(input.argumentsObj),
          approval_id: input.approvalId,
          policy_version: input.policyVersion,
          issued_at: issuedAt.toISOString(),
          expires_at: expiresAt.toISOString(),
        };
        const signature = signEd25519(
          null,
          Buffer.from(JSON.stringify(unsigned), "utf8"),
          privateKey,
        ).toString("base64url");
        return { request_id: unsigned.request_id, key_id: keyId, envelope: { ...unsigned, signature } };
      },
    };
    return cachedSigner;
  } catch (error) {
    if (error instanceof ServiceUnavailableException) throw error;
    throw new ServiceUnavailableException("Privileged signing key is unavailable or invalid");
  }
}
