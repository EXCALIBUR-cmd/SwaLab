import { route } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { LabEvent, Order } from "@/lib/models";
import { maskPhone } from "@/lib/mask";
import { correctedLinkMessage } from "@/lib/messages";
import { orderIdOf } from "@/lib/workflow";
import { newToken } from "@/lib/tokens";

// Wrong phone number at registration: correct it, issue a NEW tracking link and kill the old
// one at once (the person who got the wrong link now sees "no longer valid").
export const POST = route(async function correctPhone(req: Request, ctx: RouteContext<"/api/orders/[id]/phone">) {
  const actor = await requireStaff(req, ["desk", "owner"]);
  if (actor instanceof Response) return actor;
  const { id } = await ctx.params;
  const orderId = orderIdOf(decodeURIComponent(id));
  const body = await req.json().catch(() => null);
  const phone = String(body?.phone ?? "").replace(/\D/g, "");
  if (phone.length !== 10) return Response.json({ ok: false, message: "Enter a 10-digit mobile number." }, { status: 400 });
  const doc = await Order.findOne({ orderId });
  if (!doc) return Response.json({ ok: false, message: "Order not found." }, { status: 404 });

  const old = doc.trackingToken;
  doc.revokedTokens.push(old);
  doc.trackingToken = newToken();
  doc.phone = phone;
  if (doc.delivery && (doc.delivery.method === "whatsapp" || doc.delivery.method === "sms")) doc.delivery.contact = phone;
  await doc.save();
  await LabEvent.create({
    _id: crypto.randomUUID(), orderId, type: "phone_corrected", reason: body?.reason ? String(body.reason) : undefined, actor,
    serverTime: new Date(), outcome: { ok: true, changed: true, message: `Phone corrected to ${maskPhone(phone)}; old link revoked` },
  });
  const link = `${new URL(req.url).origin}/track/${doc.trackingToken}`;
  return Response.json({ ok: true, message: `Phone corrected. The old link no longer works; a new one was sent to ${maskPhone(phone)}.`, notice: { to: maskPhone(phone), text: correctedLinkMessage(orderId, link) } });
});
