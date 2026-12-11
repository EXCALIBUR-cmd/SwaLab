import type { OrderDoc } from "./models";
import type { OrderDTO, TestState } from "./stages";
import { maskEmail, maskPhone } from "./mask";

type WithMeta = OrderDoc & { createdAt?: Date };

// Only masked, non-medical fields ever leave the server.
export function toDTO(o: WithMeta): OrderDTO {
  const contact = o.delivery?.contact ?? "";
  const method = (o.delivery?.method ?? "collect") as OrderDTO["delivery"]["method"];
  return {
    sampleId: o.sampleId,
    trackingToken: o.trackingToken,
    phoneMasked: maskPhone(o.phone),
    delivery: {
      method,
      contactMasked: method === "email" ? maskEmail(contact) : method === "collect" ? "" : maskPhone(contact || o.phone),
    },
    createdAt: new Date(o.createdAt ?? Date.now()).toISOString(),
    releasedAt: o.releasedAt ? new Date(o.releasedAt).toISOString() : null,
    tests: (o.tests ?? []).map(
      (t): TestState => ({
        code: t.code,
        stage: t.stage as TestState["stage"],
        repeat: !!t.repeat,
        recollect: !!t.recollect,
        history: (t.history ?? []).map((h) => ({ stage: h.stage as TestState["stage"], at: new Date(h.at).toISOString(), note: h.note ?? undefined })),
      })
    ),
  };
}
