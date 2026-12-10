import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { read } from "gift-registry-env";

/** Stored form never matches a base32 authenticator secret. */
const PREFIX = "enc1:";
/** Reject short values so a placeholder password is not used as a key. */
const MIN_KEY_LENGTH = 32;

/**
 * AES-256-GCM key for authenticator secrets at rest.
 * SHA-256 of TOTP_ENCRYPTION_KEY (read at request time, not inlined).
 * Returns null when the secret is missing or too short.
 */
function encryptionKey(): Buffer | null {
  const raw = read("TOTP_ENCRYPTION_KEY");
  if (raw.length < MIN_KEY_LENGTH) return null;
  return createHash("sha256").update(raw, "utf8").digest();
}

export function totpEncryptionReady(): boolean {
  return encryptionKey() !== null;
}

export function isEncryptedTotpSecret(value: string): boolean {
  return value.startsWith(PREFIX);
}

/** Encrypt a base32 authenticator secret. Throws if the key is not configured. */
export function encryptTotpSecret(plain: string): string {
  const key = encryptionKey();
  if (!key) throw new Error("TOTP_ENCRYPTION_UNAVAILABLE");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, ciphertext]).toString("base64url");
}

/**
 * Decrypt an enc1 secret. Legacy plaintext (no prefix) is returned unchanged
 * so existing accounts keep working until the next write upgrades them.
 * Returns null when an encrypted value cannot be opened.
 */
export function decryptTotpSecret(stored: string): string | null {
  if (!isEncryptedTotpSecret(stored)) return stored;
  const key = encryptionKey();
  if (!key) return null;
  try {
    const buf = Buffer.from(stored.slice(PREFIX.length), "base64url");
    if (buf.length < 12 + 16 + 1) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    return null;
  }
}
