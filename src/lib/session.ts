import { connectDB } from "./db";
import { newToken, tokenHash } from "./crypto";
import { Session, Staff } from "./models";
import type { Actor, Role } from "./stages";

// Server-side sessions.
// - The cookie holds a random 192-bit token; the database holds only its keyed hash.
// - The server decides expiry on every request: an idle limit and an absolute limit, per device.
// - Any single session, or all of a person's sessions, can be revoked and stop working at once.
// - Staff accounts are re-read on every request; switching one off ends all its sessions.

export const COOKIE = "swalab_sid";

// Shared lab PCs (desk, lab, doctor, owner) sign out after 15 idle minutes. Collection phones are
// personal and often offline (signing back in needs a connection), so their idle limit is longer;
// sensitive sign-offs need the PIN again anyway, and collectors cannot make them.
export const POLICY = {
  shared: { idleMinutes: 15, absoluteHours: 12 },
  personal: { idleMinutes: 240, absoluteHours: 12 },
} as const;
export type Device = keyof typeof POLICY;
export const deviceFor = (role: Role): Device => (role === "collector" ? "personal" : "shared");

const TOUCH_EVERY_MS = 60_000; // write lastSeenAt at most once a minute per session

export type SessionTimes = { idleExpiresAt: Date; absoluteExpiresAt: Date; revokedAt?: Date | null; lastSeenAt: Date };
export type SessionStatus = "active" | "idle" | "expired" | "revoked";

/** Pure: is this session usable at `now`? */
export function sessionStatus(s: SessionTimes, now: Date): SessionStatus {
  if (s.revokedAt) return "revoked";
  if (now >= s.absoluteExpiresAt) return "expired";
  if (now >= s.idleExpiresAt) return "idle";
  return "active";
}

/** Pure: the new idle expiry after activity, never past the absolute expiry; null = no write needed. */
export function touched(s: SessionTimes, device: Device, now: Date): Date | null {
  if (now.getTime() - s.lastSeenAt.getTime() < TOUCH_EVERY_MS) return null;
  const idle = new Date(now.getTime() + POLICY[device].idleMinutes * 60_000);
  return idle < s.absoluteExpiresAt ? idle : s.absoluteExpiresAt;
}

function cookieHeader(value: string, maxAgeSeconds: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
}
export const clearCookie = cookieHeader("", 0);

export async function createSession(staffId: string, role: Role, req: Request, now = new Date()) {
  const token = newToken(24);
  const device = deviceFor(role);
  const p = POLICY[device];
  const absoluteExpiresAt = new Date(now.getTime() + p.absoluteHours * 3600_000);
  await Session.create({
    _id: tokenHash(token),
    pid: newToken(9),
    staffId,
    device,
    createdAt: now,
    lastSeenAt: now,
    idleExpiresAt: new Date(now.getTime() + p.idleMinutes * 60_000),
    absoluteExpiresAt,
    userAgent: (req.headers.get("user-agent") ?? "").slice(0, 200),
  });
  return { cookie: cookieHeader(token, p.absoluteHours * 3600), device, idleMinutes: p.idleMinutes };
}

function tokenFrom(req: Request): string | null {
  const raw = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  const token = raw?.slice(COOKIE.length + 1) ?? "";
  return /^[A-Za-z0-9_-]{20,64}$/.test(token) ? token : null;
}

export type SessionActor = Actor & { sessionId: string; pid: string; device: Device };

export type SessionActorWithExpiry = SessionActor & { idleExpiresAt: Date; absoluteExpiresAt: Date };

/** `touch: false` checks the session without counting as activity (used by the sign-out timer). */
export async function currentSession(req: Request, now = new Date(), opts: { touch?: boolean } = {}): Promise<SessionActorWithExpiry | null> {
  const token = tokenFrom(req);
  if (!token) return null;
  await connectDB();
  const id = tokenHash(token);
  const s = await Session.findById(id).lean();
  if (!s || sessionStatus(s, now) !== "active") return null;
  const staff = await Staff.findById(s.staffId).lean();
  if (!staff || !staff.active) {
    await revokeAll(s.staffId, "account switched off", now);
    return null;
  }
  const idle = opts.touch === false ? null : touched(s, s.device as Device, now);
  if (idle) await Session.updateOne({ _id: id, revokedAt: null }, { $set: { lastSeenAt: now, idleExpiresAt: idle } });
  return {
    staffId: staff._id,
    name: staff.name,
    role: staff.role as Role,
    sessionId: id,
    pid: s.pid,
    device: s.device as Device,
    idleExpiresAt: idle ?? s.idleExpiresAt,
    absoluteExpiresAt: s.absoluteExpiresAt,
  };
}

export async function revokeSession(filter: { _id?: string; pid?: string }, reason: string, now = new Date()) {
  return Session.updateOne({ ...filter, revokedAt: null }, { $set: { revokedAt: now, revokedReason: reason } });
}

export async function revokeAll(staffId: string, reason: string, now = new Date()) {
  return Session.updateMany({ staffId, revokedAt: null }, { $set: { revokedAt: now, revokedReason: reason } });
}

/**
 * Cross-site request protection for anything that changes data: the cookie is SameSite=Strict,
 * and the request's Origin (sent by browsers on POST) must be this site.
 */
export function sameOrigin(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true;
  const origin = req.headers.get("origin");
  if (!origin) return process.env.NODE_ENV !== "production"; // tools and tests in development only
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    return false;
  }
}
