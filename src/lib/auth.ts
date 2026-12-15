import { createHash, createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import { connectDB } from "./db";
import { Staff } from "./models";
import type { Actor, Role } from "./stages";

// Staff sign in with a staff ID and PIN. The server keeps no session table: the cookie holds
// the staff ID and an expiry, signed with a secret. Every request re-reads the staff record,
// so switching an account off takes effect on that person's very next click.

const COOKIE = "swalab_session";
const HOURS = 12;

function secret(): string {
  return process.env.SESSION_SECRET || createHash("sha256").update(`swalab-session:${process.env.MONGODB_URI ?? ""}`).digest("hex");
}

export function hashPin(staffId: string, pin: string): string {
  return scryptSync(pin, `swalab:${staffId}`, 32).toString("hex");
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function sessionCookie(staffId: string): string {
  const payload = Buffer.from(JSON.stringify({ sid: staffId, exp: Date.now() + HOURS * 3600_000 })).toString("base64url");
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=${payload}.${sign(payload)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${HOURS * 3600}${secure}`;
}

export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

function readSession(req: Request): string | null {
  const raw = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  if (!raw) return null;
  const [payload, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { sid, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof sid === "string" && exp > Date.now() ? sid : null;
  } catch {
    return null;
  }
}

export async function currentActor(req: Request): Promise<Actor | null> {
  const sid = readSession(req);
  if (!sid) return null;
  await connectDB();
  const s = await Staff.findById(sid).lean();
  if (!s || !s.active) return null;
  return { staffId: s._id, name: s.name, role: s.role as Role };
}

/** Use at the top of every staff API: returns the actor, or a ready-made 401/403 response. */
export async function requireStaff(req: Request, roles?: Role[]): Promise<Actor | Response> {
  const actor = await currentActor(req);
  if (!actor) return Response.json({ ok: false, error: "Please sign in.", message: "Please sign in." }, { status: 401 });
  if (roles && !roles.includes(actor.role)) {
    const message = `${actor.name} (${actor.role}) is not allowed to do this.`;
    return Response.json({ ok: false, error: message, message }, { status: 403 });
  }
  return actor;
}

// MOCKED demo accounts, created on first use. A real lab would issue personal credentials.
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
  await Staff.insertMany(DEMO_STAFF.map((s) => ({ _id: s.id, name: s.name, role: s.role, pinHash: hashPin(s.id, s.pin), active: true })));
}
