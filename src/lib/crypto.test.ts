import { describe, expect, test } from "vitest";
import { blindIndex, decryptField, encryptField, newToken, phoneHint, tokenHash } from "./crypto";

describe("Jay #4: field encryption, blind index, token hashing", () => {
  test("a phone number is not readable in its stored form, and decrypts back", () => {
    const stored = encryptField("9389962998", "LAB-261217-0001");
    expect(stored).not.toContain("9389962998");
    expect(stored).not.toContain("2998");
    expect(decryptField(stored, "LAB-261217-0001")).toBe("9389962998");
  });

  test("the same number encrypts differently each time (random IV)", () => {
    expect(encryptField("9389962998", "A")).not.toBe(encryptField("9389962998", "A"));
  });

  test("a tampered ciphertext is rejected, not decrypted into garbage", () => {
    const stored = encryptField("9389962998", "A");
    const parts = stored.split(".");
    const ct = Buffer.from(parts[3], "base64url");
    ct[0] ^= 1;
    parts[3] = ct.toString("base64url");
    expect(() => decryptField(parts.join("."), "A")).toThrow();
  });

  test("a ciphertext copied onto another order does not decrypt", () => {
    const stored = encryptField("9389962998", "LAB-261217-0001");
    expect(() => decryptField(stored, "LAB-261217-0002")).toThrow();
  });

  test("the blind index finds equal numbers without revealing them", () => {
    expect(blindIndex("9389962998")).toBe(blindIndex("9389962998"));
    expect(blindIndex("9389962998")).not.toBe(blindIndex("9389962997"));
    expect(blindIndex("9389962998")).not.toContain("2998");
  });

  test("tokens are random and only a keyed hash would be stored", () => {
    const t = newToken();
    expect(t).not.toBe(newToken());
    expect(Buffer.from(t, "base64url").length).toBe(24);
    expect(tokenHash(t)).not.toContain(t);
    expect(tokenHash(t)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("staff only ever see the last 2 digits, never the 4 used for the identity check", () => {
    expect(phoneHint("9389962998")).toBe("+91 ********98");
  });
});
