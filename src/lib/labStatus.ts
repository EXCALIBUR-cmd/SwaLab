import { CATALOG, type Section } from "./catalog";
import { LabNotice, Order } from "./models";
import { runKey, type LabConditions } from "./lab";
import { istDate } from "./time";
import { toState } from "./serialize";
import { reportEta } from "./views";
import { stableWindow } from "./eta";

const continuous = new Map(CATALOG.filter((t) => t.mode === "continuous").map((t) => [t.code, t.section]));

// Every patient page polls every 10 seconds, so lab conditions are cached briefly per server
// instance. A change made through /api/lab clears it at once; other instances catch up in 15 s.
let cached: { at: number; lab: LabConditions } | null = null;
const CACHE_MS = 15_000;
export function forgetLab() {
  cached = null;
}

/** Reads the current lab-wide conditions (server only). */
export async function loadLab(now = new Date()): Promise<LabConditions> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.lab;
  const lab = await readLab(now);
  cached = { at: Date.now(), lab };
  return lab;
}

async function readLab(now: Date): Promise<LabConditions> {
  const [notices, waiting] = await Promise.all([
    LabNotice.find({
      endedAt: null,
      $or: [
        { kind: "down" },
        { kind: "cancelled_run", runAt: { $gte: new Date(now.getTime() - 2 * 86_400_000) } },
        { kind: "closed_day", day: { $gte: istDate(now) } },
      ],
    }).lean(),
    // Tubes at the lab and not yet on an analyser, per test: the queue in front of the next tube.
    Order.aggregate<{ _id: string; n: number }>([
      // Only recent orders: an abandoned order (patient never came back) must not count as a tube
      // waiting at the analyser for ever.
      { $match: { releasedAt: null, "tests.stage": "in_lab", createdAt: { $gte: new Date(now.getTime() - 3 * 86_400_000) } } },
      { $unwind: "$tests" },
      { $match: { "tests.stage": "in_lab" } },
      { $group: { _id: "$tests.code", n: { $sum: 1 } } },
    ]),
  ]);
  const lab: LabConditions = { queue: {}, down: {}, cancelledRuns: [], closedDays: [] };
  for (const w of waiting) {
    const section = continuous.get(w._id);
    if (section) lab.queue[section] = (lab.queue[section] ?? 0) + w.n;
  }
  for (const n of notices) {
    if (n.kind === "down" && n.section && n.until) lab.down[n.section as Section] = { until: n.until.toISOString(), reason: n.reason ?? "" };
    if (n.kind === "cancelled_run" && n.section && n.runAt) lab.cancelledRuns.push(runKey(n.section as Section, n.runAt));
    if (n.kind === "closed_day" && n.day) lab.closedDays.push(n.day);
  }
  return lab;
}

/**
 * After a lab-wide change (analyser down, run cancelled, day closed), recompute every open order's
 * patient window once. Returns how many windows moved, i.e. how many patients a real lab would
 * send ONE update message to (mocked here), instead of each patient finding out on refresh.
 */
export async function refreshWindows(lab: LabConditions, now = new Date()): Promise<{ moved: number; checked: number }> {
  const open = await Order.find({ releasedAt: null }).lean();
  const ops = [];
  for (const o of open) {
    const eta = reportEta(toState(o), now, lab);
    if (!eta) continue;
    const prev = o.promise?.from ? { from: o.promise.from.toISOString(), to: o.promise.to!.toISOString(), changes: o.promise.changes ?? 0 } : null;
    const next = stableWindow(prev, eta);
    if (prev && next.from === prev.from) continue;
    ops.push({ updateOne: { filter: { _id: o._id }, update: { $set: { promise: { from: new Date(next.from), to: new Date(next.to), changes: next.changes } } } } });
  }
  if (ops.length) await Order.bulkWrite(ops);
  return { moved: ops.length, checked: open.length };
}
