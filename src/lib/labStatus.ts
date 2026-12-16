import { CATALOG, type Section } from "./catalog";
import { connectDB } from "./db";
import { LabNotice, LabState, Order } from "./models";
import { runKey, type LabConditions } from "./lab";
import { istDate } from "./time";
import { toState } from "./serialize";
import { reportEta } from "./views";
import { stableWindow } from "./eta";
import { enqueue, registerJob } from "./jobs";

// Lab-wide conditions live in ONE shared document (LabState). Reading them is a single lookup by
// id, the same for every server instance: no per-server cache that can go stale. They are kept
// up to date by:
//   - notices (analyser down, cancelled runs, closed days): rewritten straight away when staff
//     change them (a handful of documents);
//   - analyser queue counts: recounted by a background job, a few seconds after scans change them.

const continuous = new Map(CATALOG.filter((t) => t.mode === "continuous").map((t) => [t.code, t.section]));
const EMPTY: LabConditions = { queue: {}, down: {}, cancelledRuns: [], closedDays: [] };

export async function loadLab(): Promise<LabConditions> {
  await connectDB();
  const s = await LabState.findById("lab").lean();
  if (!s) {
    await rebuildNotices();
    await reconcileQueues();
    return loadLab();
  }
  return {
    queue: (s.queue ?? {}) as LabConditions["queue"],
    down: (s.down ?? {}) as LabConditions["down"],
    cancelledRuns: s.cancelledRuns ?? [],
    closedDays: (s.closedDays ?? []).filter((d) => d >= istDate(new Date())),
  };
}

export async function rebuildNotices(now = new Date()) {
  const notices = await LabNotice.find({
    endedAt: null,
    $or: [
      { kind: "down" },
      { kind: "cancelled_run", runAt: { $gte: new Date(now.getTime() - 2 * 86_400_000) } },
      { kind: "closed_day", day: { $gte: istDate(now) } },
    ],
  }).lean();
  const lab = { ...EMPTY, down: {} as LabConditions["down"], cancelledRuns: [] as string[], closedDays: [] as string[] };
  for (const n of notices) {
    if (n.kind === "down" && n.section && n.until) lab.down[n.section as Section] = { until: n.until.toISOString(), reason: n.reason ?? "" };
    if (n.kind === "cancelled_run" && n.section && n.runAt) lab.cancelledRuns.push(runKey(n.section as Section, n.runAt));
    if (n.kind === "closed_day" && n.day) lab.closedDays.push(n.day);
  }
  await LabState.updateOne({ _id: "lab" }, { $set: { down: lab.down, cancelledRuns: lab.cancelledRuns, closedDays: lab.closedDays }, $inc: { version: 1 } }, { upsert: true });
}

/** Background job: tubes received and not yet on an analyser, per section. */
export async function reconcileQueues(now = new Date()) {
  const waiting = await Order.aggregate<{ _id: string; n: number }>([
    // Only recent orders: an abandoned order (patient never came back) must not count as a tube
    // waiting at the analyser for ever.
    { $match: { releasedAt: null, "tests.stage": "in_lab", createdAt: { $gte: new Date(now.getTime() - 3 * 86_400_000) } } },
    { $unwind: "$tests" },
    { $match: { "tests.stage": "in_lab" } },
    { $group: { _id: "$tests.code", n: { $sum: 1 } } },
  ]);
  const queue: Partial<Record<Section, number>> = {};
  for (const w of waiting) {
    const section = continuous.get(w._id);
    if (section) queue[section] = (queue[section] ?? 0) + w.n;
  }
  await LabState.updateOne({ _id: "lab" }, { $set: { queue, queueAt: now }, $inc: { version: 1 } }, { upsert: true });
  return queue;
}

/**
 * Background job, after a lab-wide change: recompute every open order's patient window once, in
 * batches of 500 (streamed with a cursor, never all orders in memory). Returns how many windows
 * moved: how many patients a real lab would send ONE update message to (mocked here).
 */
export async function refreshWindows(now = new Date()): Promise<{ moved: number; checked: number }> {
  const lab = await loadLab();
  let moved = 0;
  let checked = 0;
  let ops: Parameters<typeof Order.bulkWrite>[0] = [];
  const flush = async () => {
    if (ops.length) await Order.bulkWrite(ops, { ordered: false });
    moved += ops.length;
    ops = [];
  };
  for await (const o of Order.find({ releasedAt: null }).select("orderId createdAt releasedAt samples tests promise").lean().cursor({ batchSize: 500 })) {
    checked++;
    const eta = reportEta(toState(o), now, lab);
    if (!eta) continue;
    const prev = o.promise?.from ? { from: o.promise.from.toISOString(), to: o.promise.to!.toISOString(), changes: o.promise.changes ?? 0 } : null;
    const next = stableWindow(prev, eta);
    if (prev && next.from === prev.from) continue;
    ops.push({ updateOne: { filter: { _id: o._id }, update: { $set: { promise: { from: new Date(next.from), to: new Date(next.to), changes: next.changes } } } } });
    if (ops.length >= 500) await flush();
  }
  await flush();
  return { moved, checked };
}

registerJob("refresh_windows", () => refreshWindows());
registerJob("reconcile_queues", () => reconcileQueues());

/** Scans that move tubes onto or off analysers: recount queues a few seconds later (merged). */
export const queueChangedBy = new Set(["receive", "load", "result_out", "repeat", "reject", "collect"]);
export const scheduleQueueRecount = () => enqueue("reconcile_queues", { key: "reconcile_queues", delayMs: 5_000 });
export const scheduleWindowRefresh = () => enqueue("refresh_windows", { key: "refresh_windows" });
