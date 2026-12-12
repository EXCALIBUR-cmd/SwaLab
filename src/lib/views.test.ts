import { expect, test } from "vitest";
import { patientView } from "./views";
import type { OrderDTO } from "./stages";

test("14. the patient view never contains the phone number, the tracking token or staff test names", () => {
  const order: OrderDTO = {
    sampleId: "LAB-261211-0007",
    trackingToken: "secret-token-abc123",
    phoneMasked: "+91 ******2998",
    delivery: { method: "whatsapp", contactMasked: "+91 ******2998" },
    createdAt: "2026-12-11T08:00:00.000Z",
    releasedAt: null,
    tests: [
      { code: "TSH", stage: "testing", repeat: false, recollect: false, history: [{ stage: "testing", at: "2026-12-11T09:00:00.000Z" }] },
    ],
  };

  const view = patientView(order, new Date("2026-12-11T09:30:00.000Z"));
  const everything = JSON.stringify(view);

  expect(everything).not.toContain("secret-token-abc123");
  expect(view).not.toHaveProperty("phoneMasked");
  expect(view).not.toHaveProperty("trackingToken");
  expect(view.tests[0].name).toBe("Thyroid test"); // plain words, not "Thyroid Profile (T3, T4, TSH)"
  expect(everything).not.toContain("Thyroid Profile");
});
