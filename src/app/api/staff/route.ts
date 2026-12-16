import { body, isResponse, route } from "@/lib/api";
import { appendEvent } from "@/lib/audit";
import { ensureDemoStaff, requireStaff, who } from "@/lib/auth";
import { Session, Staff } from "@/lib/models";
import { StaffBody } from "@/lib/schemas";
import { revokeAll, revokeSession, sessionStatus } from "@/lib/session";

// Owner only: staff accounts and their signed-in devices. Switching an account off, or ending
// a session, takes effect on that person's very next request. Every change is audited.
export const GET = route(async function list(req: Request) {
  const actor = await requireStaff(req, "staff:manage");
  if (isResponse(actor)) return actor;
  await ensureDemoStaff();
  const now = new Date();
  const [staff, sessions] = await Promise.all([
    Staff.find().sort({ _id: 1 }).lean(),
    Session.find({ revokedAt: null, absoluteExpiresAt: { $gt: now } }).sort({ lastSeenAt: -1 }).limit(500).lean(),
  ]);
  return Response.json({
    ok: true,
    staff: staff.map((s) => ({
      staffId: s._id,
      name: s.name,
      role: s.role,
      active: s.active,
      sessions: sessions
        .filter((x) => x.staffId === s._id && sessionStatus(x, now) === "active")
        .map((x) => ({ pid: x.pid, device: x.device, since: x.createdAt, lastSeenAt: x.lastSeenAt, idleExpiresAt: x.idleExpiresAt, current: x.pid === actor.pid })),
    })),
  });
});

export const POST = route(async function change(req: Request) {
  const actor = await requireStaff(req, "staff:manage");
  if (isResponse(actor)) return actor;
  const input = await body(req, StaffBody);
  if (isResponse(input)) return input;
  const now = new Date();
  let message: string;

  if (input.action === "set_active") {
    if (input.staffId === actor.staffId) return Response.json({ ok: false, message: "You can't switch off your own account." }, { status: 400 });
    const s = await Staff.findByIdAndUpdate(input.staffId, { active: input.active }, { returnDocument: "after" }).lean();
    if (!s) return Response.json({ ok: false, message: "No such staff member." }, { status: 404 });
    if (!input.active) await revokeAll(s._id, "account switched off", now);
    message = `${s.name} is now ${s.active ? "active" : "switched off, and signed out everywhere"}.`;
  } else if (input.action === "revoke_all") {
    const r = await revokeAll(input.staffId, `signed out by ${actor.name}`, now);
    message = `${r.modifiedCount} session(s) of ${input.staffId} ended.`;
  } else {
    const r = await revokeSession({ pid: input.pid }, `signed out by ${actor.name}`, now);
    if (!r.modifiedCount) return Response.json({ ok: false, message: "That session has already ended." }, { status: 404 });
    message = "Session ended. That device must sign in again.";
  }
  await appendEvent({
    _id: crypto.randomUUID(), orderId: "-", type: `staff_${input.action}`, reason: JSON.stringify({ ...input }), actor: who(actor),
    serverTime: now, deviceTime: now, outcome: { ok: true, changed: true, message },
  });
  return Response.json({ ok: true, message });
});
