import crypto from "node:crypto";
import { env } from "../config/env";

/**
 * Encrypts sensitive at-rest values (bank account numbers) using AES-256-GCM.
 * The key is derived from ENCRYPTION_KEY (falls back to the JWT secret in
 * development). Rotate by re-encrypting with a versioned prefix.
 */
const PREFIX = "v1";

function key(): Buffer {
  const secret = env.ENCRYPTION_KEY ?? env.JWT_ACCESS_SECRET;
  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptString(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptString(payload: string): string {
  const [version, ivB64, tagB64, dataB64] = payload.split(":");
  if (version !== PREFIX || !ivB64 || !tagB64 || !dataB64) throw new Error("Unsupported encrypted payload");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return decipher.update(Buffer.from(dataB64, "base64")).toString("utf8") + decipher.final("utf8");
}

export function maskAccountNumber(accountNumber: string): string {
  return accountNumber.replace(/\s+/g, "").slice(-4);
}
