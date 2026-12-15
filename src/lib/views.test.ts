import { expect, test } from "vitest";
import { patientView } from "./views";
import type { OrderDTO } from "./stages";

test("privacy: the patient view holds no phone number, token, barcode, staff name or internal note", () => {
  const order: OrderDTO = {
    orderId: "LAB-261211-0007",
    trackingToken: "secret-token-abc123",
    phoneMasked: "+91 ******2998",
    delivery: { method: "whatsapp", contactMasked: "+91 ******2998" },
    createdAt: "2026-12-11T08:00:00.000Z",
    releasedAt: null,
    promise: null,
    samples: [{ barcode: "LAB-261211-0007-SST", container: "Serum", status: "received" }],
    tests: [
      {
        code: "TSH", barcode: "LAB-261211-0007-SST", stage: "testing", repeat: false, recollect: false,
        resultVersion: 0, verifiedVersion: null, authorisedVersion: null, releasedVersion: null,
        history: [
          { stage: "in_lab", at: "2026-12-11T08:40:00.000Z", note: "scan missed", by: "Meena (technician)" },
          { stage: "testing", at: "2026-12-11T09:00:00.000Z", by: "Meena (technician)" },
        ],
      },
    ],
  };

  const view = patientView(order, new Date("2026-12-11T09:30:00.000Z"));
  const everything = JSON.stringify(view);

  expect(everything).not.toContain("secret-token-abc123");
  expect(everything).not.toContain("LAB-261211-0007-SST");
  expect(everything).not.toContain("Meena");
  expect(everything).not.toContain("scan missed");
  expect(view).not.toHaveProperty("phoneMasked");
  expect(view.tests[0].name).toBe("Thyroid test"); // plain words, not "Thyroid Profile (T3, T4, TSH)"
});
