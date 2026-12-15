import { ASSUME, getTest } from "./catalog";
import { addMinutes, nextBatch, staffFinish } from "./time";
import { stageIndex, type SampleState, type TestState } from "./stages";

// Three different moments, kept apart on purpose:
//   testReadyAt    = the result is out AND checked by a technician ("verified")
//   testReleaseAt  = that test has been approved by a doctor and sent ("released")
//   reportReadyAt  = the last test of the order has been sent
// Machines can run at night; checking, approval and sending only happen in staff hours.

// When did this test enter `stage`? (latest entry, because a repeat re-enters stages)
function enteredAt(t: TestState, stage: TestState["stage"]): Date | null {
  for (let i = t.history.length - 1; i >= 0; i--) {
    if (t.history[i].stage === stage) return new Date(t.history[i].at);
  }
  return null;
}

/** A test waiting for a fresh sample has no honest estimate: it depends on the patient. */
export function waitingForNewSample(t: TestState): boolean {
  return t.recollect && t.stage === "registered";
}

/** Estimated time this test's result will be out and checked, from where it is NOW. */
export function testReadyAt(t: TestState, now: Date): Date {
  const cat = getTest(t.code);
  const idx = stageIndex(t.stage);
  if (idx >= stageIndex("verified")) return enteredAt(t, "verified") ?? now;

  // 1. When will the sample be on the bench?
  let atBench: Date;
  if (idx >= stageIndex("in_lab")) {
    atBench = enteredAt(t, "in_lab") ?? now;
  } else {
    const left = (idx < stageIndex("collected") ? ASSUME.collectMinutes : 0) + ASSUME.toLabMinutes;
    atBench = addMinutes(now, left);
  }
  if (atBench < now && idx < stageIndex("testing")) atBench = now;

  // 2. When will the analyser run finish?
  let resultOut: Date;
  if (t.stage === "result_ready") {
    resultOut = enteredAt(t, "result_ready") ?? now;
  } else if (t.stage === "testing") {
    resultOut = addMinutes(enteredAt(t, "testing") ?? now, cat.runMinutes);
  } else if (cat.mode === "batch") {
    resultOut = addMinutes(nextBatch(atBench, cat.batchTimes ?? []), cat.runMinutes);
  } else {
    resultOut = addMinutes(atBench, ASSUME.queueMinutes + cat.runMinutes);
  }
  if (resultOut < now) resultOut = now; // running late: never show a time in the past

  // 3. Technician check, only while staff are on duty.
  return staffFinish(resultOut, ASSUME.checkMinutes, ASSUME.hours);
}

/** When this one test should reach the patient: checked, then doctor approval, then sending. */
export function testReleaseAt(t: TestState, now: Date): Date {
  if (t.stage === "released") return enteredAt(t, "released") ?? now;
  const review = getTest(t.code).doctorReview ? ASSUME.doctorMinutes : ASSUME.authoriseMinutes;
  const left = t.stage === "authorised" ? ASSUME.releaseMinutes : review + ASSUME.releaseMinutes;
  const from = t.stage === "authorised" || t.stage === "verified" ? now : testReadyAt(t, now);
  const start = new Date(Math.max(from.getTime(), now.getTime()));
  return staffFinish(start, left, ASSUME.hours);
}

/** Whole order: when its last test should reach the patient. */
export function reportReadyAt(tests: TestState[], now: Date, releasedAt: string | null): Date {
  if (releasedAt) return new Date(releasedAt);
  return new Date(Math.max(...tests.map((t) => testReleaseAt(t, now).getTime())));
}

/**
 * The patient sees a 1-hour window, not an exact minute, and it only moves when the new
 * estimate falls outside it. Small ups and downs inside the window never reach the patient.
 */
export function stableWindow(
  prev: { from: string; to: string; changes: number } | null,
  eta: Date
): { from: string; to: string; changes: number } {
  if (prev && eta.getTime() >= new Date(prev.from).getTime() - 60 * 60_000 && eta.getTime() <= new Date(prev.to).getTime()) {
    return prev; // inside the promise (or at most an hour early): keep it
  }
  const step = 30 * 60_000;
  const from = new Date(Math.ceil(eta.getTime() / step) * step); // round up to the next half hour
  return { from: from.toISOString(), to: addMinutes(from, 60).toISOString(), changes: prev ? prev.changes + 1 : 0 };
}

/** Plain-language line for patients. No medical terms, no results. */
export function patientMessage(t: TestState, sample?: SampleState): string {
  const cat = getTest(t.code);
  if (waitingForNewSample(t)) return "We need a fresh sample for this test. The lab will contact you to collect it again.";
  if (sample?.status === "flagged") return "The lab is checking the condition of your sample. If a new one is needed, they will contact you.";
  if (sample?.identityPending) return "Your sample is at the lab. Before testing, the lab will confirm it is yours; they may call you to check.";
  if (t.releasedVersion != null && t.stage !== "released")
    return "The lab has corrected this result. The updated report will be sent once it is checked and approved again.";
  if (t.repeat && stageIndex(t.stage) < stageIndex("verified")) return "We are running this test again to double-check the result. This is a routine quality step.";
  switch (t.stage) {
    case "registered":
      return "Your sample will be collected shortly.";
    case "collected":
      return "Your sample has been taken and is on its way to the lab.";
    case "in_lab":
      return cat.mode === "batch"
        ? "Your sample is at the lab. This test runs at fixed times of day, so it is waiting for the next run."
        : "Your sample is at the lab and waiting for its turn on the machine.";
    case "testing":
      return "Your sample is being tested now.";
    case "result_ready":
      return "The test is finished. A technician is checking the result.";
    case "verified":
      return "The result is checked and waiting for the doctor's approval.";
    case "authorised":
      return "The doctor has approved the result. It is being sent to you.";
    case "released":
      return "This result has been sent to you.";
  }
}

/**
 * How long a test has sat in its current stage beyond what is normal (minutes), or 0.
 * Waiting for a scheduled batch run, or for the patient, never counts as stuck.
 */
export function overdueMinutes(t: TestState, now: Date): number {
  if (t.stage === "released" || waitingForNewSample(t)) return 0;
  const cat = getTest(t.code);
  const since = enteredAt(t, t.stage);
  if (!since) return 0;
  const elapsed = (now.getTime() - since.getTime()) / 60_000;
  let expected: number;
  switch (t.stage) {
    case "registered": expected = ASSUME.collectMinutes; break;
    case "collected": expected = ASSUME.toLabMinutes; break;
    case "in_lab":
      expected = cat.mode === "batch" ? (nextBatch(since, cat.batchTimes ?? []).getTime() - since.getTime()) / 60_000 : ASSUME.queueMinutes;
      break;
    case "testing": expected = cat.runMinutes; break;
    default: {
      // Checking, approval and sending are done by people: a result that came out at
      // 10 PM is not "stuck" overnight; the clock only starts when staff are on duty.
      const minutes = t.stage === "result_ready" ? ASSUME.checkMinutes : t.stage === "verified" ? (cat.doctorReview ? ASSUME.doctorMinutes : ASSUME.authoriseMinutes) : ASSUME.releaseMinutes;
      const dueBy = staffFinish(since, minutes, ASSUME.hours);
      return Math.max(0, Math.round((now.getTime() - dueBy.getTime()) / 60_000 - 30));
    }
  }
  return Math.max(0, Math.round(elapsed - expected - 30));
}
