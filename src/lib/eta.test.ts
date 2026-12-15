import { describe, expect, test } from "vitest";
import { overdueMinutes, patientMessage, reportReadyAt, testReadyAt, testReleaseAt, waitingForNewSample } from "./eta";
import { NORMAL_LAB, runKey, type LabConditions } from "./lab";
import type { Stage, TestState } from "./stages";

// Expected times below are worked out by hand from the mocked timings in catalog.ts
// (collect 15 min, to lab 45, queue 30, check 30, doctor approval 30 (60 for cultures), send 30;
// staff hours 07:00-21:00, Sunday 07:00-13:00; doctor 09:00-19:00, Sunday 09:00-12:00),
// not recomputed with the code's formulas.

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
  test("4. the report waits for the slowest test, then for the doctor (from 9 AM) and sending", () => {
    const now = "2026-12-11T13:30"; // thyroid checked Sat 7:30, doctor approves 9:00-9:30, sent by 10:00
    const tests = [sampleTest("CBC", "registered", now), sampleTest("TSH", "registered", now)];
    expect(reportReadyAt(tests, ist(now), null)).toEqual(ist("2026-12-12T10:00"));
  });

  test("5. a result that comes out after closing time is checked and released next morning", () => {
    const now = "2026-12-11T19:00"; // result out 9:30 PM, lab closes at 9 PM; checked 7:30, approved 9:30, sent 10:00
    expect(reportReadyAt([sampleTest("CBC", "registered", now)], ist(now), null)).toEqual(ist("2026-12-12T10:00"));
  });

  test("6. on Sunday the lab closes at 1 PM, so an afternoon result is released on Monday", () => {
    const now = "2026-12-13T12:30"; // Sunday; result 3 PM, checked Mon 7:30, approved 9:30, sent 10:00
    expect(reportReadyAt([sampleTest("CBC", "registered", now)], ist(now), null)).toEqual(ist("2026-12-14T10:00"));
  });

  test("7. Sunday morning is open, so Saturday night's thyroid run is released on Sunday", () => {
    const now = "2026-12-12T19:00"; // Saturday; 8 PM run, checked Sun 7:30, doctor 9:00-9:30, sent 10:00
    expect(reportReadyAt([sampleTest("TSH", "registered", now)], ist(now), null)).toEqual(ist("2026-12-13T10:00"));
  });

  test("8. a 48-hour urine culture across the weekend lands on Monday, after doctor review", () => {
    const now = "2026-12-11T13:30"; // culture done Sun 3 PM, after Sunday closing; checked Mon 7:30, doctor 9-10, sent 10:30
    expect(reportReadyAt([sampleTest("URINE_CS", "registered", now)], ist(now), null)).toEqual(ist("2026-12-14T10:30"));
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

describe("lab-wide conditions (B. estimates, cases 7, 8, 25)", () => {
  const lab = (c: Partial<LabConditions>): LabConditions => ({ ...NORMAL_LAB, ...c });

  test("7. a long queue at the analyser pushes the estimate back", () => {
    const atLab = sampleTest("CBC", "in_lab", "2026-12-11T10:00");
    // 30 tubes ahead at 40 an hour = 45 min wait (not the usual 30): on the machine 10:45, out 11:45, checked 12:15
    expect(testReadyAt(atLab, ist("2026-12-11T10:00"), lab({ queue: { Haematology: 30 } }))).toEqual(ist("2026-12-11T12:15"));
  });

  test("7. an analyser that is down holds its tests until the repair time, and they are not 'stuck'", () => {
    const atLab = sampleTest("CBC", "in_lab", "2026-12-11T10:00");
    const down = lab({ down: { Haematology: { until: ist("2026-12-11T13:00").toISOString(), reason: "service" } } });
    // back at 1 PM, queue 30, run 60 -> 2:30 PM, checked 3:00 PM
    expect(testReadyAt(atLab, ist("2026-12-11T11:00"), down)).toEqual(ist("2026-12-11T15:00"));
    expect(overdueMinutes(atLab, ist("2026-12-11T15:00"), down)).toBe(0);
    expect(patientMessage(atLab, undefined, down)).toContain("being repaired");
  });

  test("8. a cancelled batch run moves its tests to the next run", () => {
    const atLab = sampleTest("TSH", "in_lab", "2026-12-11T12:00");
    const cancelled = lab({ cancelledRuns: [runKey("Hormones", ist("2026-12-11T14:00"))] });
    expect(testReadyAt(atLab, ist("2026-12-11T12:00"))).toEqual(ist("2026-12-11T16:30")); // normally the 2 PM run
    // 8 PM run, out 10 PM after closing, checked next morning 7:30
    expect(testReadyAt(atLab, ist("2026-12-11T12:00"), cancelled)).toEqual(ist("2026-12-12T07:30"));
  });

  test("25. approval waits for the doctor: a result checked at 7:30 PM is approved next morning", () => {
    const checked = sampleTest("CBC", "verified", "2026-12-11T19:30"); // doctor left at 7 PM
    expect(testReleaseAt(checked, ist("2026-12-11T19:30"))).toEqual(ist("2026-12-12T10:00"));
  });

  test("25. nothing staff-run happens on a day the lab is closed", () => {
    const now = "2026-12-24T19:00"; // Thursday; result out 9:30 PM; Friday 25 Dec closed
    const closed = lab({ closedDays: ["2026-12-25"] });
    expect(reportReadyAt([sampleTest("CBC", "registered", now)], ist(now), null)).toEqual(ist("2026-12-25T10:00"));
    expect(reportReadyAt([sampleTest("CBC", "registered", now)], ist(now), null, closed)).toEqual(ist("2026-12-26T10:00"));
  });
});
