import { hkdfSync } from "node:crypto";

// Every secret the server needs, read once and checked. There are no fallbacks: a missing or
// weak secret stops the server instead of silently using something predictable.
//   PIN_PEPPER  mixed into every PIN hash and kept outside the database, so a stolen database
//               alone is not enough to brute-force 4-digit PINs offline.
//   DATA_KEY    32 random bytes (base64). Separate keys are derived from it for encrypting
//               patient contact details, for search indexes over them, and for hashing tokens.
// Generate both with: npm run secrets

export class MissingSecretError extends Error {}

type Keys = { pepper: Buffer; encKey: Buffer; indexKey: Buffer; tokenKey: Buffer };
let cached: Keys | null = null;

function derive(master: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), `swalab:${purpose}:v1`, 32));
}

export function keys(): Keys {
  if (cached) return cached;
  const pepper = process.env.PIN_PEPPER ?? "";
  const dataKey = Buffer.from(process.env.DATA_KEY ?? "", "base64");
  if (pepper.length < 32) throw new MissingSecretError("PIN_PEPPER is missing or shorter than 32 characters. Run `npm run secrets` and add it to .env.local and Vercel.");
  if (dataKey.length !== 32) throw new MissingSecretError("DATA_KEY must be 32 random bytes in base64. Run `npm run secrets` and add it to .env.local and Vercel.");
  cached = {
    pepper: Buffer.from(pepper),
    encKey: derive(dataKey, "contact-encryption"),
    indexKey: derive(dataKey, "contact-index"),
    tokenKey: derive(dataKey, "access-token"),
  };
  return cached;
}

/** Tests only: forget cached keys after changing the environment. */
export function resetKeysForTests() {
  cached = null;
}
