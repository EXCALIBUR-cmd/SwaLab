import { route } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { Counter, LabEvent, Order } from "@/lib/models";
import { CATALOG, getTest } from "@/lib/catalog";
import { toDTO } from "@/lib/serialize";
import { reportEta, staffView } from "@/lib/views";
import { stableWindow } from "@/lib/eta";
import { registrationMessage } from "@/lib/messages";
import { newOrder } from "@/lib/workflow";
import { loadLab } from "@/lib/labStatus";

import { newToken } from "@/lib/tokens";

// Front desk registers an order: one tube per container type, each with its own barcode.
export const POST = route(async function register(req: Request) {
  const actor = await requireStaff(req, ["desk", "owner"]);
  if (actor instanceof Response) return actor;
  const body = await req.json().catch(() => null);
  const phone = String(body?.phone ?? "").replace(/\D/g, "");
  const tests: string[] = Array.isArray(body?.tests) ? [...new Set(body.tests as string[])] : [];
  const method = body?.delivery?.method;
  const contact = String(body?.delivery?.contact ?? "").trim();

  if (phone.length !== 10) return Response.json({ error: "Enter a 10-digit mobile number." }, { status: 400 });
  if (tests.length === 0 || !tests.every((c) => CATALOG.some((t) => t.code === c))) return Response.json({ error: "Pick at least one test." }, { status: 400 });
  if (!["whatsapp", "sms", "email", "collect"].includes(method)) return Response.json({ error: "Pick how the patient wants the report." }, { status: 400 });
  if (method === "email" && !/^\S+@\S+\.\S+$/.test(contact)) return Response.json({ error: "Enter a valid email, or pick another delivery option." }, { status: 400 });

  const now = new Date();
  const requestId = /^[A-Za-z0-9-]{8,64}$/.test(String(body?.requestId ?? "")) ? String(body.requestId) : undefined;
  const link = (token: string) => `${new URL(req.url).origin}/track/${token}`;
  if (requestId) {
    const already = await Order.findOne({ requestId }).lean();
    if (already) {
      // The same form submitted twice (double click, or a retry after a timeout): answer with the
      // order it already created instead of making a second one.
      return Response.json({ order: staffView(toDTO(already), now, await loadLab(now)), link: link(already.trackingToken), repeated: true, notice: null });
    }
  }
  // Same phone, same test, still unfinished from the last 24 hours: probably a double
  // registration (or a family member). The desk confirms instead of a silent second order.
  if (!body?.confirmDuplicate) {
    const open = await Order.findOne({
      phone,
      releasedAt: null,
      createdAt: { $gte: new Date(now.getTime() - 24 * 3600_000) },
      tests: { $elemMatch: { code: { $in: tests }, stage: { $ne: "released" } } },
    })
      .sort({ createdAt: -1 })
      .lean();
    if (open) {
      const same = open.tests.filter((t) => tests.includes(t.code) && t.stage !== "released").map((t) => getTest(t.code).name);
      return Response.json({ error: "Possible duplicate registration.", duplicate: { orderId: open.orderId, tests: same, createdAt: new Date(open.createdAt).toISOString() } }, { status: 409 });
    }
  }

  const ist = new Date(now.getTime() + 330 * 60_000);
  const day = ist.toISOString().slice(2, 10).replaceAll("-", ""); // YYMMDD in India
  const counter = await Counter.findOneAndUpdate({ _id: day }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  const orderId = `LAB-${day}-${String(counter.seq).padStart(4, "0")}`;
  const state = newOrder(orderId, tests, now.toISOString());
  const lab = await loadLab(now);
  const promise = stableWindow(null, reportEta(state, now, lab)!);

  let doc;
  try {
    doc = await Order.create({
      requestId,
      orderId,
      trackingToken: newToken(),
      phone,
      delivery: { method, contact: method === "email" ? contact : method === "collect" ? "" : phone },
      samples: state.samples,
      tests: state.tests.map((t) => ({ ...t, history: t.history.map((h) => ({ ...h, by: actor.name })) })),
      promise,
    });
  } catch (err) {
    // Two copies of the same form at the very same moment: the second hits the unique requestId.
    if ((err as { code?: number })?.code === 11000 && requestId) {
      const first = await Order.findOne({ requestId }).lean();
      if (first) return Response.json({ order: staffView(toDTO(first), now, lab), link: link(first.trackingToken), repeated: true, notice: null });
    }
    throw err;
  }
  await LabEvent.create({ _id: crypto.randomUUID(), orderId, type: "register", actor, serverTime: now, deviceTime: now, outcome: { ok: true, changed: true, message: `Registered ${tests.join(", ")}` } });

  const order = staffView(toDTO(doc.toObject()), now, lab);
  const trackLink = link(order.trackingToken);
  const channel = method === "whatsapp" ? "WhatsApp" : "SMS";
  const slowNote = tests
    .map(getTest)
    .filter((t) => t.runMinutes >= 24 * 60)
    .map((t) => `${t.patientName} takes about ${Math.round(t.runMinutes / (24 * 60))} days in the lab.`)
    .join(" ");
  return Response.json({
    order,
    link: trackLink,
    notice: { channel, to: order.phoneMasked, text: registrationMessage({ channel, orderId, testNames: tests.map((c) => getTest(c).patientName), slowNote, link: trackLink, window: promise }) },
  });
});

// Desk board: open orders and those finished in the last 36 hours, plus refused scans (24 h).
export const GET = route(async function board(req: Request) {
  const actor = await requireStaff(req);
  if (actor instanceof Response) return actor;
  const since = new Date(Date.now() - 36 * 3600_000);
  // Every open order, however old (the oldest are often the stuck ones), plus recently finished ones.
  // A single "latest 100" list would silently drop old open orders on a busy day.
  const [open, done] = await Promise.all([
    Order.find({ releasedAt: null }).sort({ createdAt: 1 }).limit(1000).lean(),
    Order.find({ releasedAt: { $gte: since } }).sort({ releasedAt: -1 }).limit(100).lean(),
  ]);
  const docs = [...open, ...done];
  const refused = await LabEvent.aggregate([
    { $match: { serverTime: { $gte: new Date(Date.now() - 24 * 3600_000) }, "outcome.ok": false } },
    { $group: { _id: "$orderId", n: { $sum: 1 } } },
  ]);
  const refusedBy = Object.fromEntries(refused.map((r) => [r._id, r.n]));
  const now = new Date();
  const lab = await loadLab(now);
  return Response.json({ actor, lab, orders: docs.map((d) => ({ ...staffView(toDTO(d), now, lab), refusedScans: refusedBy[d.orderId] ?? 0 })) });
});
