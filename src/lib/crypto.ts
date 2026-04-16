import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { getEnv } from "../config/env.js";

const DEFAULT_DEV_MASTER_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

export interface EncryptedPayload {
  encryptedKey: string;
  keyIv: string;
  keyTag: string;
}

export class SecretDecryptError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SecretDecryptError";
  }
}

function resolveMasterKey(): Buffer {
  const env = getEnv();
  const source = env.MASTER_KEY ?? DEFAULT_DEV_MASTER_KEY;

  if (!/^[0-9a-fA-F]{64}$/.test(source)) {
    throw new Error("MASTER_KEY must be a 32-byte hex string (64 hex chars)");
  }

  return Buffer.from(source, "hex");
}

export function encryptSecret(plainText: string): EncryptedPayload {
  const iv = randomBytes(12);
  const key = resolveMasterKey();
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainText, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedKey: encrypted.toString("base64"),
    keyIv: iv.toString("base64"),
    keyTag: authTag.toString("base64"),
  };
}

export function decryptSecret(payload: EncryptedPayload): Buffer {
  const key = resolveMasterKey();
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(payload.keyIv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(payload.keyTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(payload.encryptedKey, "base64")),
    decipher.final(),
  ]);
}

export async function withDecryptedSecret<T>(
  payload: EncryptedPayload,
  operation: (secretBuffer: Buffer) => Promise<T>,
): Promise<T> {
  let secretBuffer: Buffer;
  try {
    secretBuffer = decryptSecret(payload);
  } catch (error) {
    throw new SecretDecryptError("Failed to decrypt encrypted key", {
      cause: error,
    });
  }

  try {
    return await operation(secretBuffer);
  } finally {
    secretBuffer.fill(0);
  }
}
