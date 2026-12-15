import { route } from "@/lib/api";
import { ensureDemoStaff, requireStaff } from "@/lib/auth";
import { LabEvent, Staff } from "@/lib/models";

// Owner only: see staff and switch accounts on or off. Switching off takes effect on the
// person's next request. Their past actions stay in the event log under their name.
export const GET = route(async function list(req: Request) {
  const actor = await requireStaff(req, ["owner"]);
  if (actor instanceof Response) return actor;
  await ensureDemoStaff();
  const staff = await Staff.find().sort({ _id: 1 }).lean();
  return Response.json({ ok: true, staff: staff.map((s) => ({ staffId: s._id, name: s.name, role: s.role, active: s.active })) });
});

export const POST = route(async function setActive(req: Request) {
  const actor = await requireStaff(req, ["owner"]);
  if (actor instanceof Response) return actor;
  const body = await req.json().catch(() => null);
  const staffId = String(body?.staffId ?? "");
  if (staffId === actor.staffId) return Response.json({ ok: false, message: "You can't switch off your own account." }, { status: 400 });
  const s = await Staff.findByIdAndUpdate(staffId, { active: !!body?.active }, { returnDocument: "after" }).lean();
  if (!s) return Response.json({ ok: false, message: "No such staff member." }, { status: 404 });
  await LabEvent.create({
    _id: crypto.randomUUID(), orderId: "-", type: body?.active ? "staff_on" : "staff_off", reason: `${s.name} (${s._id})`,
    actor, serverTime: new Date(), outcome: { ok: true, changed: true, message: `${s.name} ${s.active ? "switched on" : "switched off"}` },
  });
  return Response.json({ ok: true, message: `${s.name} is now ${s.active ? "active" : "switched off"}.` });
});
