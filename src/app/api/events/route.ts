import mongoose from "mongoose";
import { body, isResponse, route } from "@/lib/api";
import { appendEvent } from "@/lib/audit";
import { requireStaff, who } from "@/lib/auth";
import { LAB_POLICY, type Section } from "@/lib/catalog";
import { decryptField } from "@/lib/crypto";
import { drainJobs, inBackground } from "@/lib/jobs";
import { queueChangedBy, scheduleQueueRecount } from "@/lib/labStatus";
import { LabEvent as LabEventModel, Order, Staff } from "@/lib/models";
import { needsPin, verifyPin } from "@/lib/pin";
import { isBlocked, recordFailure } from "@/lib/ratelimit";
import { EventBody } from "@/lib/schemas";
import { toState } from "@/lib/serialize";
import { applyEvent, orderIdOf, type EventType, type LabEvent, type Outcome } from "@/lib/workflow";

type Reply = Outcome & { duplicate?: boolean };
const dupKey = (err: unknown) => {
  const e = err as { code?: number; keyPattern?: Record<string, unknown>; errorResponse?: { code?: number; keyPattern?: Record<string, unknown> } };
  const code = e?.code ?? e?.errorResponse?.code;
  const pattern = e?.keyPattern ?? e?.errorResponse?.keyPattern ?? {};
  return code === 11000 ? (Object.keys(pattern)[0] ?? "_id") : null;
};

// Every lab action (scan, check, approve, send, flag, reject, correct) arrives here as an event.
// - Validated against a strict schema per action type before anything else happens.
// - The device creates the event id: a retried or re-synced event returns the first answer and
//   changes nothing (idempotent).
// - Reading the order, applying the event, saving the order and appending to the audit chain
//   happen in ONE transaction, so two people acting at once can't overwrite each other.
// - Approving, sending and correcting need the person's PIN again (checked against the server).
// - Refused events are logged too, so failed identity checks and wrong PINs are visible.
export const POST = route(async function handle(req: Request) {
  const actor = await requireStaff(req);
  if (isResponse(actor)) return actor;
  const input = await body(req, EventBody);
  if (isResponse(input)) return input;

  // An offline scan recorded by one person must not be sent under someone else's sign-in.
  if (input.staffId && input.staffId !== actor.staffId) {
    return Response.json({ ok: false, wrongUser: true, message: `This scan was recorded by ${input.staffId}. It will be sent when they sign in on this device.` }, { status: 409 });
  }

  const now = new Date();
  const key = "barcode" in input ? input.barcode : input.orderId;
  const orderId = orderIdOf(key);
  const ev: LabEvent = {
    eventId: input.eventId,
    type: input.type as EventType,
    barcode: "barcode" in input ? input.barcode : undefined,
    testCode: "testCode" in input ? input.testCode : undefined,
    section: "section" in input ? (input.section as Section) : undefined,
    last4: "last4" in input ? input.last4 : undefined,
    reason: "reason" in input && input.reason ? String(input.reason) : undefined,
    basedOnVersion: "basedOnVersion" in input ? input.basedOnVersion : undefined,
    deviceTime: input.deviceTime,
    actor: who(actor),
  };

  if (needsPin(input.type)) {
    const refuse = async (message: string, status: number) => {
      await appendEvent({
        _id: crypto.randomUUID(), orderId, type: input.type, testCode: ev.testCode, reason: "PIN check failed", actor: who(actor),
        deviceTime: now, serverTime: now, outcome: { ok: false, changed: false, message },
      });
      return Response.json({ ok: false, changed: false, message, pinRequired: true }, { status });
    };
    if (await isBlocked(`login:${actor.staffId}`)) return refuse("Too many wrong PINs. Wait 15 minutes.", 429);
    const staff = await Staff.findById(actor.staffId).select("+pinHash").lean();
    const pin = "pin" in input ? String(input.pin) : "";
    if (!(await verifyPin(actor.staffId, pin, staff?.pinHash)).ok) {
      await recordFailure(`login:${actor.staffId}`);
      return refuse("Wrong PIN. Approving, sending and correcting results need your own PIN.", 403);
    }
  }

  let reply: Reply | null = null;
  for (let attempt = 0; attempt < 3 && !reply; attempt++) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        reply = null;
        const seen = await LabEventModel.findById(input.eventId).session(session).lean();
        if (seen) {
          reply = { ok: !!seen.outcome?.ok, changed: false, message: seen.outcome?.message ?? "Already recorded.", duplicate: true };
          return;
        }
        // The phone is decrypted only for the one action that needs it (the collection identity check).
        const q = Order.findOne({ orderId }).session(session);
        if (input.type === "collect") q.select("+phoneEnc");
        const doc = await q;
        let outcome: Outcome;
        if (!doc) {
          outcome = { ok: false, changed: false, message: `${key} is not a registered order or tube.` };
        } else {
          const phone = input.type === "collect" ? decryptField(doc.phoneEnc, orderId) : "";
          const applied = applyEvent(toState(doc.toObject()), ev, { now, phone });
          outcome = applied.outcome;
          if (outcome.changed) {
            const o = applied.order;
            doc.set({ samples: o.samples, tests: o.tests, releasedAt: o.releasedAt ? new Date(o.releasedAt) : null });
            // Patient links stop working some days after the whole order is released.
            doc.tokenExpiresAt = o.releasedAt ? new Date(new Date(o.releasedAt).getTime() + LAB_POLICY.linkDaysAfterRelease * 86_400_000) : null;
            await doc.save({ session });
            if (input.type === "release") {
              const m = doc.delivery?.method ?? "collect";
              outcome = { ...outcome, message: `${outcome.message} ${m === "collect" ? "Patient collects it at the counter." : m === "email" ? "Sent to the registered email (mocked)." : `Sent by ${m} to ${doc.phoneHint} (mocked).`}` };
            }
          }
        }
        await appendEvent(
          {
            _id: input.eventId, orderId: doc ? orderId : key, type: input.type, barcode: ev.barcode ?? null, testCode: ev.testCode ?? null,
            section: ev.section ?? null, reason: ev.reason ?? null, actor: who(actor), deviceTime: new Date(input.deviceTime), serverTime: now, outcome,
          },
          session
        );
        reply = outcome;
      });
    } catch (err) {
      const k = dupKey(err);
      if (k === "_id") {
        // The same event arriving twice at the very same moment: answer it like any other repeat.
        const seen = await LabEventModel.findById(input.eventId).lean();
        reply = { ok: !!seen?.outcome?.ok, changed: false, message: seen?.outcome?.message ?? "Already recorded.", duplicate: true };
      } else if (!k) {
        throw err;
      } // else: two events took the same place in the audit chain; try again on fresh data
    } finally {
      await session.endSession();
    }
  }
  const final = reply as Reply | null;
  if (final?.changed && queueChangedBy.has(input.type)) {
    await scheduleQueueRecount();
    inBackground(() => drainJobs({ maxJobs: 2, budgetMs: 4_000 }));
  }
  return Response.json(final ?? { ok: false, changed: false, message: "Busy, please try again." }, { status: final ? 200 : 503 });
});
