import mongoose from "mongoose";
import { body, isResponse, query, route } from "@/lib/api";
import { appendEvent } from "@/lib/audit";
import { requireStaff, who } from "@/lib/auth";
import { CONTAINER_LABEL, getTest } from "@/lib/catalog";
import { blindIndex, encryptField, newToken, phoneHint, tokenHash } from "@/lib/crypto";
import { stableWindow } from "@/lib/eta";
import { inBackground, drainJobs } from "@/lib/jobs";
import { labSummary, AUDIENCE, reportEta, viewFor } from "@/lib/views";
import { loadLab } from "@/lib/labStatus";
import { registrationMessage } from "@/lib/messages";
import { Counter, LabEvent, Order } from "@/lib/models";
import { boardPage, changedSince } from "@/lib/orders";
import { can } from "@/lib/permissions";
import { BoardQuery, RegisterBody } from "@/lib/schemas";
import { toDTO } from "@/lib/serialize";
import { newOrder } from "@/lib/workflow";

// Front desk registers an order: one tube per container type, each with its own barcode.
// The phone (and email, if any) is stored encrypted; the tracking link's token is shown once,
// in the message to the patient, and only its keyed hash is stored.
export const POST = route(async function register(req: Request) {
  const actor = await requireStaff(req, "orders:register");
  if (isResponse(actor)) return actor;
  const input = await body(req, RegisterBody);
  if (isResponse(input)) return input;
  const { requestId, phone, tests, delivery } = input;
  const now = new Date();
  const lab = await loadLab();

  // The same form submitted twice (double click, retry after a timeout): return the order it
  // already created. The link was already sent to the patient and is not stored, so none is returned.
  const already = await Order.findOne({ requestId }).lean();
  const labelsOf = (o: { samples: { barcode: string; container: string }[]; tests: { barcode: string; code: string }[] }) =>
    o.samples.map((smp) => ({ barcode: smp.barcode, containerLabel: CONTAINER_LABEL[smp.container as keyof typeof CONTAINER_LABEL], tests: o.tests.filter((t) => t.barcode === smp.barcode).map((t) => getTest(t.code).name) }));
  if (already) return Response.json({ order: viewFor(actor.role, toDTO(already), now, lab), labels: labelsOf(already), link: null, repeated: true, notice: null });

  // Same phone, same test, unfinished, last 24 hours: probably a double registration. Found via
  // the blind index, so the phone number itself is never searched or compared in the database.
  const phoneIdx = blindIndex(phone);
  if (!input.confirmDuplicate) {
    const open = await Order.findOne({
      phoneIdx,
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
  const promise = stableWindow(null, reportEta(state, now, lab)!);
  const token = newToken();
  const contact = delivery.method === "email" ? delivery.contact : "";

  const session = await mongoose.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      [created] = await Order.create(
        [
          {
            requestId,
            orderId,
            phoneEnc: encryptField(phone, orderId),
            phoneIdx,
            phoneHint: phoneHint(phone),
            delivery: { method: delivery.method, contactEnc: contact ? encryptField(contact, orderId) : "" },
            access: [{ h: tokenHash(token), kind: "link", createdAt: now }],
            samples: state.samples,
            tests: state.tests.map((t) => ({ ...t, history: t.history.map((h) => ({ ...h, by: actor.name })) })),
            promise,
          },
        ],
        { session }
      );
      await appendEvent(
        { _id: crypto.randomUUID(), orderId, type: "register", actor: who(actor), serverTime: now, deviceTime: now, outcome: { ok: true, changed: true, message: `Registered ${tests.join(", ")}` } },
        session
      );
    });
  } catch (err) {
    // Two copies of the same form at the very same moment: the second hits the unique requestId.
    if ((err as { code?: number })?.code === 11000) {
      const first = await Order.findOne({ requestId }).lean();
      if (first) return Response.json({ order: viewFor(actor.role, toDTO(first), now, lab), labels: labelsOf(first), link: null, repeated: true, notice: null });
    }
    throw err;
  } finally {
    await session.endSession();
  }

  const link = `${new URL(req.url).origin}/track/${token}`;
  const channel = delivery.method === "whatsapp" ? "WhatsApp" : "SMS";
  const slowNote = tests
    .map(getTest)
    .filter((t) => t.runMinutes >= 24 * 60)
    .map((t) => `${t.patientName} takes about ${Math.round(t.runMinutes / (24 * 60))} days in the lab.`)
    .join(" ");
  // What to print on each tube label: container and test names (no clinical detail).
  const labels = state.samples.map((smp) => ({
    barcode: smp.barcode,
    containerLabel: CONTAINER_LABEL[smp.container],
    tests: state.tests.filter((t) => t.barcode === smp.barcode).map((t) => getTest(t.code).name),
  }));
  return Response.json({
    order: viewFor(actor.role, toDTO(created!), now, lab),
    labels,
    link, // shown once, to send to the patient; not stored
    notice: { channel, to: phoneHint(phone), text: registrationMessage({ channel, orderId, testNames: tests.map((c) => getTest(c).patientName), slowNote, link, window: promise }) },
  });
});

// The board: paged (oldest open orders first), each order in the shape allowed for the
// signed-in role. With `since`, only orders changed after that time (cheap incremental refresh).
export const GET = route(async function board(req: Request) {
  const actor = await requireStaff(req, "orders:board");
  if (isResponse(actor)) return actor;
  const q = query(req, BoardQuery);
  if (isResponse(q)) return q;
  const now = new Date();
  const audience = AUDIENCE[actor.role];
  const lab = await loadLab();

  let docs;
  let nextCursor: string | null = null;
  let complete = true;
  if (q.since) {
    ({ docs, complete } = await changedSince(new Date(q.since), 200, audience));
  } else {
    ({ docs, nextCursor } = await boardPage({ view: q.view, limit: q.limit, cursor: q.cursor, audience, now }));
  }

  // Refused scans in the last 24 h, for the lab and the owner: one query for this page only.
  let refused: Record<string, number> = {};
  if (audience === "lab" || audience === "full") {
    const ids = docs.map((d) => d.orderId);
    const rows = await LabEvent.aggregate<{ _id: string; n: number }>([
      { $match: { orderId: { $in: ids }, serverTime: { $gte: new Date(now.getTime() - 24 * 3600_000) }, "outcome.ok": false } },
      { $group: { _id: "$orderId", n: { $sum: 1 } } },
    ]);
    refused = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }

  inBackground(() => drainJobs({ maxJobs: 3, budgetMs: 5_000 })); // finish any due background work after replying
  return Response.json({
    audience,
    serverTime: now.toISOString(),
    nextCursor,
    complete,
    lab: can(actor.role, "lab:details") ? lab : labSummary(lab),
    orders: docs.map((d) => {
      const v = viewFor(actor.role, toDTO(d), now, lab);
      return audience === "lab" || audience === "full" ? { ...v, refusedScans: refused[d.orderId] ?? 0 } : v;
    }),
  });
});
