import { createHash } from "node:crypto";
import mongoose, { type ClientSession } from "mongoose";
import { connectDB } from "./db";
import { Counter, LabEvent } from "./models";

// Tamper-evident audit log. Each order's events are numbered 1, 2, 3 ... and each event's hash
// covers its own content plus the previous event's hash. Changing, deleting or reordering any
// stored event breaks the chain from that point on, and verifyChain() says exactly where.
// The chain head (last seq and hash) lives in one counter document per order; it is updated in
// the same transaction as the event, so two events can never take the same place in the chain.

export const GENESIS = "0".repeat(64);

export type AuditInput = {
  _id: string;
  orderId: string;
  type: string;
  barcode?: string | null;
  testCode?: string | null;
  section?: string | null;
  reason?: string | null;
  actor: { staffId: string; name: string; role: string } | null;
  deviceTime?: Date | null;
  serverTime: Date;
  outcome: { ok: boolean; changed: boolean; message: string };
};
export type ChainedEvent = AuditInput & { seq: number; prevHash: string; hash: string };

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

/** A fixed, explicit serialisation: same event, same bytes, whatever order fields were stored in. */
export function canonical(e: AuditInput & { seq: number }): string {
  return JSON.stringify([
    e._id,
    e.orderId,
    e.seq,
    e.type,
    e.barcode ?? null,
    e.testCode ?? null,
    e.section ?? null,
    e.reason ?? null,
    e.actor ? [e.actor.staffId ?? null, e.actor.name ?? null, e.actor.role ?? null] : null,
    iso(e.deviceTime),
    iso(e.serverTime),
    [!!e.outcome?.ok, !!e.outcome?.changed, e.outcome?.message ?? null],
  ]);
}

export function eventHash(prevHash: string, e: AuditInput & { seq: number }): string {
  return createHash("sha256").update(prevHash).update("\n").update(canonical(e)).digest("hex");
}

export type ChainCheck = { ok: true; count: number } | { ok: false; count: number; brokenAt: number; problem: string };

/** Events of ONE order, in any order. Checks numbering, links and hashes. */
export function verifyChain(events: ChainedEvent[]): ChainCheck {
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  let prev = GENESIS;
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i];
    if (e.seq !== i + 1) return { ok: false, count: sorted.length, brokenAt: i + 1, problem: `event ${i + 1} is missing` };
    if (e.prevHash !== prev) return { ok: false, count: sorted.length, brokenAt: e.seq, problem: `event ${e.seq} does not follow event ${e.seq - 1}` };
    if (eventHash(prev, e) !== e.hash) return { ok: false, count: sorted.length, brokenAt: e.seq, problem: `event ${e.seq} was changed after it was written` };
    prev = e.hash;
  }
  return { ok: true, count: sorted.length };
}

/** Appends inside the caller's transaction (session given) or in a transaction of its own. */
export async function appendEvent(input: AuditInput, session?: ClientSession): Promise<ChainedEvent> {
  const write = async (s: ClientSession) => {
    const head = await Counter.findOneAndUpdate({ _id: `chain:${input.orderId}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after", session: s }).lean();
    const seq = head!.seq;
    const prevHash = head!.lastHash ?? GENESIS;
    const hash = eventHash(prevHash, { ...input, seq });
    await Counter.updateOne({ _id: `chain:${input.orderId}` }, { $set: { lastHash: hash } }, { session: s });
    const doc = { ...input, seq, prevHash, hash };
    await LabEvent.create([doc], { session: s });
    return doc;
  };
  if (session) return write(session);
  await connectDB();
  const s = await mongoose.startSession();
  try {
    let out: ChainedEvent | null = null;
    await s.withTransaction(async () => {
      out = await write(s);
    });
    return out!;
  } finally {
    await s.endSession();
  }
}
