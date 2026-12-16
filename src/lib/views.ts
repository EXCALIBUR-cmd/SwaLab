import { CONTAINER_LABEL, getTest } from "./catalog";
import { overdueMinutes, patientMessage, reportReadyAt, testReadyAt, testReleaseAt, waitingForNewSample } from "./eta";
import { STAGES, STAGE_LABEL, stageIndex, type OrderDTO, type OrderState, type Role, type SampleState, type Stage, type TestState } from "./stages";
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

// ---------------------------------------------------------------------------------------------
// Staff views, one per job (least privilege). Each is built from an explicit list of allowed
// fields, never by copying the whole order and removing things, so a new database field can't
// leak by accident. None of them contains contact details, tokens or PIN data.
//   desk        operational: status, expected times, delays, what needs a person. No lab internals
//               (queues, run times, history, staff names, clinical values).
//   collector   which tubes still need collecting. No phone digits at all: they would give away
//               the identity check the collector has to ask the patient for.
//   technician, doctor   the lab detail they work with. No patient contact or delivery details.
//   owner       everything above.
// ---------------------------------------------------------------------------------------------
export type Audience = "operational" | "collection" | "lab" | "full";
export const AUDIENCE: Record<Role, Audience> = { desk: "operational", collector: "collection", technician: "lab", doctor: "lab", owner: "full" };

const tubeStatusForDesk = (s: SampleState) =>
  s.status === "rejected" ? "replaced" : s.status === "flagged" || s.identityPending ? "on hold" : s.status === "registered" ? "not collected yet" : s.status === "collected" ? "collected" : "at the lab";

const testStatusForDesk = (t: TestState) =>
  waitingForNewSample(t) ? "Needs a new sample" : t.stage === "released" ? "Sent" : t.stage === "authorised" ? "Ready to send" : stageIndex(t.stage) >= stageIndex("result_ready") ? "Being checked" : stageIndex(t.stage) >= stageIndex("in_lab") ? "In the lab" : t.stage === "collected" ? "On its way to the lab" : "Waiting for sample";

const criticalOpen = (t: TestState) => !!t.critical && !t.critical.calledAt;

export function deskView(o: OrderDTO, now: Date, lab: LabConditions = NORMAL_LAB) {
  const eta = reportEta(o, now, lab);
  return {
    orderId: o.orderId,
    createdAt: o.createdAt,
    releasedAt: o.releasedAt,
    phoneHint: o.phoneHint,
    delivery: { method: o.delivery.method },
    promise: o.promise,
    reportEta: eta ? eta.toISOString() : null,
    alerts: {
      needsNewSample: o.tests.some((t) => waitingForNewSample(t)),
      tubeOnHold: o.samples.some((s) => s.status === "flagged" || !!s.identityPending),
      delayed: !o.releasedAt && o.tests.some((t) => overdueMinutes(t, now, lab) > 0),
    },
    samples: o.samples.map((s) => ({ barcode: s.barcode, containerLabel: CONTAINER_LABEL[s.container], status: tubeStatusForDesk(s) })),
    tests: o.tests.map((t) => ({
      code: t.code,
      name: getTest(t.code).name,
      status: testStatusForDesk(t),
      resultVersion: t.resultVersion, // needed to send exactly the approved version
      releasable: t.stage === "authorised" && !criticalOpen(t),
      released: t.stage === "released",
      expectedAt: waitingForNewSample(t) || t.stage === "released" ? null : testReleaseAt(t, now, lab).toISOString(),
      delayed: overdueMinutes(t, now, lab) > 0,
    })),
  };
}

export function collectionView(o: OrderDTO) {
  return {
    orderId: o.orderId,
    createdAt: o.createdAt,
    samples: o.samples
      .filter((s) => s.status !== "rejected")
      .map((s) => ({ barcode: s.barcode, containerLabel: CONTAINER_LABEL[s.container], collected: s.status !== "registered" })),
  };
}

export function labView(o: OrderDTO, now: Date, lab: LabConditions = NORMAL_LAB) {
  const eta = reportEta(o, now, lab);
  return {
    orderId: o.orderId,
    createdAt: o.createdAt,
    releasedAt: o.releasedAt,
    reportEta: eta ? eta.toISOString() : null,
    samples: o.samples.map((s) => ({
      barcode: s.barcode,
      container: s.container,
      containerLabel: CONTAINER_LABEL[s.container],
      status: s.status,
      identityPending: !!s.identityPending,
      flag: s.flag ?? null,
      rejection: s.rejection ?? null,
      replaces: s.replaces ?? null,
      replacedBy: s.replacedBy ?? null,
    })),
    tests: o.tests.map((t) => ({
      code: t.code,
      barcode: t.barcode,
      name: getTest(t.code).name,
      section: getTest(t.code).section,
      stage: t.stage,
      repeat: t.repeat,
      recollect: t.recollect,
      resultVersion: t.resultVersion,
      verifiedVersion: t.verifiedVersion,
      authorisedVersion: t.authorisedVersion,
      releasedVersion: t.releasedVersion,
      critical: t.critical ?? null,
      history: t.history,
      eta: waitingForNewSample(t) ? null : testReadyAt(t, now, lab).toISOString(),
      releaseEta: waitingForNewSample(t) ? null : testReleaseAt(t, now, lab).toISOString(),
      overdue: overdueMinutes(t, now, lab),
      machineDown: !!lab.down[getTest(t.code).section] && stageIndex(t.stage) < stageIndex("result_ready"),
    })),
  };
}

export function fullView(o: OrderDTO, now: Date, lab: LabConditions = NORMAL_LAB) {
  return { ...labView(o, now, lab), phoneHint: o.phoneHint, delivery: { method: o.delivery.method }, promise: o.promise };
}

export function viewFor(role: Role, o: OrderDTO, now: Date, lab: LabConditions = NORMAL_LAB) {
  const a = AUDIENCE[role];
  return a === "operational" ? deskView(o, now, lab) : a === "collection" ? collectionView(o) : a === "lab" ? labView(o, now, lab) : fullView(o, now, lab);
}
export type DeskOrder = ReturnType<typeof deskView>;
export type CollectionOrder = ReturnType<typeof collectionView>;
export type LabOrder = ReturnType<typeof labView>;
export type FullOrder = ReturnType<typeof fullView>;
export type StaffOrder = DeskOrder | CollectionOrder | LabOrder | FullOrder;

/** Lab-wide conditions for people who only need to know about delays, not how the lab runs. */
export function labSummary(lab: LabConditions) {
  return {
    delays: Object.entries(lab.down).map(([section, d]) => ({ section, until: d!.until })),
    closedDays: lab.closedDays,
  };
}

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
