import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { keys } from "./secrets";

// Field-level protection for patient contact details and access tokens.
//
// Contact details (phone, email) are encrypted with AES-256-GCM: a random 12-byte IV per value
// and an authentication tag, so a changed ciphertext is detected rather than decrypted into
// garbage. The order id is bound in as "additional data", so a ciphertext copied onto another
// order will not decrypt.
//
// Searching an encrypted field (duplicate check by phone) uses a "blind index": an HMAC of the
// value with a separate key. Equal phones give equal indexes; the index reveals nothing without
// the key, and the key never sits in the database.

const VERSION = "v1";

export function encryptField(plain: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys().encKey, iv);
  cipher.setAAD(Buffer.from(context));
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptField(stored: string, context: string): string {
  const [v, iv, tag, ct] = stored.split(".");
  if (v !== VERSION || !iv || !tag || ct === undefined) throw new Error("Unreadable encrypted field");
  const decipher = createDecipheriv("aes-256-gcm", keys().encKey, Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}

export function blindIndex(value: string): string {
  return createHmac("sha256", keys().indexKey).update(value).digest("hex");
}

// Access tokens (tracking links, session ids) are random; only a keyed hash is stored, so a
// database leak doesn't hand out working links or sessions.
export function newToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

export function tokenHash(token: string): string {
  return createHmac("sha256", keys().tokenKey).update(token).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** "+91 ********98": staff see only the last 2 digits, never the 4 used for the identity check. */
export function phoneHint(phone: string): string {
  return `+91 ********${phone.slice(-2)}`;
}
