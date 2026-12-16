import { isResponse, route } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { loadLab } from "@/lib/labStatus";
import { Order } from "@/lib/models";
import { toDTO } from "@/lib/serialize";
import { patientView } from "@/lib/views";
import { orderIdOf } from "@/lib/workflow";

// Desk and owner: see exactly what the patient sees (e.g. while on the phone with them), without
// needing the patient's secret link (which the server no longer has: only its hash is stored).
export const GET = route(async function preview(req: Request, ctx: RouteContext<"/api/orders/[id]/patient">) {
  const actor = await requireStaff(req, "orders:patient_preview");
  if (isResponse(actor)) return actor;
  const doc = await Order.findOne({ orderId: orderIdOf(decodeURIComponent((await ctx.params).id)) }).lean();
  if (!doc) return Response.json({ error: "Order not found." }, { status: 404 });
  return Response.json({ order: patientView(toDTO(doc), new Date(), await loadLab()) });
});
