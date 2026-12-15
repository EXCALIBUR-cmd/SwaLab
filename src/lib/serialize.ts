import type { OrderDoc } from "./models";
import type { OrderDTO, OrderState, SampleState, TestState } from "./stages";
import { maskEmail, maskPhone } from "./mask";

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : undefined);

/** Database document -> the plain state the workflow works on. */
export function toState(o: OrderDoc): OrderState {
  return {
    orderId: o.orderId,
    createdAt: new Date(o.createdAt ?? Date.now()).toISOString(),
    releasedAt: o.releasedAt ? new Date(o.releasedAt).toISOString() : null,
    samples: (o.samples ?? []).map(
      (s): SampleState => ({
        barcode: s.barcode,
        container: s.container as SampleState["container"],
        status: s.status as SampleState["status"],
        ...(s.statusBeforeFlag ? { statusBeforeFlag: s.statusBeforeFlag as SampleState["status"] } : {}),
        ...(s.identityPending ? { identityPending: true } : {}),
        ...(s.replaces ? { replaces: s.replaces } : {}),
        ...(s.replacedBy ? { replacedBy: s.replacedBy } : {}),
        ...(s.flag?.reason ? { flag: { reason: s.flag.reason, by: s.flag.by ?? "", at: iso(s.flag.at) ?? "" } } : {}),
        ...(s.rejection?.reason ? { rejection: { reason: s.rejection.reason, by: s.rejection.by ?? "", at: iso(s.rejection.at) ?? "" } } : {}),
      })
    ),
    tests: (o.tests ?? []).map(
      (t): TestState => ({
        code: t.code,
        barcode: t.barcode,
        stage: t.stage as TestState["stage"],
        repeat: !!t.repeat,
        recollect: !!t.recollect,
        resultVersion: t.resultVersion ?? 0,
        verifiedVersion: t.verifiedVersion ?? null,
        authorisedVersion: t.authorisedVersion ?? null,
        releasedVersion: t.releasedVersion ?? null,
        ...(t.critical?.reason
          ? {
              critical: {
                version: t.critical.version ?? t.resultVersion ?? 0,
                reason: t.critical.reason,
                by: t.critical.by ?? "",
                at: iso(t.critical.at) ?? "",
                ...(t.critical.calledAt ? { calledAt: iso(t.critical.calledAt), calledBy: t.critical.calledBy ?? "", calledWho: t.critical.calledWho ?? "" } : {}),
              },
            }
          : {}),
        history: (t.history ?? []).map((h) => ({
          stage: h.stage as TestState["stage"],
          at: new Date(h.at).toISOString(),
          ...(h.note ? { note: h.note } : {}),
          ...(h.by ? { by: h.by } : {}),
        })),
      })
    ),
  };
}

/** Adds the masked contact details and the patient's current window. Only masked data leaves the server. */
export function toDTO(o: OrderDoc): OrderDTO {
  const contact = o.delivery?.contact ?? "";
  const method = (o.delivery?.method ?? "collect") as OrderDTO["delivery"]["method"];
  return {
    ...toState(o),
    trackingToken: o.trackingToken,
    phoneMasked: maskPhone(o.phone),
    delivery: {
      method,
      contactMasked: method === "email" ? maskEmail(contact) : method === "collect" ? "" : maskPhone(contact || o.phone),
    },
    promise: o.promise?.from ? { from: iso(o.promise.from)!, to: iso(o.promise.to)!, changes: o.promise.changes ?? 0 } : null,
  };
}
