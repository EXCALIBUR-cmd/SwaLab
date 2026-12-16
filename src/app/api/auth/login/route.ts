import { body, isResponse, route } from "@/lib/api";
import { ensureDemoStaff } from "@/lib/auth";
import { hashPin, verifyPin } from "@/lib/pin";
import { Staff } from "@/lib/models";
import { clientIp, isBlocked, recordFailure } from "@/lib/ratelimit";
import { LoginBody } from "@/lib/schemas";
import { createSession, sameOrigin } from "@/lib/session";
import { CAPABILITIES } from "@/lib/permissions";
import type { Role } from "@/lib/stages";

// Staff sign-in with staff ID + PIN.
// - One message for every failure, and the same work (a full scrypt) whether or not the account
//   exists, so neither the reply nor its timing reveals which part was wrong.
// - 5 wrong tries per 15 minutes per staff ID, 30 per network address, then a lock.
// - On success a new server-side session is created; an old-format PIN hash is upgraded.
export const POST = route(async function login(req: Request) {
  if (!sameOrigin(req)) return Response.json({ ok: false, error: "Request refused." }, { status: 403 });
  const input = await body(req, LoginBody);
  if (isResponse(input)) return Response.json({ ok: false, error: "Staff ID or PIN is wrong, or the account is switched off." }, { status: 401 });
  const { staffId, pin } = input;
  await ensureDemoStaff();
  const ip = clientIp(req);
  const tooMany = Response.json({ ok: false, error: "Too many wrong tries. Wait 15 minutes or ask the owner." }, { status: 429 });
  if ((await isBlocked(`login-ip:${ip}`, 30)) || (await isBlocked(`login:${staffId}`))) return tooMany;

  const s = await Staff.findById(staffId).select("+pinHash").lean();
  const check = await verifyPin(staffId, pin, s?.pinHash);
  if (!s || !s.active || !check.ok) {
    const over = [await recordFailure(`login-ip:${ip}`, 30), await recordFailure(`login:${staffId}`)].some(Boolean);
    if (over) return tooMany;
    return Response.json({ ok: false, error: "Staff ID or PIN is wrong, or the account is switched off." }, { status: 401 });
  }
  if (check.needsRehash) await Staff.updateOne({ _id: s._id }, { $set: { pinHash: await hashPin(pin) } });

  const session = await createSession(s._id, s.role as Role, req);
  return new Response(
    JSON.stringify({ ok: true, staff: { staffId: s._id, name: s.name, role: s.role }, capabilities: CAPABILITIES[s.role as Role], idleMinutes: session.idleMinutes }),
    { headers: { "Content-Type": "application/json", "Set-Cookie": session.cookie, "Cache-Control": "no-store" } }
  );
});
