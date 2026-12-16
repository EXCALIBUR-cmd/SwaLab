import { describe, expect, test } from "vitest";
import { collectionView, deskView, fullView, labSummary, labView, patientView, viewFor } from "./views";
import { NORMAL_LAB } from "./lab";
import type { OrderDTO } from "./stages";

const now = new Date("2026-12-11T09:30:00.000Z");
const order: OrderDTO = {
  orderId: "LAB-261211-0007",
  phoneHint: "+91 ********98",
  delivery: { method: "whatsapp" },
  createdAt: "2026-12-11T08:00:00.000Z",
  releasedAt: null,
  promise: { from: "2026-12-11T11:00:00.000Z", to: "2026-12-11T12:00:00.000Z", changes: 0 },
  samples: [
    { barcode: "LAB-261211-0007-SST", container: "Serum", status: "received" },
    { barcode: "LAB-261211-0007-EDTA", container: "EDTA", status: "flagged", statusBeforeFlag: "collected", flag: { reason: "Haemolysed", by: "Ravi", at: "2026-12-11T08:30:00.000Z" } },
  ],
  tests: [
    {
      code: "TSH", barcode: "LAB-261211-0007-SST", stage: "authorised", repeat: false, recollect: false,
      resultVersion: 1, verifiedVersion: 1, authorisedVersion: 1, releasedVersion: null,
      critical: { version: 1, reason: "TSH 98", by: "Meena (technician)", at: "2026-12-11T09:00:00.000Z" },
      history: [{ stage: "in_lab", at: "2026-12-11T08:40:00.000Z", note: "scan missed", by: "Meena (technician)" }],
    },
    {
      code: "CBC", barcode: "LAB-261211-0007-EDTA", stage: "collected", repeat: false, recollect: false,
      resultVersion: 0, verifiedVersion: null, authorisedVersion: null, releasedVersion: null, history: [],
    },
  ],
};

/** Every key anywhere in the object, as dotted paths without array indexes. */
function paths(x: unknown, prefix = ""): string[] {
  if (Array.isArray(x)) return x.flatMap((v) => paths(v, prefix));
  if (x && typeof x === "object") return Object.entries(x).flatMap(([k, v]) => [prefix + k, ...paths(v, `${prefix}${k}.`)]);
  return [];
}
const json = (x: unknown) => JSON.stringify(x);
const NEVER = ["phone", "phoneEnc", "contact", "contactEnc", "access", "token", "trackingToken", "pinHash", "requestId"];

describe("Jay #3: each role gets only what its job needs", () => {
  test("no view, for any role, contains contact details, tokens or PIN data", () => {
    for (const role of ["desk", "collector", "technician", "doctor", "owner"] as const) {
      const keys = paths(viewFor(role, order, now, NORMAL_LAB)).map((p) => p.split(".").pop());
      for (const k of NEVER) expect(keys, `${role} view has ${k}`).not.toContain(k);
    }
  });

  test("front desk: operational fields only (exact list)", () => {
    const v = deskView(order, now, NORMAL_LAB);
    expect(Object.keys(v).sort()).toEqual(["alerts", "createdAt", "delivery", "orderId", "phoneHint", "promise", "releasedAt", "reportEta", "samples", "tests"].sort());
    expect(Object.keys(v.tests[0]).sort()).toEqual(["code", "delayed", "expectedAt", "name", "releasable", "released", "resultVersion", "status"].sort());
    expect(Object.keys(v.samples[0]).sort()).toEqual(["barcode", "containerLabel", "status"].sort());
    // none of the lab internals Jay pointed at
    for (const k of ["history", "eta", "overdue", "machineDown", "section", "stage", "critical", "flag", "verifiedVersion", "by"]) expect(paths(v)).not.toContain(`tests.${k}`);
    expect(json(v)).not.toContain("Meena"); // no staff names
    expect(json(v)).not.toContain("TSH 98"); // no clinical values
    expect(json(v)).not.toContain("Haemolysed"); // no lab reasons
  });

  test("front desk can't send a critical result before the call is logged", () => {
    expect(deskView(order, now, NORMAL_LAB).tests[0]).toMatchObject({ status: "Ready to send", releasable: false });
  });

  test("collector: tubes to collect only, and no phone digits at all", () => {
    const v = collectionView(order);
    expect(Object.keys(v).sort()).toEqual(["createdAt", "orderId", "samples"]);
    expect(json(v)).not.toContain("98");
    expect(Object.keys(v.samples[0]).sort()).toEqual(["barcode", "collected", "containerLabel"]);
  });

  test("technician and doctor: lab detail, but no patient contact, delivery or promise", () => {
    const v = labView(order, now, NORMAL_LAB);
    expect(paths(v)).not.toContain("phoneHint");
    expect(paths(v)).not.toContain("delivery");
    expect(paths(v)).not.toContain("promise");
    expect(v.tests[0].critical?.reason).toBe("TSH 98");
    expect(viewFor("doctor", order, now, NORMAL_LAB)).toEqual(v);
  });

  test("owner: lab detail plus the operational fields", () => {
    const v = fullView(order, now, NORMAL_LAB);
    expect(v.phoneHint).toBe("+91 ********98");
    expect(v.tests[0].history).toHaveLength(1);
  });

  test("people outside the lab see delays, not how the lab runs", () => {
    const s = labSummary({ queue: { Haematology: 30 }, down: { Haematology: { until: "2026-12-11T13:00:00.000Z", reason: "service" } }, cancelledRuns: ["Hormones@x"], closedDays: [] });
    expect(json(s)).not.toContain("30");
    expect(json(s)).not.toContain("service");
    expect(json(s)).not.toContain("Hormones");
    expect(s.delays).toEqual([{ section: "Haematology", until: "2026-12-11T13:00:00.000Z" }]);
  });
});

test("privacy: the patient view holds no phone digits, barcode, staff name or internal note", () => {
  const view = patientView(order, now);
  const everything = json(view);
  expect(everything).not.toContain("LAB-261211-0007-SST");
  expect(everything).not.toContain("Meena");
  expect(everything).not.toContain("scan missed");
  expect(everything).not.toContain("TSH 98");
  expect(everything).not.toContain("********98");
  expect(view.tests[0].name).toBe("Thyroid test");
});
