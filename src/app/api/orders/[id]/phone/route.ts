import mongoose from "mongoose";
import { body, isResponse, route } from "@/lib/api";
import { appendEvent } from "@/lib/audit";
import { requireStaff, who } from "@/lib/auth";
import { blindIndex, encryptField, newToken, phoneHint, tokenHash } from "@/lib/crypto";
import { correctedLinkMessage } from "@/lib/messages";
import { Order } from "@/lib/models";
import { PhoneBody } from "@/lib/schemas";
import { orderIdOf } from "@/lib/workflow";

// Wrong phone number at registration: correct it, issue a NEW tracking link, and revoke every
// earlier link and lookup at once (the person who got the wrong link now sees "no longer valid").
export const POST = route(async function correctPhone(req: Request, ctx: RouteContext<"/api/orders/[id]/phone">) {
  const actor = await requireStaff(req, "orders:phone");
  if (isResponse(actor)) return actor;
  const input = await body(req, PhoneBody);
  if (isResponse(input)) return input;
  const orderId = orderIdOf(decodeURIComponent((await ctx.params).id));
  const now = new Date();
  const token = newToken();

  const session = await mongoose.startSession();
  let found = false;
  try {
    await session.withTransaction(async () => {
      const doc = await Order.findOne({ orderId }).select("+access +delivery.contactEnc").session(session);
      if (!doc) return;
      found = true;
      for (const a of doc.access) if (!a.revokedAt) a.revokedAt = now;
      doc.access.push({ h: tokenHash(token), kind: "link", createdAt: now, exp: null, revokedAt: null });
      doc.set({ phoneEnc: encryptField(input.phone, orderId), phoneIdx: blindIndex(input.phone), phoneHint: phoneHint(input.phone) });
      await doc.save({ session });
      await appendEvent(
        {
          _id: crypto.randomUUID(), orderId, type: "phone_corrected", reason: input.reason ?? null, actor: who(actor), serverTime: now, deviceTime: now,
          outcome: { ok: true, changed: true, message: `Phone corrected to ${phoneHint(input.phone)}; all earlier links revoked` },
        },
        session
      );
    });
  } finally {
    await session.endSession();
  }
  if (!found) return Response.json({ ok: false, message: "Order not found." }, { status: 404 });
  const link = `${new URL(req.url).origin}/track/${token}`;
  return Response.json({
    ok: true,
    message: `Phone corrected. Earlier links no longer work; a new one was sent to ${phoneHint(input.phone)}.`,
    notice: { to: phoneHint(input.phone), text: correctedLinkMessage(orderId, link) },
  });
});
