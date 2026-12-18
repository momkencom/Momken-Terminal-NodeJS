import crypto from "node:crypto";
import fs from "node:fs";

export const PRIVILEGED_MAX_ARGUMENT_BYTES = 4096;
export const PRIVILEGED_ISSUED_ENVELOPE_TTL_SECONDS = 90;

export const PRIVILEGED_OPERATIONS: Record<string, { mutating: boolean }> = {
  "agent.status.inspect": { mutating: false },
  "agent.origin.validate": { mutating: false },
  "systemd.unit.restart": { mutating: true },
  "agent.config.update": { mutating: true },
};

function isValidOrigin(value: string): boolean {
  if (!value || value.length < 9 || value.length > 256 || value.trim() !== value || /\s/.test(value)) {
    return false;
  }
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      Boolean(u.hostname) &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      (u.pathname === "" || u.pathname === "/")
    );
  } catch {
    return false;
  }
}

export function validatePrivilegedArguments(
  operation: string,
  args: unknown,
): Record<string, unknown> {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new Error("invalid operation arguments");
  }
  const obj = args as Record<string, unknown>;
  const rawLen = Buffer.byteLength(JSON.stringify(obj), "utf8");
  if (rawLen === 0 || rawLen > PRIVILEGED_MAX_ARGUMENT_BYTES) {
    throw new Error("invalid operation arguments");
  }

  switch (operation) {
    case "agent.status.inspect":
    case "systemd.unit.restart": {
      const keys = Object.keys(obj);
      if (keys.length !== 1 || keys[0] !== "unit" || obj.unit !== "momken-terminal-agent.service") {
        throw new Error("invalid operation arguments");
      }
      return { unit: obj.unit };
    }
    case "agent.origin.validate": {
      const keys = Object.keys(obj);
      if (keys.length !== 1 || keys[0] !== "origin" || typeof obj.origin !== "string" || !isValidOrigin(obj.origin)) {
        throw new Error("invalid operation arguments");
      }
      return { origin: obj.origin };
    }
    case "agent.config.update": {
      const keys = Object.keys(obj).sort();
      if (
        keys.length !== 2 ||
        keys[0] !== "field" ||
        keys[1] !== "value" ||
        (obj.field !== "server_url" && obj.field !== "api_url") ||
        typeof obj.value !== "string" ||
        !isValidOrigin(obj.value)
      ) {
        throw new Error("invalid operation arguments");
      }
      return { field: obj.field, value: obj.value };
    }
    default:
      throw new Error("privileged operation is not allowlisted");
  }
}

function sortCanonical(val: unknown): unknown {
  if (Array.isArray(val)) return val.map(sortCanonical);
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      out[k] = sortCanonical((val as Record<string, unknown>)[k]);
    }
    return out;
  }
  return val;
}

export function argumentsDigestHex(args: unknown): string {
  const canonical = JSON.stringify(sortCanonical(args));
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}

export class PrivilegedSigner {
  constructor(
    public readonly keyId: string,
    private readonly privateKeyObj: crypto.KeyObject,
    public readonly publicKeyRaw: Buffer,
  ) {}

  signRequest(input: {
    userId: string;
    deviceId: string;
    deviceKeyId: string;
    actorId: string;
    operation: string;
    argumentsObj: Record<string, unknown>;
    approvalId: string;
    policyVersion: number;
  }) {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiresSec = nowSec + PRIVILEGED_ISSUED_ENVELOPE_TTL_SECONDS;
    const nonce = crypto.randomBytes(24).toString("base64url");
    const requestId = crypto.randomBytes(18).toString("base64url");

    const unsigned = {
      key_id: this.keyId,
      user_id: input.userId,
      device_id: input.deviceId,
      device_key_id: input.deviceKeyId,
      actor_id: input.actorId,
      operation: input.operation,
      arguments: input.argumentsObj,
      approval_id: input.approvalId,
      policy_version: input.policyVersion,
      issued_at: nowSec,
      expires_at: expiresSec,
      nonce,
      request_id: requestId,
    };

    const payload = Buffer.from(JSON.stringify(unsigned), "utf8");
    const sig = crypto.sign(null, payload, this.privateKeyObj).toString("base64url");
    return {
      request_id: requestId,
      key_id: this.keyId,
      expires_at: new Date(expiresSec * 1000).toISOString(),
      envelope: {
        ...unsigned,
        signature: sig,
      },
    };
  }
}

const globalForSigner = globalThis as typeof globalThis & {
  __momkenPrivilegedSigner?: PrivilegedSigner;
};

export function getPrivilegedSigner(): PrivilegedSigner {
  if (globalForSigner.__momkenPrivilegedSigner) {
    return globalForSigner.__momkenPrivilegedSigner;
  }

  const keyId = process.env.PRIVILEGED_SIGNING_KEY_ID?.trim() || "momken-control-plane-v1";
  const keyFile = process.env.PRIVILEGED_SIGNING_PRIVATE_KEY_FILE?.trim();

  if (keyFile && fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, "utf8").trim();
    const rawBytes = Buffer.from(raw, "base64");
    if (rawBytes.length === 64) {
      const seed = rawBytes.subarray(0, 32);
      const pub = rawBytes.subarray(32, 64);
      const pkcs8Header = Buffer.from("302e020100300506032b657004220420", "hex");
      const privObj = crypto.createPrivateKey({
        key: Buffer.concat([pkcs8Header, seed]),
        format: "der",
        type: "pkcs8",
      });
      const signer = new PrivilegedSigner(keyId, privObj, pub);
      globalForSigner.__momkenPrivilegedSigner = signer;
      return signer;
    }
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  const pubRaw = spki.subarray(spki.length - 32);
  const signer = new PrivilegedSigner(keyId, privateKey, pubRaw);
  globalForSigner.__momkenPrivilegedSigner = signer;
  return signer;
}
