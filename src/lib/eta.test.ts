import { describe, expect, test } from "vitest";
import { overdueMinutes, patientMessage, reportReadyAt, testReadyAt, waitingForNewSample } from "./eta";
import type { Stage, TestState } from "./stages";

// Expected times below are worked out by hand from the mocked timings in catalog.ts
// (collect 15 min, to lab 45, queue 30, check 30, doctor approval 30 (60 for cultures), send 30;
// staff hours 07:00-21:00, Sunday 07:00-13:00), not recomputed with the code's formulas.

/** A moment in India time, written the way a person reads a clock. */
const ist = (local: string) => new Date(`${local}+05:30`);

/** A test that entered `stage` at `at` (lab clock, IST). */
function sampleTest(code: string, stage: Stage, at: string, extra: Partial<TestState> = {}): TestState {
  return {
    code, barcode: "LAB-261211-0001-EDTA", stage, repeat: false, recollect: false,
    resultVersion: 0, verifiedVersion: null, authorisedVersion: null, releasedVersion: null,
    history: [{ stage, at: ist(at).toISOString() }], ...extra,
  };
}

describe("estimates for a fresh sample", () => {
  test("1. a blood count registered at 1:30 PM is checked by 4:30 PM the same day", () => {
    const now = "2026-12-11T13:30"; // Friday
    expect(testReadyAt(sampleTest("CBC", "registered", now), ist(now))).toEqual(ist("2026-12-11T16:30"));
  });

  test("2. a thyroid test that misses the 2 PM run waits for 8 PM, and is checked when the lab opens next morning", () => {
    const now = "2026-12-11T13:30"; // reaches the bench 2:30 PM, after the 2 PM run
    expect(testReadyAt(sampleTest("TSH", "registered", now), ist(now))).toEqual(ist("2026-12-12T07:30"));
  });

  test("3. a thyroid test that reaches the lab before 2 PM makes the 2 PM run", () => {
    const now = "2026-12-11T11:00"; // reaches the bench at noon
    expect(testReadyAt(sampleTest("TSH", "registered", now), ist(now))).toEqual(ist("2026-12-11T16:30"));
  });
});

describe("report time", () => {
  test("4. the report waits for the slowest test, then an hour for doctor approval and sending", () => {
    const now = "2026-12-11T13:30";
    const tests = [sampleTest("CBC", "registered", now), sampleTest("TSH", "registered", now)];
    expect(reportReadyAt(tests, ist(now), null)).toEqual(ist("2026-12-12T08:30"));
  });

  test("5. a result that comes out after closing time is checked and released next morning", () => {
    const now = "2026-12-11T19:00"; // result out 9:30 PM, lab closes at 9 PM
    expect(reportReadyAt([sampleTest("CBC", "registered", now)], ist(now), null)).toEqual(ist("2026-12-12T08:30"));
  });

  test("6. on Sunday the lab closes at 1 PM, so an afternoon result is released on Monday", () => {
    const now = "2026-12-13T12:30"; // Sunday
    expect(reportReadyAt([sampleTest("CBC", "registered", now)], ist(now), null)).toEqual(ist("2026-12-14T08:30"));
  });

  test("7. Sunday morning is open, so Saturday night's thyroid run is released on Sunday", () => {
    const now = "2026-12-12T19:00"; // Saturday
    expect(reportReadyAt([sampleTest("TSH", "registered", now)], ist(now), null)).toEqual(ist("2026-12-13T08:30"));
  });

  test("8. a 48-hour urine culture across the weekend lands on Monday, after doctor review", () => {
    const now = "2026-12-11T13:30"; // culture done Sun 3 PM, after Sunday closing
    expect(reportReadyAt([sampleTest("URINE_CS", "registered", now)], ist(now), null)).toEqual(ist("2026-12-14T09:00"));
  });
});

describe("delays", () => {
  test("9. when the lab is running late, the estimate never shows a time in the past", () => {
    const onMachineSince = "2026-12-11T08:30"; // a 1-hour run, still not out at 1:30 PM
    const result = testReadyAt(sampleTest("CBC", "testing", onMachineSince), ist("2026-12-11T13:30"));
    expect(result).toEqual(ist("2026-12-11T14:00"));
  });

  test("10. a result waiting 2 hours for a 30-minute check is stuck by 60 minutes (after 30 minutes' grace)", () => {
    const waiting = sampleTest("CBC", "result_ready", "2026-12-11T11:30");
    expect(overdueMinutes(waiting, ist("2026-12-11T13:30"))).toBe(60);
  });

  test("11. waiting for a scheduled batch run is normal, not stuck", () => {
    const atLab = sampleTest("TSH", "in_lab", "2026-12-11T14:30"); // next run is 8 PM
    expect(overdueMinutes(atLab, ist("2026-12-11T19:00"))).toBe(0);
  });

  test("12. a test waiting for a fresh sample has no estimate, tells the patient why, and is not counted as stuck", () => {
    const needsNewTube = sampleTest("TSH", "registered", "2026-12-11T09:00", { recollect: true });
    expect(waitingForNewSample(needsNewTube)).toBe(true);
    expect(patientMessage(needsNewTube)).toBe(
      "We need a fresh sample for this test. The lab will contact you to collect it again."
    );
    expect(overdueMinutes(needsNewTube, ist("2026-12-11T18:00"))).toBe(0);
  });
});

