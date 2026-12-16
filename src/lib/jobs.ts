import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { connectDB } from "./db";
import { Job } from "./models";

// Background jobs (outbox pattern). A request that needs heavy work (recalculating every open
// order, recounting analyser queues) only records a job and returns at once. Jobs are then run
// after the response, by whichever server instance claims them first:
//   - claiming is one atomic findOneAndUpdate that sets a lease, so two instances can never run
//     the same job; a crashed run's lease expires and the job is picked up again;
//   - jobs with the same key are merged while queued (ten scans in a row = one recount);
//   - failures retry with exponential backoff, then stop as "failed" for someone to look at;
//   - a daily scheduled call (/api/jobs/run) is the safety net if no request comes along.

export const LEASE_MS = 60_000;
export const MAX_ATTEMPTS = 5;

/** 20 s, 40 s, 80 s, 160 s ... capped at 15 minutes. */
export const backoffMs = (attempts: number) => Math.min(15 * 60_000, 10_000 * 2 ** attempts);

type Handler = () => Promise<unknown>;
const handlers = new Map<string, Handler>();
export function registerJob(type: string, handler: Handler) {
  handlers.set(type, handler);
}

export async function enqueue(type: string, opts: { key?: string; delayMs?: number } = {}, now = new Date()) {
  await connectDB();
  try {
    await Job.create({ _id: randomUUID(), type, key: opts.key ?? null, runAt: new Date(now.getTime() + (opts.delayMs ?? 0)) });
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err; // same key already queued: merged
  }
}

export async function claimNext(now = new Date()) {
  return Job.findOneAndUpdate(
    { $or: [{ status: "queued", runAt: { $lte: now } }, { status: "running", lockedUntil: { $lt: now } }] },
    { $set: { status: "running", lockedUntil: new Date(now.getTime() + LEASE_MS) }, $inc: { attempts: 1 } },
    { sort: { runAt: 1 }, returnDocument: "after" }
  ).lean();
}

/** Runs due jobs until none are left, `maxJobs` have run, or the time budget is used up. */
export async function drainJobs(opts: { maxJobs?: number; budgetMs?: number } = {}) {
  await connectDB();
  const started = Date.now();
  const results: { id: string; type: string; ok: boolean; error?: string }[] = [];
  while (results.length < (opts.maxJobs ?? 10) && Date.now() - started < (opts.budgetMs ?? 8_000)) {
    const job = await claimNext();
    if (!job) break;
    const handler = handlers.get(job.type);
    try {
      if (!handler) throw new Error(`No handler for job type ${job.type}`);
      const result = await handler();
      await Job.updateOne({ _id: job._id, status: "running" }, { $set: { status: "done", doneAt: new Date(), lockedUntil: null, result: result ?? null } });
      results.push({ id: job._id, type: job.type, ok: true });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const failed = job.attempts >= MAX_ATTEMPTS;
      try {
        await Job.updateOne(
          { _id: job._id, status: "running" },
          { $set: { status: failed ? "failed" : "queued", runAt: new Date(Date.now() + backoffMs(job.attempts)), lockedUntil: null, lastError: error.slice(0, 500) } }
        );
      } catch (e) {
        // A newer job with the same key is already queued and will do this work.
        if ((e as { code?: number }).code !== 11000) throw e;
        await Job.updateOne({ _id: job._id }, { $set: { status: "done", doneAt: new Date(), lastError: "merged into a newer job" } });
      }
      results.push({ id: job._id, type: job.type, ok: false, error });
    }
  }
  return results;
}

/** Runs work after the response is sent (Next.js after()); falls back to fire-and-forget outside a request. */
export function inBackground(work: () => Promise<unknown>) {
  if (process.env.SWALAB_BACKGROUND === "manual") return; // integration tests run jobs explicitly
  const safe = () => work().catch((err) => console.error("background job failed", err));
  try {
    after(safe);
  } catch {
    void safe();
  }
}
