import { CATALOG, CONTAINER_CODE, CONTAINER_LABEL, getTest, LAB_POLICY, SECTIONS, type Section } from "./catalog";
import { STAGES, STAGE_LABEL, scanPointFor, stageIndex, type Actor, type OrderState, type Role, type SampleState, type Stage, type TestState } from "./stages";

// Every change to an order goes through applyEvent(): one place that checks who may do
// what, which transitions are allowed, and what happens to history. It is a pure function
// (no database, no clock of its own), so every rule below is unit-tested.

export type EventType =
  | "collect" // collection: tube taken from the patient (identity check required)
  | "receive" // lab reception: tube arrived
  | "load" // a section's analyser: run started
  | "result_out" // a section's analyser: result produced (new result version)
  | "verify" // technician: result checked
  | "repeat" // technician: run the test again
  | "send_back" // doctor: re-check without re-running
  | "authorise" // doctor: approve this result version
  | "release" // send an authorised result to the patient
  | "amend" // correct a result after checking: new version, approvals void
  | "critical" // technician/doctor: the result is dangerously abnormal and must be phoned through
  | "critical_called" // the call was made: who was told, by whom, when
  | "flag" // anyone handling the tube: possible problem, with a reason
  | "clear_flag" // lab: the flagged tube is fine
  | "reject"; // lab: the tube is unusable; a replacement tube is created

export type LabEvent = {
  eventId: string; // generated on the device: replays and retries are recognised by it
  type: EventType;
  barcode?: string; // tube barcode (most events)
  testCode?: string; // per-test events
  section?: Section; // load / result_out
  last4?: string; // collect: last 4 digits of the phone, said by the patient
  reason?: string; // flag / reject / amend / send_back
  // Per-test decisions: the result version the person was looking at when they decided. If the
  // result has changed since (re-run, corrected), the decision is refused rather than applied to
  // a result they never saw. Event ids stop DUPLICATES; this stops CONFLICTING decisions.
  basedOnVersion?: number;
  deviceTime: string; // when it happened on the device (may be hours before it reaches us)
  actor: Actor;
};

// `toCollect`: after a collection scan, the order's other tubes still waiting to be collected,
// so the agent doesn't leave with the blood tube and forget the urine pot.
export type Outcome = { ok: boolean; changed: boolean; message: string; toCollect?: string[] };

// Who may do what. Checked on the server for every event, whatever the screen shows.
export const PERMISSIONS: Record<EventType, Role[]> = {
  collect: ["collector", "desk", "technician"],
  receive: ["technician", "desk"],
  load: ["technician"],
  result_out: ["technician"],
  verify: ["technician"],
  repeat: ["technician"],
  send_back: ["doctor"],
  authorise: ["doctor"],
  release: ["desk", "doctor"],
  amend: ["technician", "doctor"],
  critical: ["technician", "doctor"],
  critical_called: ["technician", "doctor"], // the lab phones critical results; the desk has no clinical detail
  flag: ["collector", "desk", "technician", "doctor"],
  clear_flag: ["technician", "doctor"],
  reject: ["technician", "doctor"],
};

export const MAX_CLOCK_SKEW_MIN = 5;

/** Device clocks can be wrong. A time in the future, or before the order existed, is not trusted. */
export function trustedTime(deviceTime: string, serverNow: Date, orderCreatedAt: string): { at: string; note?: string } {
  const d = new Date(deviceTime);
  const created = new Date(orderCreatedAt).getTime();
  if (Number.isNaN(d.getTime())) return { at: serverNow.toISOString(), note: "device time missing" };
  if (d.getTime() > serverNow.getTime() + MAX_CLOCK_SKEW_MIN * 60_000 || d.getTime() < created - 60 * 60_000) {
    return { at: serverNow.toISOString(), note: "device clock looked wrong; server time used" };
  }
  return { at: d.toISOString() };
}

export function orderIdOf(barcode: string): string {
  // LAB-261215-0003-EDTA2 -> LAB-261215-0003
  const m = barcode.trim().toUpperCase().match(/^(LAB-\d{6}-\d{4})(?:-[A-Z]+\d*)?$/);
  return m ? m[1] : barcode.trim().toUpperCase();
}

/** Builds a new order: one tube per container type, every test linked to its tube. */
export function newOrder(orderId: string, codes: string[], createdAt: string): OrderState {
  const containers = [...new Set(codes.map((c) => getTest(c).container))];
  const samples: SampleState[] = containers.map((container) => ({
    barcode: `${orderId}-${CONTAINER_CODE[container]}`,
    container,
    status: "registered",
  }));
  const tests: TestState[] = codes.map((code) => ({
    code,
    barcode: samples.find((s) => s.container === getTest(code).container)!.barcode,
    stage: "registered",
    repeat: false,
    recollect: false,
    resultVersion: 0,
    verifiedVersion: null,
    authorisedVersion: null,
    releasedVersion: null,
    history: [{ stage: "registered", at: createdAt }],
  }));
  return { orderId, createdAt, releasedAt: null, samples, tests };
}

const refuse = (message: string): Outcome => ({ ok: false, changed: false, message });
const noop = (message: string): Outcome => ({ ok: true, changed: false, message });

function nextBarcode(order: OrderState, old: string): string {
  // EDTA -> EDTA2 -> EDTA3 ... (the tube code stays, the number counts the attempts)
  const base = old.replace(/\d+$/, "");
  let n = 2;
  while (order.samples.some((s) => s.barcode === `${base}${n}`)) n++;
  return `${base}${n}`;
}

/** Moves a test forward to `to`, filling in steps nobody scanned (marked, never invented as real scans). */
function advance(t: TestState, to: Stage, at: string, by: string, missed: Set<string>, note?: string) {
  const from = stageIndex(t.stage);
  for (let i = from + 1; i < stageIndex(to); i++) {
    t.history.push({ stage: STAGES[i], at, note: "scan missed", by });
    missed.add(scanPointFor(STAGES[i], getTest(t.code).section));
  }
  t.stage = to;
  t.history.push({ stage: to, at, by, ...(note ? { note } : {}) });
}

/**
 * Applies one event to an order. Returns a NEW order (the input is not modified) and an outcome.
 * Rules: forward-only stages; scanning twice is harmless; a replaced or flagged tube cannot be
 * worked on; approvals belong to one result version; release needs the current version approved.
 */
export function applyEvent(input: OrderState, ev: LabEvent, ctx: { now: Date; phone: string }): { order: OrderState; outcome: Outcome } {
  const order: OrderState = structuredClone(input);
  const result = (outcome: Outcome) => ({ order: outcome.changed ? order : input, outcome });

  if (!PERMISSIONS[ev.type].includes(ev.actor.role)) {
    return result(refuse(`${ev.actor.name} (${ev.actor.role}) is not allowed to ${ev.type.replace("_", " ")}.`));
  }
  const { at, note: timeNote } = trustedTime(ev.deviceTime, ctx.now, order.createdAt);
  const by = ev.actor.name;
  const missed = new Set<string>();

  // ---- per-tube events -------------------------------------------------------------------
  if (["collect", "receive", "load", "result_out", "flag", "clear_flag", "reject"].includes(ev.type)) {
    const code = (ev.barcode ?? "").trim().toUpperCase();
    const sample = order.samples.find((s) => s.barcode === code);
    if (!sample) {
      return result(refuse(code === order.orderId ? `Scan a tube label (${order.samples.map((s) => s.barcode).join(", ")}), not the order number.` : `${code || "That code"} is not a tube of ${order.orderId}.`));
    }
    if (sample.status === "rejected") {
      return result(refuse(`${sample.barcode} was rejected (${sample.rejection?.reason}) and replaced by ${sample.replacedBy}. Use the new tube.`));
    }
    const tubeTests = order.tests.filter((t) => t.barcode === sample.barcode);

    if (ev.type === "flag") {
      if (!ev.reason) return result(refuse("Pick a reason for the flag."));
      if (sample.status === "flagged") return result(noop(`${sample.barcode} is already flagged (${sample.flag?.reason}).`));
      sample.statusBeforeFlag = sample.status;
      sample.status = "flagged";
      sample.flag = { reason: ev.reason, by, at };
      return result({ ok: true, changed: true, message: `${sample.barcode} flagged: ${ev.reason}. Lab staff must confirm or clear it before it is used.` });
    }
    if (ev.type === "clear_flag") {
      if (sample.status !== "flagged") return result(noop(`${sample.barcode} is not flagged.`));
      sample.status = sample.statusBeforeFlag ?? "registered";
      sample.flag = undefined;
      sample.statusBeforeFlag = undefined;
      return result({ ok: true, changed: true, message: `${sample.barcode}: flag cleared, tube can be used.` });
    }
    if (ev.type === "reject") {
      const reason = ev.reason || sample.flag?.reason;
      if (!reason) return result(refuse("Pick a reason for rejecting the tube."));
      const affected = tubeTests.filter((t) => stageIndex(t.stage) < stageIndex("verified"));
      if (affected.length === 0) return result(noop(`${sample.barcode}: every test on this tube is already checked; nothing to recollect.`));
      const replacement: SampleState = { barcode: nextBarcode(order, sample.barcode), container: sample.container, status: "registered", replaces: sample.barcode };
      sample.status = "rejected";
      sample.rejection = { reason, by, at };
      sample.replacedBy = replacement.barcode;
      sample.flag = undefined;
      order.samples.push(replacement);
      for (const t of affected) {
        t.barcode = replacement.barcode;
        t.stage = "registered";
        t.recollect = true;
        t.repeat = false;
        t.history.push({ stage: "registered", at, by, note: `tube ${sample.barcode} rejected (${reason}); new tube ${replacement.barcode}` });
      }
      return result({ ok: true, changed: true, message: `${sample.barcode} rejected (${reason}). New label ${replacement.barcode} for ${affected.map((t) => getTest(t.code).name).join(", ")}. Contact the patient.` });
    }
    if (sample.status === "flagged") {
      return result(refuse(`${sample.barcode} is flagged (${sample.flag?.reason}). A technician must confirm or clear it first.`));
    }

    if (ev.type === "collect") {
      // Two identifiers: the barcode AND something only the right patient knows.
      if (!ev.last4 || !ctx.phone.endsWith(ev.last4)) {
        return result(refuse(`Identity check failed for ${sample.barcode}: the last 4 digits don't match this order. Check the patient and the label.`));
      }
      if (sample.status !== "registered") {
        // Offline collection synced after the lab already scanned the tube: the lab's scan filled in
        // "collected" as missed. Record the real collection (time, person, identity confirmed).
        // Also how the lab confirms identity for a tube that arrived without a collection scan:
        // a technician asks or phones the patient and scans the tube at Collection with the digits.
        const filled = tubeTests.flatMap((t) => t.history.filter((h) => h.stage === "collected" && h.note === "scan missed"));
        if (filled.length === 0 && !sample.identityPending) return result(noop(`${sample.barcode} was already collected.`));
        for (const h of filled) {
          h.at = at;
          h.by = by;
          h.note = "identity confirmed later";
        }
        sample.identityPending = undefined;
        return result({ ok: true, changed: true, message: `${sample.barcode}: patient identity confirmed. The tube can now be tested.` });
      }
      sample.status = "collected";
      for (const t of tubeTests) {
        if (stageIndex(t.stage) < stageIndex("collected")) advance(t, "collected", at, by, missed, timeNote);
        t.recollect = false;
      }
      const toCollect = order.samples.filter((s) => s.status === "registered").map((s) => s.barcode);
      const left = order.samples
        .filter((s) => s.status === "registered")
        .map((s) => `${s.barcode} (${CONTAINER_LABEL[s.container]})`);
      return result({
        ok: true,
        changed: true,
        toCollect,
        message:
          `${sample.barcode} collected (${tubeTests.map((t) => getTest(t.code).name).join(", ")}).` +
          (left.length ? ` Still to collect from this patient: ${left.join(", ")}.` : " All tubes for this order are collected."),
      });
    }

    // A replacement tube must go through collection (with the identity check) before anything else.
    if (sample.status === "registered" && sample.replaces) {
      return result(refuse(`${sample.barcode} is a replacement tube that has not been collected yet. Scan it at collection first.`));
    }

    if (ev.type === "receive") {
      if (sample.status === "received") return result(noop(`${sample.barcode} was already received.`));
      // Never scanned at collection: nobody checked whose sample this is. Accept the tube (it is
      // physically here, and an offline collection scan may still be on its way) but hold it.
      const unchecked = sample.status === "registered";
      sample.status = "received";
      if (unchecked) sample.identityPending = true;
      for (const t of tubeTests) if (stageIndex(t.stage) < stageIndex("in_lab")) advance(t, "in_lab", at, by, missed, timeNote);
      return result({
        ok: true,
        changed: true,
        message: unchecked
          ? `${sample.barcode} received but ON HOLD: it was never scanned at collection, so the patient's identity is not confirmed. Before testing, scan it at Collection with the patient's last 4 phone digits (ask or call the patient).`
          : `${sample.barcode} received${missedText(missed)}.`,
      });
    }

    // Testing a tube whose owner was never confirmed risks a result on the wrong patient.
    if (sample.status === "registered" || sample.identityPending) {
      return result(refuse(`${sample.barcode} can't be tested yet: the patient's identity was never confirmed at collection. Scan it at Collection with the patient's last 4 phone digits first.`));
    }

    // load / result_out: only this section's tests on this tube
    if (!ev.section || !SECTIONS.includes(ev.section)) return result(refuse("Pick a section."));
    const sectionTests = tubeTests.filter((t) => getTest(t.code).section === ev.section);
    if (sectionTests.length === 0) return result(refuse(`${sample.barcode} has no ${ev.section} tests.`));
    if (sample.status !== "received") sample.status = "received";
    const target: Stage = ev.type === "load" ? "testing" : "result_ready";
    const moved: string[] = [];
    for (const t of sectionTests) {
      if (stageIndex(t.stage) >= stageIndex(target)) continue; // already there or past: scanning again changes nothing
      advance(t, target, at, by, missed, timeNote);
      if (target === "result_ready") t.resultVersion += 1; // a new result exists
      moved.push(getTest(t.code).name);
    }
    if (moved.length === 0) {
      return result(noop(`Nothing to move for ${sample.barcode} at ${ev.section}: ${sectionTests.map((t) => `${getTest(t.code).name} is ${STAGE_LABEL[t.stage]}`).join("; ")}.`));
    }
    return result({ ok: true, changed: true, message: `${sample.barcode}: ${moved.join(", ")} → ${STAGE_LABEL[target]}${missedText(missed)}.` });
  }

  // ---- per-test events ---------------------------------------------------------------------
  const t = order.tests.find((x) => x.code === ev.testCode);
  if (!t) return result(refuse(`Test ${ev.testCode ?? "?"} is not part of ${order.orderId}.`));
  const name = getTest(t.code).name;
  const tube = order.samples.find((s) => s.barcode === t.barcode);
  if (tube?.status === "flagged") return result(refuse(`${name}: tube ${tube.barcode} is flagged (${tube.flag?.reason}). Resolve the flag first.`));
  if (ev.basedOnVersion !== undefined && ev.basedOnVersion !== t.resultVersion) {
    return result(
      refuse(`${name}: the result changed while you were looking at it (you saw v${ev.basedOnVersion}, it is now v${t.resultVersion}). Nothing was changed; reload and check the current result.`)
    );
  }

  switch (ev.type) {
    case "verify":
      if (t.stage === "verified" && t.verifiedVersion === t.resultVersion) return result(noop(`${name} result v${t.resultVersion} is already checked.`));
      if (t.stage !== "result_ready") return result(refuse(`${name} has no result waiting to be checked (it is ${STAGE_LABEL[t.stage]}).`));
      t.verifiedVersion = t.resultVersion;
      advance(t, "verified", at, by, missed);
      return result({ ok: true, changed: true, message: `${name}: result v${t.resultVersion} checked; waiting for the doctor.` });

    case "repeat":
      if (t.stage !== "result_ready") return result(refuse(`${name} can only be repeated while its result is being checked.`));
      t.repeat = true;
      t.stage = "in_lab";
      t.history.push({ stage: "in_lab", at, by, note: `repeat requested${ev.reason ? `: ${ev.reason}` : ""}` });
      return result({ ok: true, changed: true, message: `${name} sent back to the bench for a repeat run.` });

    case "send_back":
      if (t.stage !== "verified") return result(refuse(`${name} is not waiting for the doctor.`));
      t.verifiedVersion = null;
      t.stage = "result_ready";
      t.history.push({ stage: "result_ready", at, by, note: `doctor asked for a re-check${ev.reason ? `: ${ev.reason}` : ""}` });
      return result({ ok: true, changed: true, message: `${name} sent back for re-checking (no re-run needed).` });

    case "authorise":
      if (t.stage === "authorised" && t.authorisedVersion === t.resultVersion) return result(noop(`${name} v${t.resultVersion} is already approved.`));
      if (t.stage !== "verified" || t.verifiedVersion !== t.resultVersion) return result(refuse(`${name} needs a checked result before the doctor can approve it.`));
      t.authorisedVersion = t.resultVersion;
      advance(t, "authorised", at, by, missed);
      return result({ ok: true, changed: true, message: `${name}: result v${t.resultVersion} approved.` });

    case "critical":
      if (t.resultVersion === 0 || stageIndex(t.stage) < stageIndex("result_ready")) return result(refuse(`${name} has no result yet.`));
      if (!ev.reason) return result(refuse("Say what is critical (e.g. which value and how high)."));
      if (t.critical && t.critical.version === t.resultVersion) return result(noop(`${name} is already marked critical.`));
      t.critical = { version: t.resultVersion, reason: ev.reason, by, at };
      t.history.push({ stage: t.stage, at, by, note: `CRITICAL result: ${ev.reason}` });
      return result({ ok: true, changed: true, message: `${name} marked CRITICAL. Phone the referring doctor or the patient now, then log the call.` });

    case "critical_called":
      if (!t.critical) return result(refuse(`${name} is not marked critical.`));
      if (t.critical.calledAt) return result(noop(`The call for ${name} was already logged (${t.critical.calledWho}).`));
      if (!ev.reason) return result(refuse("Say who was told (name and role), e.g. \"Dr. Mehta, referring doctor; read back confirmed\"."));
      t.critical = { ...t.critical, calledAt: at, calledBy: by, calledWho: ev.reason };
      t.history.push({ stage: t.stage, at, by, note: `critical result phoned to ${ev.reason}` });
      return result({ ok: true, changed: true, message: `Call logged for ${name}: ${ev.reason}.` });

    case "release": {
      if (t.stage === "released" && t.releasedVersion === t.resultVersion) return result(noop(`${name} v${t.resultVersion} was already sent.`)); // a double click sends nothing twice
      if (t.critical && !t.critical.calledAt)
        return result(refuse(`${name} is a CRITICAL result. Phone the referring doctor or the patient and log the call before sending the report.`));
      if (t.stage !== "authorised" || t.authorisedVersion !== t.resultVersion) return result(refuse(`${name} cannot be sent: the current result (v${t.resultVersion}) is not approved by a doctor.`));
      if (!LAB_POLICY.partialRelease) {
        const notReady = order.tests.filter((x) => x !== t && !(x.stage === "authorised" || x.stage === "released"));
        if (notReady.length) return result(refuse(`Lab policy sends full reports only; ${notReady.length} test(s) are not approved yet.`));
      }
      t.releasedVersion = t.resultVersion;
      advance(t, "released", at, by, missed);
      if (order.tests.every((x) => x.stage === "released")) order.releasedAt = at;
      return result({ ok: true, changed: true, message: `${name} v${t.resultVersion} sent to the patient${order.releasedAt ? "; the order is complete" : ""}.` });
    }

    case "amend":
      if (stageIndex(t.stage) < stageIndex("verified")) return result(refuse(`${name} has no checked result to correct.`));
      if (!ev.reason) return result(refuse("Give a reason for the correction."));
      t.resultVersion += 1;
      t.verifiedVersion = null;
      t.authorisedVersion = null;
      t.stage = "result_ready";
      t.history.push({ stage: "result_ready", at, by, note: `result corrected to v${t.resultVersion}: ${ev.reason}; needs checking and approval again` });
      order.releasedAt = null;
      return result({ ok: true, changed: true, message: `${name} corrected (v${t.resultVersion}). Earlier approval no longer counts; it must be checked and approved again.` });
  }
  return result(refuse("Unknown action."));
}

function missedText(missed: Set<string>): string {
  return missed.size ? ` (missed scan filled in: ${[...missed].join(", ")})` : "";
}

export const ALL_CODES = CATALOG.map((c) => c.code);
