import { body, isResponse, route } from "@/lib/api";
import { decryptField, newToken, safeEqual, tokenHash } from "@/lib/crypto";
import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models";
import { clientIp, isBlocked as blocked, PER_IP_LIMIT, recordFailure as fail } from "@/lib/ratelimit";
import { FindBody } from "@/lib/schemas";

const LOOKUP_HOURS = 24;

// QR poster lookup: order numbers run in sequence, so we also ask for the last 4 digits of the
// registered phone. Only 10,000 possibilities, so failures are limited: 5 per 15 minutes per order
// number, and 30 per IP (looser, because a whole waiting room shares the lab's Wi-Fi address).
// The error never says which part was wrong. A correct answer gets a NEW short-lived token
// (24 hours); the original message link is never handed out, because the server doesn't have it.
export const POST = route(async function find(req: Request) {
  const notFound = Response.json({ error: "We couldn't find that order. Check the number in your message, or ask at the front desk." }, { status: 404 });
  const input = await body(req, FindBody);
  if (isResponse(input)) return notFound;
  const orderId = input.orderId.replace(/-[A-Z]+\d*$/, "");
  const ip = clientIp(req);
  const tooMany = Response.json({ error: "Too many tries. Please wait 15 minutes, or ask at the front desk." }, { status: 429 });

  await connectDB();
  if ((await blocked(`ip:${ip}`, PER_IP_LIMIT)) || (await blocked(`order:${orderId}`))) return tooMany;

  const doc = await Order.findOne({ orderId }).select("+phoneEnc").lean();
  const matches = !!doc && safeEqual(decryptField(doc.phoneEnc, orderId).slice(-4), input.last4);
  if (!doc || !matches) {
    const overIp = await fail(`ip:${ip}`, PER_IP_LIMIT);
    const overOrder = await fail(`order:${orderId}`);
    return overIp || overOrder ? tooMany : notFound;
  }
  const now = new Date();
  if (doc.tokenExpiresAt && doc.tokenExpiresAt < now)
    return Response.json({ error: "This order's tracking has expired. Please contact the lab for a copy of your report." }, { status: 410 });

  const token = newToken();
  await Order.updateOne({ _id: doc._id }, { $pull: { access: { kind: "lookup", exp: { $lt: now } } } }); // tidy expired lookups
  await Order.updateOne({ _id: doc._id }, { $push: { access: { h: tokenHash(token), kind: "lookup", createdAt: now, exp: new Date(now.getTime() + LOOKUP_HOURS * 3600_000), revokedAt: null } } });
  return Response.json({ token });
});
