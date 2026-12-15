import { route } from "@/lib/api";
import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models";
import { toDTO } from "@/lib/serialize";
import { patientView, reportEta } from "@/lib/views";
import { stableWindow } from "@/lib/eta";
import { toState } from "@/lib/serialize";
import { loadLab } from "@/lib/labStatus";

// Patient tracking data. Reached only with the secret token from the SMS/WhatsApp link, or after
// the QR lookup checks the order number + last 4 phone digits.
// - A link replaced after a phone correction answers 410 "no longer valid".
// - A link stops working 30 days after the whole order is released.
// - The 1-hour window is stored, so every viewer sees the same promise and it only moves when the
//   estimate leaves it (no flip-flopping between refreshes).
export const GET = route(async function track(_req: Request, ctx: RouteContext<"/api/track/[token]">) {
  const { token } = await ctx.params;
  await connectDB();
  const doc = await Order.findOne({ $or: [{ trackingToken: token }, { revokedTokens: token }] });
  if (!doc) return Response.json({ error: "We couldn't find this order." }, { status: 404 });
  if (doc.trackingToken !== token)
    return Response.json({ error: "This link is no longer valid. The lab has sent a new link to the registered number.", gone: "revoked" }, { status: 410 });
  if (doc.tokenExpiresAt && doc.tokenExpiresAt.getTime() < Date.now())
    return Response.json({ error: "This link has expired. Please contact the lab for a copy of your report.", gone: "expired" }, { status: 410 });

  const now = new Date();
  const lab = await loadLab(now);
  if (!doc.releasedAt) {
    const eta = reportEta(toState(doc.toObject()), now, lab);
    const prev = doc.promise?.from ? { from: doc.promise.from.toISOString(), to: doc.promise.to!.toISOString(), changes: doc.promise.changes ?? 0 } : null;
    if (eta) {
      const next = stableWindow(prev, eta);
      if (!prev || next.from !== prev.from) {
        doc.promise = { from: new Date(next.from), to: new Date(next.to), changes: next.changes };
        await doc.save();
      }
    } else if (prev) {
      doc.promise = null; // waiting for a new sample or a decision on a tube: no honest window
      await doc.save();
    }
  }
  return Response.json({ order: patientView(toDTO(doc.toObject()), now, lab) });
});
