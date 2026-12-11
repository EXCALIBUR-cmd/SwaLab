import { route } from "@/lib/api";
import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models";
import { toDTO } from "@/lib/serialize";
import { releaseMessage } from "@/lib/messages";

// Release stays a deliberate human step (after the doctor's sign-off in the lab's
// existing process). It is refused unless every test is done.
export const POST = route(async function postHandler(req: Request) {
  const body = await req.json().catch(() => null);
  const sampleId = String(body?.sampleId ?? "").trim().toUpperCase();
  await connectDB();
  const doc = await Order.findOne({ sampleId });
  if (!doc) return Response.json({ ok: false, message: "Sample not found." }, { status: 404 });
  if (doc.releasedAt) return Response.json({ ok: false, message: `${sampleId} was already released.` });
  const pending = doc.tests.filter((t) => t.stage !== "done").length;
  if (pending > 0) return Response.json({ ok: false, message: `${pending} test(s) still in progress. Release is blocked.` });

  doc.releasedAt = new Date();
  await doc.save();
  const dto = toDTO(doc.toObject());
  return Response.json({ ok: true, message: releaseMessage(dto.delivery.method, dto.delivery.contactMasked, sampleId) });
});
