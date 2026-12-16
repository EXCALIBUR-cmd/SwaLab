import { describe, expect, test } from "vitest";
import { scryptSync } from "node:crypto";
import { hashPin, needsPin, SCRYPT, verifyPin } from "./pin";
import { MissingSecretError, keys, resetKeysForTests } from "./secrets";

describe("Jay #1: PIN hashing", () => {
  test("the same PIN hashed twice gives different hashes (random salt), and both verify", async () => {
    const a = await hashPin("4444");
    const b = await hashPin("4444");
    expect(a).not.toBe(b);
    expect((await verifyPin("R1", "4444", a)).ok).toBe(true);
    expect((await verifyPin("R1", "4444", b)).ok).toBe(true);
    expect((await verifyPin("R1", "4445", a)).ok).toBe(false);
  });

  test("the hash records explicit scrypt settings (N=2^15, r=8, p=1, 64-byte key) and a 16-byte salt", async () => {
    const [alg, v, log2N, r, p, salt, hash] = (await hashPin("1111")).split("$");
    expect([alg, v, Number(log2N), Number(r), Number(p)]).toEqual(["scrypt", "v1", SCRYPT.log2N, SCRYPT.r, SCRYPT.p]);
    expect(Buffer.from(salt, "base64url")).toHaveLength(16);
    expect(Buffer.from(hash, "base64url")).toHaveLength(64);
  });

  test("hashing is asynchronous: other work keeps running while a hash is computed", async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 1);
    await Promise.all([hashPin("1111"), hashPin("2222"), hashPin("3333")]);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(0); // a synchronous hash would block the timer completely
  });

  test("the pepper is part of the hash: the same stored hash fails with a different pepper", async () => {
    const stored = await hashPin("5555");
    const original = process.env.PIN_PEPPER;
    process.env.PIN_PEPPER = "another-pepper-another-pepper-another-pepper-xx";
    resetKeysForTests();
    expect((await verifyPin("O1", "5555", stored)).ok).toBe(false);
    process.env.PIN_PEPPER = original;
    resetKeysForTests();
    expect((await verifyPin("O1", "5555", stored)).ok).toBe(true);
  });

  test("the server refuses to run without a strong pepper or a 32-byte data key", () => {
    const { PIN_PEPPER, DATA_KEY } = process.env;
    process.env.PIN_PEPPER = "short";
    resetKeysForTests();
    expect(() => keys()).toThrow(MissingSecretError);
    process.env.PIN_PEPPER = PIN_PEPPER;
    process.env.DATA_KEY = Buffer.alloc(16).toString("base64");
    resetKeysForTests();
    expect(() => keys()).toThrow(MissingSecretError);
    process.env.DATA_KEY = DATA_KEY;
    resetKeysForTests();
    expect(() => keys()).not.toThrow();
  });

  test("an old-format hash still verifies once and is marked for upgrade", async () => {
    const legacy = scryptSync("3333", "swalab:T1", 32).toString("hex");
    expect(await verifyPin("T1", "3333", legacy)).toEqual({ ok: true, needsRehash: true });
    expect((await verifyPin("T1", "0000", legacy)).ok).toBe(false);
  });

  test("an unknown account takes as long as a wrong PIN (no timing hint)", async () => {
    const t0 = performance.now();
    await verifyPin("X9", "1111", null);
    const unknown = performance.now() - t0;
    const stored = await hashPin("1111");
    const t1 = performance.now();
    await verifyPin("T1", "9999", stored);
    const wrong = performance.now() - t1;
    expect(unknown).toBeGreaterThan(wrong * 0.3); // same order of magnitude: both run a full scrypt
  });

  test("approving, sending and correcting need the PIN again; ordinary scans don't", () => {
    expect(["authorise", "release", "amend"].every(needsPin)).toBe(true);
    expect(["collect", "receive", "load", "result_out", "verify", "flag"].some(needsPin)).toBe(false);
  });
});
