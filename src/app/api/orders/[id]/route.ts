import { route } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { Order } from "@/lib/models";
import { toDTO } from "@/lib/serialize";
import { staffView } from "@/lib/views";
import { orderIdOf } from "@/lib/workflow";
import { loadLab } from "@/lib/labStatus";

// One order for the review desk. Accepts the order number or any of its tube barcodes.
export const GET = route(async function detail(req: Request, ctx: RouteContext<"/api/orders/[id]">) {
  const actor = await requireStaff(req);
  if (actor instanceof Response) return actor;
  const { id } = await ctx.params;
  const doc = await Order.findOne({ orderId: orderIdOf(decodeURIComponent(id)) }).lean();
  if (!doc) return Response.json({ ok: false, message: `${decodeURIComponent(id)} is not a registered order or tube.` }, { status: 404 });
  return Response.json({ ok: true, order: staffView(toDTO(doc), new Date(), await loadLab()) });
});
