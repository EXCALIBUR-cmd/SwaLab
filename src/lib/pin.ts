import { createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { keys } from "./secrets";

// PIN storage. A 4-digit PIN has only 10,000 possible values, so the hash alone can never make
// a stolen database safe: anyone can try every PIN. Three things together protect it:
//   1. a secret pepper (PIN_PEPPER) kept outside the database, mixed in with HMAC first;
//   2. a random 16-byte salt per hash, so equal PINs never produce equal hashes;
//   3. scrypt with explicit cost settings, run asynchronously so it never blocks the event loop.
// Stored format: scrypt$v1$<log2 N>$<r>$<p>$<salt b64url>$<hash b64url>, so the settings can be
// raised later and old hashes upgraded at the next sign-in (needsRehash).

export const SCRYPT = { log2N: 15, r: 8, p: 1, keyLen: 64 } as const;

function scryptAsync(secret: Buffer, salt: Buffer, log2N: number, r: number, p: number, keyLen: number): Promise<Buffer> {
  const N = 2 ** log2N;
  return new Promise((resolve, reject) =>
    scrypt(secret, salt, keyLen, { N, r, p, maxmem: 256 * N * r }, (err, key) => (err ? reject(err) : resolve(key)))
  );
}

const peppered = (pin: string) => createHmac("sha256", keys().pepper).update(pin, "utf8").digest();

export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const { log2N, r, p, keyLen } = SCRYPT;
  const hash = await scryptAsync(peppered(pin), salt, log2N, r, p, keyLen);
  return ["scrypt", "v1", log2N, r, p, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

/** Version 1 of SwaLab (before this fix): unpeppered, salt derived from the staff ID. */
function legacyHash(staffId: string, pin: string) {
  return scryptSync(pin, `swalab:${staffId}`, 32).toString("hex");
}

export type PinCheck = { ok: boolean; needsRehash: boolean };

export async function verifyPin(staffId: string, pin: string, stored: string | undefined | null): Promise<PinCheck> {
  if (!stored) {
    // Spend the same time as a real check, so "no such account" can't be told apart by timing.
    await hashPin(pin);
    return { ok: false, needsRehash: false };
  }
  const parts = stored.split("$");
  if (parts[0] === "scrypt" && parts[1] === "v1" && parts.length === 7) {
    const [log2N, r, p] = parts.slice(2, 5).map(Number);
    const salt = Buffer.from(parts[5], "base64url");
    const expected = Buffer.from(parts[6], "base64url");
    const actual = await scryptAsync(peppered(pin), salt, log2N, r, p, expected.length);
    const ok = actual.length === expected.length && timingSafeEqual(actual, expected);
    return { ok, needsRehash: ok && (log2N < SCRYPT.log2N || r !== SCRYPT.r || p !== SCRYPT.p) };
  }
  if (/^[0-9a-f]{64}$/.test(stored)) {
    const a = Buffer.from(legacyHash(staffId, pin), "hex");
    const ok = timingSafeEqual(a, Buffer.from(stored, "hex"));
    return { ok, needsRehash: ok }; // upgrade to the peppered, salted format on success
  }
  return { ok: false, needsRehash: false };
}

// Sign-offs that change what a patient receives need the person's PIN again at that moment, so
// an open session on a shared lab PC can't be used to approve or send in someone else's name.
export const PIN_ACTIONS = ["authorise", "release", "amend"] as const;
export const needsPin = (type: string) => (PIN_ACTIONS as readonly string[]).includes(type);
