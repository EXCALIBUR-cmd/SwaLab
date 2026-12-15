import { route } from "@/lib/api";
import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models";
import { clientIp, isBlocked as blocked, PER_IP_LIMIT, recordFailure as fail } from "@/lib/ratelimit";

// QR poster lookup: order numbers run in sequence, so we also ask for the last 4 digits of the
// registered phone. Only 10,000 possibilities, so failures are limited: 5 per 15 minutes per order
// number, and 30 per IP (looser, because a whole waiting room shares the lab's Wi-Fi address).
// The error never says which part was wrong.
export const POST = route(async function find(req: Request) {
  const body = await req.json().catch(() => null);
  const orderId = String(body?.orderId ?? body?.sampleId ?? "").trim().toUpperCase().replace(/-[A-Z]+\d*$/, "");
  const last4 = String(body?.last4 ?? "").replace(/\D/g, "");
  const ip = clientIp(req);
  const tooMany = Response.json({ error: "Too many tries. Please wait 15 minutes, or ask at the front desk." }, { status: 429 });
  const notFound = Response.json({ error: "We couldn't find that order. Check the number in your message, or ask at the front desk." }, { status: 404 });

  await connectDB();
  if ((await blocked(`ip:${ip}`, PER_IP_LIMIT)) || (orderId && (await blocked(`order:${orderId}`)))) return tooMany;
  if (!orderId || last4.length !== 4) return notFound;

  const doc = await Order.findOne({ orderId }).lean();
  if (!doc || !doc.phone.endsWith(last4)) {
    const overIp = await fail(`ip:${ip}`, PER_IP_LIMIT);
    const overOrder = await fail(`order:${orderId}`);
    return overIp || overOrder ? tooMany : notFound;
  }
  if (doc.tokenExpiresAt && new Date(doc.tokenExpiresAt).getTime() < Date.now())
    return Response.json({ error: "This order's tracking has expired. Please contact the lab for a copy of your report." }, { status: 410 });
  return Response.json({ token: doc.trackingToken });
});
