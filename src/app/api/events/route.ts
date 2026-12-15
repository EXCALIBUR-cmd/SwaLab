import mongoose from "mongoose";
import { route } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { LAB_POLICY, SECTIONS, type Section } from "@/lib/catalog";
import { LabEvent as LabEventModel, Order, Staff } from "@/lib/models";
import { needsPin, pinMatches } from "@/lib/pin";
import { isBlocked, recordFailure } from "@/lib/ratelimit";
import { toState } from "@/lib/serialize";
import { maskEmail, maskPhone } from "@/lib/mask";
import { applyEvent, orderIdOf, PERMISSIONS, type EventType, type LabEvent, type Outcome } from "@/lib/workflow";

// Every lab action (scan, check, approve, send, flag, reject, correct) arrives here as an event.
//
// - The device creates the event id. If the same event arrives twice (a timed-out request that
//   was retried, or an offline queue syncing again) the second copy returns the first answer and
//   changes nothing.
// - Reading the order, applying the event, saving the order and writing the event log happen in
//   ONE database transaction. Two people scanning the same tube at the same moment can't
//   overwrite each other: MongoDB detects the clash and the transaction retries on fresh data.
// - Refused events are logged too (with who and why): failed identity checks show up for the owner.
export const POST = route(async function handle(req: Request) {
  const actor = await requireStaff(req);
  if (actor instanceof Response) return actor;

  const body = await req.json().catch(() => null);
  // An offline scan recorded by one person must not be sent under someone else's sign-in.
  if (body?.staffId && body.staffId !== actor.staffId) {
    return Response.json(
      { ok: false, wrongUser: true, message: `This scan was recorded by ${body.staffId}. It will be sent when they sign in on this device.` },
      { status: 409 }
    );
  }
  const eventId = String(body?.eventId ?? "");
  const type = body?.type as EventType;
  if (!/^[A-Za-z0-9-]{8,64}$/.test(eventId)) return Response.json({ ok: false, message: "Missing event id." }, { status: 400 });
  if (!(type in PERMISSIONS)) return Response.json({ ok: false, message: "Unknown action." }, { status: 400 });
  const key = String(body?.barcode ?? body?.orderId ?? "").trim().toUpperCase();
  const orderId = orderIdOf(key);
  const section = SECTIONS.includes(body?.section) ? (body.section as Section) : undefined;

  const ev: LabEvent = {
    eventId,
    type,
    barcode: body?.barcode ? key : undefined,
    testCode: body?.testCode ? String(body.testCode) : undefined,
    section,
    last4: body?.last4 ? String(body.last4).replace(/\D/g, "").slice(-4) : undefined,
    reason: body?.reason ? String(body.reason).slice(0, 200) : undefined,
    basedOnVersion: Number.isInteger(body?.basedOnVersion) ? Number(body.basedOnVersion) : undefined,
    deviceTime: String(body?.deviceTime ?? ""),
    actor,
  };

  const now = new Date();

  // Approve / send / correct: the person types their PIN again for this action. A wrong PIN counts
  // toward the same lock as sign-in, and the attempt is logged (never the PIN itself). It is logged
  // under a new id, so the same action with the right PIN still goes through.
  if (needsPin(type)) {
    const refuse = async (message: string, status: number) => {
      await LabEventModel.create({
        _id: crypto.randomUUID(), orderId, type, testCode: ev.testCode, reason: "PIN check failed", actor,
        deviceTime: now, serverTime: now, outcome: { ok: false, changed: false, message },
      });
      return Response.json({ ok: false, changed: false, message, pinRequired: true }, { status });
    };
    if (await isBlocked(`login:${actor.staffId}`)) return refuse("Too many wrong PINs. Wait 15 minutes.", 429);
    const staff = await Staff.findById(actor.staffId).lean();
    if (!staff || !pinMatches(actor.staffId, String(body?.pin ?? ""), staff.pinHash)) {
      await recordFailure(`login:${actor.staffId}`);
      return refuse("Wrong PIN. Approving, sending and correcting results need your own PIN.", 403);
    }
  }

  let reply: (Outcome & { duplicate?: boolean }) | null = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      reply = null;
      const seen = await LabEventModel.findById(eventId).session(session).lean();
      if (seen) {
        reply = { ok: !!seen.outcome?.ok, changed: false, message: seen.outcome?.message ?? "Already recorded.", duplicate: true };
        return;
      }
      const doc = await Order.findOne({ orderId }).session(session);
      let outcome: Outcome;
      if (!doc) {
        outcome = { ok: false, changed: false, message: `${key || "That code"} is not a registered order or tube.` };
      } else {
        const applied = applyEvent(toState(doc.toObject()), ev, { now, phone: doc.phone });
        outcome = applied.outcome;
        if (outcome.changed) {
          const o = applied.order;
          doc.set({ samples: o.samples, tests: o.tests, releasedAt: o.releasedAt ? new Date(o.releasedAt) : null });
          // The patient's link stops working some days after the whole order is released.
          doc.tokenExpiresAt = o.releasedAt ? new Date(new Date(o.releasedAt).getTime() + LAB_POLICY.linkDaysAfterRelease * 86_400_000) : null;
          await doc.save({ session });
          if (type === "release") {
            const m = doc.delivery?.method ?? "collect";
            const c = doc.delivery?.contact ?? "";
            const to = m === "email" ? maskEmail(c) : maskPhone(c || doc.phone);
            outcome = { ...outcome, message: `${outcome.message} ${m === "collect" ? "Patient collects it at the counter." : `Sent by ${m} to ${to} (mocked).`}` };
          }
        }
      }
      await LabEventModel.create(
        [{ _id: eventId, orderId: doc ? orderId : key || "-", type, barcode: ev.barcode, testCode: ev.testCode, section, reason: ev.reason, actor, deviceTime: new Date(ev.deviceTime || now), serverTime: now, outcome }],
        { session }
      );
      reply = outcome;
    });
  } catch (err) {
    // The same event arriving twice at the very same moment: both copies try to store the same
    // event id and the database rejects the second (duplicate key). Answer it like any other repeat.
    const code = (err as { code?: number; errorResponse?: { code?: number } })?.code ?? (err as { errorResponse?: { code?: number } })?.errorResponse?.code;
    if (code !== 11000) throw err;
    const seen = await LabEventModel.findById(eventId).lean();
    reply = { ok: !!seen?.outcome?.ok, changed: false, message: seen?.outcome?.message ?? "Already recorded.", duplicate: true };
  } finally {
    await session.endSession();
  }
  return Response.json(reply ?? { ok: false, changed: false, message: "Nothing recorded." });
});
