import { route } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { LabEvent } from "@/lib/models";
import { orderIdOf } from "@/lib/workflow";

// Audit trail: every action on an order, accepted or refused, with who, where and both times.
export const GET = route(async function audit(req: Request, ctx: RouteContext<"/api/orders/[id]/events">) {
  const actor = await requireStaff(req, ["owner", "doctor", "technician", "desk"]);
  if (actor instanceof Response) return actor;
  const { id } = await ctx.params;
  const events = await LabEvent.find({ orderId: orderIdOf(decodeURIComponent(id)) }).sort({ serverTime: 1 }).lean();
  return Response.json({
    ok: true,
    events: events.map((e) => ({
      type: e.type, barcode: e.barcode, testCode: e.testCode, reason: e.reason,
      actor: e.actor, deviceTime: e.deviceTime, serverTime: e.serverTime, outcome: e.outcome,
    })),
  });
});
