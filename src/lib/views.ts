import { getTest } from "./catalog";
import { overdueMinutes, patientMessage, reportReadyAt, testReadyAt, waitingForNewSample } from "./eta";
import type { OrderDTO } from "./stages";

// No report time while any test is waiting for a fresh sample: we can't honestly promise one.
function reportEta(o: OrderDTO, now: Date): string | null {
  if (!o.releasedAt && o.tests.some(waitingForNewSample)) return null;
  return reportReadyAt(o.tests, now, o.releasedAt).toISOString();
}

// Staff view: everything in the DTO plus fresh estimates.
export function staffView(o: OrderDTO, now = new Date()) {
  return {
    ...o,
    reportEta: reportEta(o, now),
    tests: o.tests.map((t) => ({
      ...t,
      name: getTest(t.code).name,
      section: getTest(t.code).section,
      eta: waitingForNewSample(t) ? null : testReadyAt(t, now).toISOString(),
      overdue: overdueMinutes(t, now),
    })),
  };
}
export type StaffOrder = ReturnType<typeof staffView>;

// Patient view: no phone number, no token, plain-language names and messages only.
export function patientView(o: OrderDTO, now = new Date()) {
  return {
    sampleId: o.sampleId,
    createdAt: o.createdAt,
    releasedAt: o.releasedAt,
    delivery: o.delivery,
    reportEta: reportEta(o, now),
    doneCount: o.tests.filter((t) => t.stage === "done").length,
    tests: o.tests.map((t) => ({
      name: getTest(t.code).patientName,
      stage: t.stage,
      repeat: t.repeat,
      recollect: waitingForNewSample(t),
      message: patientMessage(t),
      eta: waitingForNewSample(t) ? null : testReadyAt(t, now).toISOString(),
      history: t.history,
    })),
  };
}
export type PatientOrder = ReturnType<typeof patientView>;
