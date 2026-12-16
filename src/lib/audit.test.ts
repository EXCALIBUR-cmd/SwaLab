import { describe, expect, test } from "vitest";
import { eventHash, GENESIS, verifyChain, type AuditInput, type ChainedEvent } from "./audit";

const actor = { staffId: "T1", name: "Meena (technician)", role: "technician" };
function chain(n: number): ChainedEvent[] {
  const out: ChainedEvent[] = [];
  let prev = GENESIS;
  for (let i = 1; i <= n; i++) {
    const e: AuditInput = {
      _id: `ev-${i}`,
      orderId: "LAB-261217-0001",
      type: i === 1 ? "receive" : "load",
      barcode: "LAB-261217-0001-EDTA",
      actor,
      deviceTime: new Date(Date.UTC(2026, 11, 17, 4, i)),
      serverTime: new Date(Date.UTC(2026, 11, 17, 4, i, 5)),
      outcome: { ok: true, changed: true, message: `step ${i}` },
    };
    const hash = eventHash(prev, { ...e, seq: i });
    out.push({ ...e, seq: i, prevHash: prev, hash });
    prev = hash;
  }
  return out;
}

describe("Jay #4: the audit log is tamper-evident", () => {
  test("an untouched chain verifies", () => {
    expect(verifyChain(chain(5))).toEqual({ ok: true, count: 5 });
  });

  test("changing any field of a stored event is detected at that event", () => {
    const c = chain(5);
    c[2] = { ...c[2], actor: { ...actor, name: "Someone else" } };
    expect(verifyChain(c)).toMatchObject({ ok: false, brokenAt: 3 });
    const d = chain(5);
    d[3] = { ...d[3], outcome: { ok: false, changed: false, message: "step 4" } };
    expect(verifyChain(d)).toMatchObject({ ok: false, brokenAt: 4 });
  });

  test("deleting an event is detected", () => {
    const c = chain(5);
    c.splice(1, 1);
    expect(verifyChain(c)).toMatchObject({ ok: false, brokenAt: 2 });
  });

  test("rewriting an event AND its own hash is still detected by the next event", () => {
    const c = chain(5);
    const forged = { ...c[1], reason: "forged" };
    forged.hash = eventHash(forged.prevHash, forged);
    c[1] = forged;
    expect(verifyChain(c)).toMatchObject({ ok: false, brokenAt: 3 });
  });

  test("an event whose stored link points at the wrong predecessor is detected", () => {
    const c = chain(4);
    c[2] = { ...c[2], prevHash: c[0].hash }; // content and hash untouched, only the link changed
    expect(verifyChain(c)).toMatchObject({ ok: false, brokenAt: 3 });
  });

  test("the hash doesn't depend on the order fields come back from the database", () => {
    const [e] = chain(1);
    const shuffled = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(e).reverse()))); // also turns dates into strings
    expect(eventHash(GENESIS, { ...shuffled, seq: 1 })).toBe(e.hash);
  });
});
