import { route } from "@/lib/api";
import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models";
import { toDTO } from "@/lib/serialize";
import { patientView } from "@/lib/views";

// Patient tracking data. Reached only with the secret token from the SMS/WhatsApp link,
// or after the QR lookup checks sample ID + last 4 phone digits.
export const GET = route(async function getHandler(_req: Request, ctx: RouteContext<"/api/track/[token]">) {
  const { token } = await ctx.params;
  await connectDB();
  const doc = await Order.findOne({ trackingToken: token }).lean();
  if (!doc) return Response.json({ error: "We couldn't find this sample." }, { status: 404 });
  return Response.json({ order: patientView(toDTO(doc)) });
});
