import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts stored Xelion session tokens (AES-256-GCM). The key is derived from
 * XELION_PASSWORD, so a database copy alone does not reveal a usable token, and
 * changing the password makes old stored sessions unreadable (they are then
 * simply replaced by a fresh login).
 */

function keyFrom(secret: string): Buffer {
  return createHash("sha256").update("pmc-crm/xelion-session/v1\0").update(secret).digest();
}

export function encryptToken(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/** Returns null when the value cannot be decrypted (wrong key or tampered data). */
export function decryptToken(stored: string, secret: string): string | null {
  try {
    const raw = Buffer.from(stored, "base64");
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
