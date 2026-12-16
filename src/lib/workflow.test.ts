import { describe, expect, test } from "vitest";
import { applyEvent, newOrder, orderIdOf, trustedTime, type LabEvent } from "./workflow";
import { stableWindow } from "./eta";
import type { Actor, OrderState } from "./stages";

// Each test is named after the edge case it covers (numbers follow the review of 15 Dec).

const desk: Actor = { staffId: "D1", name: "Asha", role: "desk" };
const agent: Actor = { staffId: "C1", name: "Ravi", role: "collector" };
const tech: Actor = { staffId: "T1", name: "Meena", role: "technician" };
const doctor: Actor = { staffId: "R1", name: "Dr. Rao", role: "doctor" };

const PHONE = "9876543210";
const NOW = new Date("2026-12-15T06:00:00.000Z"); // 11:30 AM IST
const T = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
let n = 0;
const ev = (e: Omit<LabEvent, "eventId" | "deviceTime"> & { deviceTime?: string }): LabEvent => ({ eventId: `e${++n}`, deviceTime: T(0), ...e });

function run(order: OrderState, ...events: LabEvent[]) {
  let o = order;
  const outcomes = [];
  for (const e of events) {
    const r = applyEvent(o, e, { now: NOW, phone: PHONE });
    o = r.order;
    outcomes.push(r.outcome);
  }
  return { order: o, outcomes, last: outcomes.at(-1)! };
}

const fresh = (codes: string[]) => newOrder("LAB-261215-0001", codes, T(-60));
const test_ = (o: OrderState, code: string) => o.tests.find((t) => t.code === code)!;

/** Takes one test on tube A all the way to "verified". */
const toVerified = (o: OrderState, code = "CBC", section: "Haematology" | "Hormones" | "Biochemistry" = "Haematology") =>
  run(
    o,
    ev({ type: "collect", barcode: "LAB-261215-0001-EDTA", last4: "3210", actor: agent }),
    ev({ type: "receive", barcode: "LAB-261215-0001-EDTA", actor: tech }),
    ev({ type: "load", barcode: "LAB-261215-0001-EDTA", section, actor: tech }),
    ev({ type: "result_out", barcode: "LAB-261215-0001-EDTA", section, actor: tech }),
    ev({ type: "verify", testCode: code, actor: tech })
  ).order;

describe("A. samples and tests", () => {
  test("2. a health package gets one barcode per container, and each tube moves on its own", () => {
    const o = fresh(["CBC", "LIPID", "URINE_CS"]);
    expect(o.samples.map((s) => `${s.barcode} ${s.container}`)).toEqual([
      "LAB-261215-0001-EDTA EDTA",
      "LAB-261215-0001-SST Serum",
      "LAB-261215-0001-URN Urine",
    ]);
    const { order } = run(
      o,
      ev({ type: "collect", barcode: "LAB-261215-0001-EDTA", last4: "3210", actor: agent }),
      ev({ type: "receive", barcode: "LAB-261215-0001-EDTA", actor: tech })
    );
    expect(test_(order, "CBC").stage).toBe("in_lab");
    expect(test_(order, "URINE_CS").stage).toBe("registered"); // the urine container hasn't arrived
  });

  test("2. collecting one tube says which tubes are still to collect from the same patient", () => {
    const o = fresh(["CBC", "URINE_CS"]);
    const first = run(o, ev({ type: "collect", barcode: "LAB-261215-0001-EDTA", last4: "3210", actor: agent }));
    expect(first.last.toCollect).toEqual(["LAB-261215-0001-URN"]);
    expect(first.last.message).toContain("Still to collect");
    const second = run(first.order, ev({ type: "collect", barcode: "LAB-261215-0001-URN", last4: "3210", actor: agent }));
    expect(second.last.toCollect).toEqual([]);
    expect(test_(second.order, "URINE_CS").stage).toBe("collected");
  });

  test("3. a rejected tube gets a NEW barcode; checked tests keep their results; the old label is refused", () => {
    let o = fresh(["CBC", "HBA1C"]); // both on the EDTA tube A
    o = toVerified(o, "CBC");
    const r = run(o, ev({ type: "reject", barcode: "LAB-261215-0001-EDTA", reason: "clotted", actor: tech }));
    expect(r.last.ok).toBe(true);
    expect(test_(r.order, "CBC").stage).toBe("verified"); // already checked: kept
    expect(test_(r.order, "HBA1C").barcode).toBe("LAB-261215-0001-EDTA2");
    expect(test_(r.order, "HBA1C").recollect).toBe(true);
    const old = r.order.samples.find((s) => s.barcode === "LAB-261215-0001-EDTA")!;
    expect(old.status).toBe("rejected");
    expect(old.replacedBy).toBe("LAB-261215-0001-EDTA2");
    const again = run(r.order, ev({ type: "receive", barcode: "LAB-261215-0001-EDTA", actor: tech }));
    expect(again.last.ok).toBe(false);
    expect(again.last.message).toContain("replaced by LAB-261215-0001-EDTA2");
  });

  test("3. a replacement tube must be collected (with the identity check) before the lab can use it", () => {
    let o = fresh(["CBC"]);
    o = run(o, ev({ type: "collect", barcode: "LAB-261215-0001-EDTA", last4: "3210", actor: agent }), ev({ type: "reject", barcode: "LAB-261215-0001-EDTA", reason: "leaked", actor: tech })).order;
    const r = run(o, ev({ type: "receive", barcode: "LAB-261215-0001-EDTA2", actor: tech }));
    expect(r.last.ok).toBe(false);
  });

  test("4. scanning twice at a station changes nothing the second time", () => {
    const o = fresh(["CBC"]);
    const r = run(o, ev({ type: "collect", barcode: "LAB-261215-0001-EDTA", last4: "3210", actor: agent }), ev({ type: "receive", barcode: "LAB-261215-0001-EDTA", actor: tech }), ev({ type: "receive", barcode: "LAB-261215-0001-EDTA", actor: tech }));
    expect(r.last).toMatchObject({ ok: true, changed: false });
    expect(test_(r.order, "CBC").history.filter((h) => h.stage === "in_lab")).toHaveLength(1);
  });

  test("4. a later station fills in skipped steps and marks them; a scan never moves a test backwards", () => {
    const o = run(fresh(["CBC"]), ev({ type: "collect", barcode: "LAB-261215-0001-EDTA", last4: "3210", actor: agent })).order;
    const r = run(o, ev({ type: "load", barcode: "LAB-261215-0001-EDTA", section: "Haematology", actor: tech }));
    expect(r.last.message).toContain("missed scan filled in: Lab reception");
    const back = run(r.order, ev({ type: "receive", barcode: "LAB-261215-0001-EDTA", actor: tech }));
    expect(test_(back.order, "CBC").stage).toBe("testing");
  });

  test("4. a wrong code is refused with a clear message", () => {
    const r = run(fresh(["CBC"]), ev({ type: "receive", barcode: "LAB-261215-0009-A", actor: tech }));
    expect(r.last.ok).toBe(false);
  });
});

describe("D. medical safety", () => {
  test("1. a finished, approved test can be sent before the rest of the order", () => {
    let o = fresh(["CBC", "TSH"]);
    o = toVerified(o, "CBC");
    const r = run(o, ev({ type: "authorise", testCode: "CBC", actor: doctor }), ev({ type: "release", testCode: "CBC", actor: desk }));
    expect(test_(r.order, "CBC").stage).toBe("released");
    expect(r.order.releasedAt).toBeNull(); // the thyroid test is still pending
  });

  test("13. a doctor can send a result back for re-checking without re-running the test", () => {
    const o = toVerified(fresh(["CBC"]));
    const r = run(o, ev({ type: "send_back", testCode: "CBC", reason: "value looks off", actor: doctor }));
    expect(test_(r.order, "CBC").stage).toBe("result_ready");
    expect(test_(r.order, "CBC").resultVersion).toBe(1); // same result, no new run
  });

  test("14. collection needs the patient's last 4 phone digits, not just the barcode", () => {
    const r = run(fresh(["CBC"]), ev({ type: "collect", barcode: "LAB-261215-0001-EDTA", last4: "1111", actor: agent }));
    expect(r.last.ok).toBe(false);
    expect(r.last.message).toContain("Identity check failed");
  });

  test("14. a tube that reaches the lab without a collection scan is held until the patient's identity is confirmed", () => {
    const tube = "LAB-261215-0001-EDTA";
    const received = run(fresh(["CBC"]), ev({ type: "receive", barcode: tube, actor: tech }));
    expect(received.last.ok).toBe(true);
    expect(received.last.message).toContain("ON HOLD");
    expect(received.order.samples[0].identityPending).toBe(true);
    // cannot be tested, and wrong digits don't release the hold
    expect(run(received.order, ev({ type: "load", barcode: tube, section: "Haematology", actor: tech })).last.ok).toBe(false);
    const wrong = run(received.order, ev({ type: "collect", barcode: tube, last4: "0000", actor: tech }));
    expect(wrong.last.ok).toBe(false);
    expect(wrong.order.samples[0].identityPending).toBe(true);
    // the technician asks the patient and confirms
    const confirmed = run(received.order, ev({ type: "collect", barcode: tube, last4: "3210", actor: tech }));
    expect(confirmed.order.samples[0].identityPending).toBeUndefined();
    expect(run(confirmed.order, ev({ type: "load", barcode: tube, section: "Haematology", actor: tech })).last.ok).toBe(true);
  });

  test("15. only the right role can act: the desk cannot approve, a technician cannot send", () => {
    const o = toVerified(fresh(["CBC"]));
    expect(run(o, ev({ type: "authorise", testCode: "CBC", actor: desk })).last.ok).toBe(false);
    const approved = run(o, ev({ type: "authorise", testCode: "CBC", actor: doctor })).order;
    expect(run(approved, ev({ type: "release", testCode: "CBC", actor: tech })).last.ok).toBe(false);
  });

  test("15. nothing is sent without a doctor's approval of the current result", () => {
    const o = toVerified(fresh(["CBC"]));
    const r = run(o, ev({ type: "release", testCode: "CBC", actor: desk }));
    expect(r.last.ok).toBe(false);
  });

  test("26. a critical result can't be sent until the call to the doctor or patient is logged", () => {
    const approved = run(toVerified(fresh(["CBC"])), ev({ type: "authorise", testCode: "CBC", actor: doctor })).order;
    const marked = run(approved, ev({ type: "critical", testCode: "CBC", reason: "haemoglobin 5.2", actor: doctor }));
    expect(marked.last.ok).toBe(true);
    expect(run(marked.order, ev({ type: "release", testCode: "CBC", actor: desk })).last.ok).toBe(false); // not phoned yet
    expect(run(marked.order, ev({ type: "critical_called", testCode: "CBC", actor: tech })).last.ok).toBe(false); // must say who was told
    expect(run(marked.order, ev({ type: "critical_called", testCode: "CBC", reason: "Dr. Mehta", actor: desk })).last.ok).toBe(false); // the desk can't log clinical calls
    const called = run(marked.order, ev({ type: "critical_called", testCode: "CBC", reason: "Dr. Mehta (referring doctor), read back", actor: tech }));
    expect(called.order.tests[0].critical?.calledWho).toBe("Dr. Mehta (referring doctor), read back");
    expect(run(called.order, ev({ type: "release", testCode: "CBC", actor: desk })).last.ok).toBe(true);
  });

  test("26. only lab staff can mark a result critical, and only once a result exists", () => {
    expect(run(fresh(["CBC"]), ev({ type: "critical", testCode: "CBC", reason: "x", actor: tech })).last.ok).toBe(false); // no result yet
    const v = toVerified(fresh(["CBC"]));
    expect(run(v, ev({ type: "critical", testCode: "CBC", reason: "x", actor: desk })).last.ok).toBe(false);
    expect(run(v, ev({ type: "critical", testCode: "CBC", reason: "platelets 8", actor: tech })).last.ok).toBe(true);
  });

  test("43. a decision made on an older version of the result is refused, not applied to the new one", () => {
    // Technician corrects v1 -> v2 and verifies v2 while the doctor still has v1 on screen.
    const v1 = toVerified(fresh(["CBC"]));
    const corrected = run(v1, ev({ type: "amend", testCode: "CBC", reason: "wrong dilution", actor: tech }), ev({ type: "verify", testCode: "CBC", actor: tech })).order;
    expect(corrected.tests[0].resultVersion).toBe(2);
    const stale = run(corrected, ev({ type: "authorise", testCode: "CBC", basedOnVersion: 1, actor: doctor }));
    expect(stale.last.ok).toBe(false);
    expect(stale.order.tests[0].stage).toBe("verified"); // nothing changed
    expect(run(corrected, ev({ type: "authorise", testCode: "CBC", basedOnVersion: 2, actor: doctor })).last.ok).toBe(true);
  });

  test("43. a repeat requested on a result that has since been re-run is refused", () => {
    const out = toVerified(fresh(["CBC"])); // v1 verified
    const repeated = run(out, ev({ type: "amend", testCode: "CBC", reason: "re-run", actor: tech })).order; // now v2, waiting for check
    expect(run(repeated, ev({ type: "repeat", testCode: "CBC", basedOnVersion: 1, actor: tech })).last.ok).toBe(false);
    expect(run(repeated, ev({ type: "repeat", testCode: "CBC", basedOnVersion: 2, actor: tech })).last.ok).toBe(true);
  });

  test("16. correcting an approved result voids the approval: it must be checked and approved again", () => {
    let o = toVerified(fresh(["CBC"]));
    o = run(o, ev({ type: "authorise", testCode: "CBC", actor: doctor }), ev({ type: "release", testCode: "CBC", actor: desk })).order;
    const r = run(o, ev({ type: "amend", testCode: "CBC", reason: "transcription error", actor: tech }));
    const t = test_(r.order, "CBC");
    expect(t.resultVersion).toBe(2);
    expect(t.authorisedVersion).toBeNull();
    expect(t.releasedVersion).toBe(1); // what the patient already has stays on record
    expect(r.order.releasedAt).toBeNull();
    expect(run(r.order, ev({ type: "release", testCode: "CBC", actor: desk })).last.ok).toBe(false);
  });

  test("17. pressing Send twice sends once", () => {
    let o = toVerified(fresh(["CBC"]));
    o = run(o, ev({ type: "authorise", testCode: "CBC", actor: doctor })).order;
    const r = run(o, ev({ type: "release", testCode: "CBC", actor: desk }), ev({ type: "release", testCode: "CBC", actor: desk }));
    expect(r.outcomes.map((x) => x.changed)).toEqual([true, false]);
    expect(test_(r.order, "CBC").history.filter((h) => h.stage === "released")).toHaveLength(1);
  });
});

describe("C. home collection and transport", () => {
  test("12. a collection agent can only flag a tube; the lab decides whether it is unusable", () => {
    const o = run(fresh(["CBC"]), ev({ type: "collect", barcode: "LAB-261215-0001-EDTA", last4: "3210", actor: agent })).order;
    const flagged = run(o, ev({ type: "flag", barcode: "LAB-261215-0001-EDTA", reason: "kept too warm", actor: agent }));
    expect(flagged.last.ok).toBe(true);
    expect(run(flagged.order, ev({ type: "reject", barcode: "LAB-261215-0001-EDTA", actor: agent })).last.ok).toBe(false);
    expect(run(flagged.order, ev({ type: "receive", barcode: "LAB-261215-0001-EDTA", actor: tech })).last.ok).toBe(false); // blocked until decided
    const rejected = run(flagged.order, ev({ type: "reject", barcode: "LAB-261215-0001-EDTA", actor: tech }));
    expect(rejected.order.samples[0].rejection?.reason).toBe("kept too warm");
  });

  test("11. events that arrive out of order keep their real times, and a late earlier event cannot move a test back", () => {
    const o = fresh(["CBC"]);
    // "received" reaches the server before "collected" (both recorded offline)
    const r = run(
      o,
      ev({ type: "receive", barcode: "LAB-261215-0001-EDTA", deviceTime: T(-20), actor: tech }),
      ev({ type: "collect", barcode: "LAB-261215-0001-EDTA", last4: "3210", deviceTime: T(-50), actor: agent })
    );
    expect(test_(r.order, "CBC").stage).toBe("in_lab");
    expect(test_(r.order, "CBC").history.find((h) => h.stage === "in_lab")?.at).toBe(T(-20));
    const collected = test_(r.order, "CBC").history.find((h) => h.stage === "collected");
    expect(collected?.at).toBe(T(-50)); // the real collection time, not "scan missed"
    expect(collected?.note).not.toBe("scan missed"); // identity was checked
  });

  test("10. a device clock in the future is not trusted", () => {
    expect(trustedTime(T(60), NOW, T(-60))).toMatchObject({ at: NOW.toISOString() });
    expect(trustedTime(T(-10), NOW, T(-60))).toEqual({ at: T(-10) });
  });

  test("tube barcodes lead back to their order", () => {
    expect(orderIdOf("lab-261215-0001-a2")).toBe("LAB-261215-0001");
  });
});

describe("B. estimates", () => {
  test("9. the patient's 1-hour window only moves when the estimate leaves it", () => {
    const first = stableWindow(null, new Date("2026-12-15T09:10:00.000Z")); // 2:40 PM IST
    expect(first).toEqual({ from: "2026-12-15T09:30:00.000Z", to: "2026-12-15T10:30:00.000Z", changes: 0 });
    expect(stableWindow(first, new Date("2026-12-15T10:15:00.000Z"))).toBe(first); // still inside: unchanged
    const later = stableWindow(first, new Date("2026-12-15T11:05:00.000Z"));
    expect(later).toEqual({ from: "2026-12-15T11:30:00.000Z", to: "2026-12-15T12:30:00.000Z", changes: 1 });
  });
});
