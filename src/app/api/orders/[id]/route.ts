import { isResponse, route } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { loadLab } from "@/lib/labStatus";
import { Order } from "@/lib/models";
import { toDTO } from "@/lib/serialize";
import { viewFor } from "@/lib/views";
import { orderIdOf } from "@/lib/workflow";

// One order, by order number or any tube barcode, in the shape allowed for the signed-in role.
export const GET = route(async function detail(req: Request, ctx: RouteContext<"/api/orders/[id]">) {
  const actor = await requireStaff(req, "orders:board");
  if (isResponse(actor)) return actor;
  const raw = decodeURIComponent((await ctx.params).id).trim().toUpperCase();
  if (!/^LAB-\d{6}-\d{4}(-[A-Z]+\d*)?$/.test(raw)) return Response.json({ ok: false, message: "That is not an order number or tube barcode." }, { status: 400 });
  const doc = await Order.findOne({ orderId: orderIdOf(raw) }).lean();
  if (!doc) return Response.json({ ok: false, message: `${raw} is not a registered order or tube.` }, { status: 404 });
  return Response.json({ ok: true, order: viewFor(actor.role, toDTO(doc), new Date(), await loadLab()) });
});
