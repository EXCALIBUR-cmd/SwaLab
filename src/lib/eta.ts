import { ASSUME, getTest } from "./catalog";
import { addMinutes, nextBatch, staffFinish } from "./time";
import { stageIndex, type TestState } from "./stages";

// When did this test enter `stage`? (latest entry, because a repeat re-enters stages)
function enteredAt(t: TestState, stage: TestState["stage"]): Date | null {
  for (let i = t.history.length - 1; i >= 0; i--) {
    if (t.history[i].stage === stage) return new Date(t.history[i].at);
  }
  return null;
}

/**
 * Estimated time this test's result will be ready (checked), from where it is NOW.
 * The estimate is rebuilt from the current stage on every call, so it moves
 * when something real happens (a missed batch, a repeat run) instead of being a fixed promise.
 */
export function testReadyAt(t: TestState, now: Date): Date {
  const cat = getTest(t.code);
  const idx = stageIndex(t.stage);
  if (t.stage === "done") return enteredAt(t, "done") ?? now;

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
  if (t.stage === "checking") {
    resultOut = enteredAt(t, "checking") ?? now;
  } else if (t.stage === "testing") {
    const started = enteredAt(t, "testing") ?? now;
    resultOut = addMinutes(started, cat.runMinutes);
  } else if (cat.mode === "batch") {
    const run = nextBatch(atBench, cat.batchTimes ?? []);
    resultOut = addMinutes(run, cat.runMinutes);
  } else {
    resultOut = addMinutes(atBench, ASSUME.queueMinutes + cat.runMinutes);
  }
  if (resultOut < now) resultOut = now; // running late: never show a time in the past

  // 3. Technician check, only while staff are on duty.
  return staffFinish(resultOut, ASSUME.checkMinutes, ASSUME.hours);
}

/** Whole report: the slowest test, plus doctor review if any test needs it, plus release. */
export function reportReadyAt(tests: TestState[], now: Date, releasedAt: string | null): Date {
  if (releasedAt) return new Date(releasedAt);
  const latest = Math.max(...tests.map((t) => testReadyAt(t, now).getTime()));
  const doctor = tests.some((t) => getTest(t.code).doctorReview) ? ASSUME.doctorMinutes : 0;
  // Doctor review and release are done by people, so they also respect opening hours.
  const earliest = new Date(Math.max(latest, now.getTime()));
  return staffFinish(earliest, doctor + ASSUME.releaseMinutes, ASSUME.hours);
}

/**
 * A test whose tube was unusable has no honest estimate: it depends on when the
 * patient comes back. So we show "waiting for a new sample" instead of a time.
 */
export function waitingForNewSample(t: TestState): boolean {
  return t.recollect && t.stage === "registered";
}

/** Plain-language line for patients. No medical terms, no results. */
export function patientMessage(t: TestState): string {
  const cat = getTest(t.code);
  if (waitingForNewSample(t)) {
    return "We need a fresh sample for this test. The lab will contact you to collect it again.";
  }
  if (t.repeat && t.stage !== "done") {
    return "We are running this test again to double-check the result. This is a routine quality step.";
  }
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
    case "checking":
      return "The test is finished. A technician is checking the result.";
    case "done":
      return "This test is complete.";
  }
}

/**
 * How long a test has sat in its current stage beyond what is normal (minutes), or 0.
 * Waiting for a scheduled batch run is normal, so it never counts as stuck.
 * This is what tells the front desk WHERE a delay is happening.
 */
export function overdueMinutes(t: TestState, now: Date): number {
  if (t.stage === "done" || waitingForNewSample(t)) return 0; // waiting on the patient, not the lab
  const cat = getTest(t.code);
  const since = enteredAt(t, t.stage);
  if (!since) return 0;
  const elapsed = (now.getTime() - since.getTime()) / 60_000;
  let expected: number;
  switch (t.stage) {
    case "registered": expected = ASSUME.collectMinutes; break;
    case "collected": expected = ASSUME.toLabMinutes; break;
    case "in_lab":
      if (cat.mode === "batch") {
        const run = nextBatch(since, cat.batchTimes ?? []);
        expected = (run.getTime() - since.getTime()) / 60_000;
      } else expected = ASSUME.queueMinutes;
      break;
    case "testing": expected = cat.runMinutes; break;
    case "checking": expected = ASSUME.checkMinutes; break;
  }
  const grace = 30;
  return Math.max(0, Math.round(elapsed - expected - grace));
}
