import { route } from "@/lib/api";
import { customAlphabet } from "nanoid";
import { connectDB } from "@/lib/db";
import { Counter, Order } from "@/lib/models";
import { CATALOG, getTest } from "@/lib/catalog";
import { toDTO } from "@/lib/serialize";
import { staffView } from "@/lib/views";
import { registrationMessage } from "@/lib/messages";

const token = customAlphabet("abcdefghijkmnpqrstuvwxyz23456789", 16);

// Front desk registers a sample.
export const POST = route(async function postHandler(req: Request) {
  const body = await req.json().catch(() => null);
  const phone = String(body?.phone ?? "").replace(/\D/g, "");
  const tests: string[] = Array.isArray(body?.tests) ? body.tests : [];
  const method = body?.delivery?.method;
  const contact = String(body?.delivery?.contact ?? "").trim();

  if (phone.length !== 10) return Response.json({ error: "Enter a 10-digit mobile number." }, { status: 400 });
  if (tests.length === 0 || !tests.every((c) => CATALOG.some((t) => t.code === c)))
    return Response.json({ error: "Pick at least one test." }, { status: 400 });
  if (!["whatsapp", "sms", "email", "collect"].includes(method))
    return Response.json({ error: "Pick how the patient wants the report." }, { status: 400 });
  if (method === "email" && !/^\S+@\S+\.\S+$/.test(contact))
    return Response.json({ error: "Enter a valid email, or pick another delivery option." }, { status: 400 });

  await connectDB();
  const now = new Date();
  // Same phone, same test, still open from the last 24 hours: probably a double registration
  // (or a family member). Ask the desk to confirm instead of silently creating a second order.
  if (!body?.confirmDuplicate) {
    const open = await Order.findOne({
      phone,
      releasedAt: null,
      createdAt: { $gte: new Date(now.getTime() - 24 * 3600_000) },
      tests: { $elemMatch: { code: { $in: tests }, stage: { $ne: "done" } } },
    })
      .sort({ createdAt: -1 })
      .lean();
    if (open) {
      const same = open.tests.filter((t) => tests.includes(t.code) && t.stage !== "done").map((t) => getTest(t.code).name);
      return Response.json(
        {
          error: "Possible duplicate registration.",
          duplicate: { sampleId: open.sampleId, tests: same, createdAt: new Date(open.createdAt).toISOString() },
        },
        { status: 409 }
      );
    }
  }

  const ist = new Date(now.getTime() + 330 * 60_000); // date in India
  const day = ist.toISOString().slice(2, 10).replaceAll("-", ""); // "261211" = YYMMDD, so IDs never repeat across years
  const counter = await Counter.findOneAndUpdate({ _id: day }, { $inc: { seq: 1 } }, { upsert: true, new: true });
  const sampleId = `LAB-${day}-${String(counter.seq).padStart(4, "0")}`;

  const doc = await Order.create({
    sampleId,
    trackingToken: token(),
    phone,
    delivery: { method, contact: method === "email" ? contact : method === "collect" ? "" : phone },
    tests: tests.map((code) => ({ code, stage: "registered", repeat: false, history: [{ stage: "registered", at: now }] })),
  });

  const order = staffView(toDTO(doc.toObject()), now);
  const link = `${new URL(req.url).origin}/track/${order.trackingToken}`;
  const channel = method === "whatsapp" ? "WhatsApp" : "SMS"; // registration notice goes to the phone either way
  // Explain a long wait up front, so a 2-day estimate doesn't look like a mistake.
  const slowNote = tests
    .map(getTest)
    .filter((t) => t.runMinutes >= 24 * 60)
    .map((t) => `${t.patientName} takes about ${Math.round(t.runMinutes / (24 * 60))} days in the lab.`)
    .join(" ");
  return Response.json({
    order,
    link,
    notice: { channel, to: order.phoneMasked, text: registrationMessage({ channel, sampleId, testNames: tests.map((c) => getTest(c).patientName), slowNote, link, eta: order.reportEta ?? order.createdAt /* a new order always has an estimate */ }) },
  });
});

// Front-desk board: today's and still-open samples.
export const GET = route(async function getHandler() {
  await connectDB();
  const since = new Date(Date.now() - 36 * 3600_000);
  const docs = await Order.find({ $or: [{ releasedAt: null }, { releasedAt: { $gte: since } }] })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  const now = new Date();
  return Response.json({ orders: docs.map((d) => staffView(toDTO(d), now)) });
});
