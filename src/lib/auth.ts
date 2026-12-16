import { connectDB } from "./db";
import { hashPin } from "./pin";
import { Staff } from "./models";
import { can, type Capability } from "./permissions";
import { currentSession, sameOrigin, type SessionActorWithExpiry } from "./session";
import type { Role } from "./stages";

// Every staff API starts with requireStaff(req, capability). It returns the signed-in person, or
// a ready-made response: 403 for a request from another site, 401 without a valid server-side
// session, 403 when the person's role doesn't have the capability.
export async function requireStaff(req: Request, capability?: Capability): Promise<SessionActorWithExpiry | Response> {
  if (!sameOrigin(req)) return Response.json({ ok: false, message: "Request refused: it did not come from this site." }, { status: 403 });
  // Automatic refreshes (board polling) send X-Background: 1 and don't count as activity, so a
  // screen left open on a shared PC still signs out after the idle limit.
  const actor = await currentSession(req, new Date(), { touch: req.headers.get("x-background") !== "1" });
  if (!actor) return Response.json({ ok: false, error: "Please sign in.", message: "Please sign in." }, { status: 401 });
  if (capability && !can(actor.role, capability)) {
    const message = `${actor.name} (${actor.role}) is not allowed to do this.`;
    return Response.json({ ok: false, error: message, message }, { status: 403 });
  }
  return actor;
}

// MOCKED demo accounts, created on first use. A real lab would issue personal credentials and
// have each person set their own PIN.
export const DEMO_STAFF: { id: string; name: string; role: Role; pin: string }[] = [
  { id: "D1", name: "Asha (front desk)", role: "desk", pin: "1111" },
  { id: "C1", name: "Ravi (home collection)", role: "collector", pin: "2222" },
  { id: "T1", name: "Meena (technician)", role: "technician", pin: "3333" },
  { id: "R1", name: "Dr. Rao (pathologist)", role: "doctor", pin: "4444" },
  { id: "O1", name: "Owner", role: "owner", pin: "5555" },
];

export async function ensureDemoStaff() {
  await connectDB();
  if ((await Staff.estimatedDocumentCount()) > 0) return;
  const docs = await Promise.all(DEMO_STAFF.map(async (s) => ({ _id: s.id, name: s.name, role: s.role, pinHash: await hashPin(s.pin), active: true })));
  await Staff.insertMany(docs, { ordered: false }).catch((err: { code?: number }) => {
    if (err?.code !== 11000) throw err; // two first requests at once: the other one already seeded
  });
}

/** Only who did it goes into the audit log, never session details. */
export const who = (a: { staffId: string; name: string; role: Role }) => ({ staffId: a.staffId, name: a.name, role: a.role });
