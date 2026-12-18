import crypto from "node:crypto";
import ssh2 from "ssh2";

export interface GeneratedSSHKey {
  name: string;
  keyType: string;
  publicKey: string;
  fingerprint: string;
  privateKey: string;
}

function encodeSSHString(buf: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(buf.length, 0);
  return Buffer.concat([len, buf]);
}

export function sshPublicKeyFingerprint(wireBlob: Buffer): string {
  const digest = crypto.createHash("sha256").update(wireBlob).digest("base64").replace(/=+$/, "");
  return `SHA256:${digest}`;
}

export function generateEd25519Keypair(name: string): GeneratedSSHKey {
  const cleanName = name.trim();
  if (cleanName.length < 1 || cleanName.length > 80) {
    throw new Error("SSH key name must be between 1 and 80 characters");
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const spki = publicKey.export({ format: "der", type: "spki" });
  const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" });
  const pubRaw = spki.subarray(spki.length - 32);
  const seed = pkcs8.subarray(pkcs8.length - 32);

  const keyType = Buffer.from("ssh-ed25519", "utf8");
  const pubBlob = Buffer.concat([encodeSSHString(keyType), encodeSSHString(pubRaw)]);
  const checkInt = crypto.randomBytes(4);
  const commentBuf = Buffer.from("momken-terminal", "utf8");

  const privateSectionUnpadded = Buffer.concat([
    checkInt,
    checkInt,
    encodeSSHString(keyType),
    encodeSSHString(pubRaw),
    encodeSSHString(Buffer.concat([seed, pubRaw])),
    encodeSSHString(commentBuf),
  ]);
  const padLen = (8 - (privateSectionUnpadded.length % 8)) % 8;
  const padding = Buffer.from(Array.from({ length: padLen }, (_, i) => i + 1));
  const privateSection = Buffer.concat([privateSectionUnpadded, padding]);

  const opensshKey = Buffer.concat([
    Buffer.from("openssh-key-v1\0", "utf8"),
    encodeSSHString(Buffer.from("none", "utf8")),
    encodeSSHString(Buffer.from("none", "utf8")),
    encodeSSHString(Buffer.alloc(0)),
    Buffer.from([0, 0, 0, 1]),
    encodeSSHString(pubBlob),
    encodeSSHString(privateSection),
  ]);

  const b64Lines = opensshKey.toString("base64").match(/.{1,70}/g)?.join("\n") ?? "";
  const privatePem = `-----BEGIN OPENSSH PRIVATE KEY-----\n${b64Lines}\n-----END OPENSSH PRIVATE KEY-----\n`;
  const publicLine = `ssh-ed25519 ${pubBlob.toString("base64")} momken-terminal`;
  const fingerprint = sshPublicKeyFingerprint(pubBlob);

  return {
    name: cleanName,
    keyType: "ssh-ed25519",
    publicKey: publicLine,
    fingerprint,
    privateKey: privatePem,
  };
}

export function importPrivateKey(
  name: string,
  privateKeyPem: string,
  passphrase?: string,
): GeneratedSSHKey {
  const cleanName = name.trim();
  if (cleanName.length < 1 || cleanName.length > 80) {
    throw new Error("SSH key name must be between 1 and 80 characters");
  }
  const trimmedKey = privateKeyPem.trim();
  if (!trimmedKey || trimmedKey.length > 16384) {
    throw new Error("private_key must be non-empty and at most 16 KiB");
  }
  const parsed = ssh2.utils.parseKey(trimmedKey, passphrase);
  if (parsed instanceof Error) {
    throw new Error(`Invalid private key: ${parsed.message}`);
  }
  const keyObj = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!keyObj) {
    throw new Error("No SSH key found in private_key");
  }
  const pubWire = keyObj.getPublicSSH();
  const keyType = keyObj.type || "ssh-key";
  const publicLine = `${keyType} ${pubWire.toString("base64")} momken-terminal`;
  const fingerprint = sshPublicKeyFingerprint(pubWire);

  return {
    name: cleanName,
    keyType,
    publicKey: publicLine,
    fingerprint,
    privateKey: trimmedKey + "\n",
  };
}
