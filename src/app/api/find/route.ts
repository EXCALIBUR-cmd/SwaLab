import { route } from "@/lib/api";
import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models";

// QR poster lookup: sample ID alone is guessable (IDs run in order), so we also
// ask for the last 4 digits of the registered phone. The error never says which part was wrong.
export const POST = route(async function postHandler(req: Request) {
  const body = await req.json().catch(() => null);
  const sampleId = String(body?.sampleId ?? "").trim().toUpperCase();
  const last4 = String(body?.last4 ?? "").replace(/\D/g, "");
  const fail = Response.json(
    { error: "We couldn't find that sample. Check the ID in your SMS, or ask at the front desk." },
    { status: 404 }
  );
  if (!sampleId || last4.length !== 4) return fail;
  await connectDB();
  const doc = await Order.findOne({ sampleId }).lean();
  if (!doc || !doc.phone.endsWith(last4)) return fail;
  return Response.json({ token: doc.trackingToken });
});
