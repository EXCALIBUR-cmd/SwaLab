import { isResponse, query, route } from "@/lib/api";
import { verifyChain, type ChainedEvent } from "@/lib/audit";
import { requireStaff } from "@/lib/auth";
import { LabEvent } from "@/lib/models";
import { PageQuery } from "@/lib/schemas";
import { orderIdOf } from "@/lib/workflow";

const MAX_VERIFY = 5_000; // one order never has this many events; beyond it, verification is skipped

// Audit trail for one order (lab staff and owner): every action, accepted or refused, in order,
// paged by sequence number. The whole chain is re-hashed on each request to prove nothing was
// changed, deleted or reordered since it was written.
export const GET = route(async function audit(req: Request, ctx: RouteContext<"/api/orders/[id]/events">) {
  const actor = await requireStaff(req, "orders:audit");
  if (isResponse(actor)) return actor;
  const q = query(req, PageQuery);
  if (isResponse(q)) return q;
  const orderId = orderIdOf(decodeURIComponent((await ctx.params).id));
  const after = q.cursor && /^\d+$/.test(q.cursor) ? Number(q.cursor) : 0;

  const all = (await LabEvent.find({ orderId }).sort({ seq: 1 }).limit(MAX_VERIFY).lean()) as unknown as ChainedEvent[];
  const chain = all.length < MAX_VERIFY ? verifyChain(all) : null;
  const page = all.filter((e) => e.seq > after).slice(0, q.limit);
  return Response.json({
    ok: true,
    chain, // { ok: true, count } or { ok: false, brokenAt, problem }
    nextCursor: page.length === q.limit && all.some((e) => e.seq > page[page.length - 1].seq) ? String(page[page.length - 1].seq) : null,
    events: page.map((e) => ({
      seq: e.seq, type: e.type, barcode: e.barcode, testCode: e.testCode, reason: e.reason,
      actor: e.actor, deviceTime: e.deviceTime, serverTime: e.serverTime, outcome: e.outcome,
    })),
  });
});
