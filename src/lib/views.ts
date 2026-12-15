import { CONTAINER_LABEL, getTest } from "./catalog";
import { overdueMinutes, patientMessage, reportReadyAt, testReadyAt, testReleaseAt, waitingForNewSample } from "./eta";
import { STAGES, STAGE_LABEL, stageIndex, type OrderDTO, type OrderState, type Stage, type TestState } from "./stages";
import { NORMAL_LAB, type LabConditions } from "./lab";

// No report time while any test is waiting for a fresh sample or sits on a flagged tube:
// it depends on the patient or on a decision, so we don't invent one.
export function reportEta(o: OrderState, now: Date, lab: LabConditions = NORMAL_LAB): Date | null {
  if (o.releasedAt) return new Date(o.releasedAt);
  const blocked = o.tests.some((t) => {
    const tube = o.samples.find((s) => s.barcode === t.barcode);
    return waitingForNewSample(t) || tube?.status === "flagged" || !!tube?.identityPending;
  });
  return blocked ? null : reportReadyAt(o.tests, now, null, lab);
}

// Staff view: everything, plus fresh estimates and where each test is stuck.
export function staffView(o: OrderDTO, now = new Date(), lab: LabConditions = NORMAL_LAB) {
  const eta = reportEta(o, now, lab);
  return {
    ...o,
    reportEta: eta ? eta.toISOString() : null,
    samples: o.samples.map((s) => ({ ...s, containerLabel: CONTAINER_LABEL[s.container] })),
    tests: o.tests.map((t) => ({
      ...t,
      name: getTest(t.code).name,
      section: getTest(t.code).section,
      eta: waitingForNewSample(t) ? null : testReadyAt(t, now, lab).toISOString(),
      releaseEta: waitingForNewSample(t) ? null : testReleaseAt(t, now, lab).toISOString(),
      overdue: overdueMinutes(t, now, lab),
      machineDown: !!lab.down[getTest(t.code).section] && stageIndex(t.stage) < stageIndex("result_ready"),
    })),
  };
}
export type StaffOrder = ReturnType<typeof staffView>;

export const PATIENT_STEP: Record<Stage, string> = {
  registered: "Registered",
  collected: "Sample collected",
  in_lab: "Reached the lab",
  testing: "Being tested",
  result_ready: "Result being checked",
  verified: "Waiting for doctor's approval",
  authorised: "Approved by the doctor",
  released: "Sent to you",
};

// Parcel-style timeline for one test: each step with the time it happened (latest pass, so a
// repeat shows the re-run). Staff names and internal notes stay out; a step filled in after a
// missed scan shows as done but without a time, because we don't know when it really happened.
function patientSteps(t: TestState) {
  const current = stageIndex(t.stage);
  return STAGES.map((stage, i) => {
    const entry = [...t.history].reverse().find((h) => h.stage === stage);
    return {
      label: PATIENT_STEP[stage],
      state: i < current || t.stage === "released" ? "done" : i === current ? "current" : "todo",
      at: i <= current && entry && entry.note !== "scan missed" ? entry.at : null,
    };
  });
}

// Patient view: no phone number, token, barcodes or staff names; plain words; progress only.
export function patientView(o: OrderDTO, now = new Date(), lab: LabConditions = NORMAL_LAB) {
  return {
    orderId: o.orderId,
    createdAt: o.createdAt,
    releasedAt: o.releasedAt,
    delivery: o.delivery,
    window: o.releasedAt ? null : o.promise, // the stable 1-hour window (null = no honest estimate)
    releasedCount: o.tests.filter((t) => t.stage === "released").length,
    tests: o.tests.map((t) => {
      const tube = o.samples.find((s) => s.barcode === t.barcode);
      const blocked = waitingForNewSample(t) || tube?.status === "flagged" || !!tube?.identityPending;
      return {
        name: getTest(t.code).patientName,
        stage: t.stage,
        released: t.stage === "released",
        recollect: waitingForNewSample(t),
        message: patientMessage(t, tube, lab),
        late: !blocked && overdueMinutes(t, now, lab) > 0,
        steps: patientSteps(t),
      };
    }),
  };
}
export type PatientOrder = ReturnType<typeof patientView>;

export { STAGE_LABEL };
