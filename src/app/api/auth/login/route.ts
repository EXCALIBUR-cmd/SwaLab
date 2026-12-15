import { route } from "@/lib/api";
import { ensureDemoStaff, sessionCookie } from "@/lib/auth";
import { pinMatches } from "@/lib/pin";
import { Staff } from "@/lib/models";
import { clientIp, isBlocked, recordFailure } from "@/lib/ratelimit";

// Staff sign-in with staff ID + PIN. Same message for every failure, so it doesn't reveal
// which part was wrong.
export const POST = route(async function login(req: Request) {
  const body = await req.json().catch(() => null);
  const staffId = String(body?.staffId ?? "").trim().toUpperCase();
  const pin = String(body?.pin ?? "");
  await ensureDemoStaff();
  // A 4-digit PIN is only 10,000 options, so wrong tries are limited per device and per staff ID.
  const tooMany = Response.json({ ok: false, error: "Too many wrong tries. Wait 15 minutes or ask the owner." }, { status: 429 });
  if ((await isBlocked(`login-ip:${clientIp(req)}`)) || (await isBlocked(`login:${staffId}`))) return tooMany;
  const s = await Staff.findById(staffId).lean();
  if (!s || !s.active || !pinMatches(staffId, pin, s.pinHash)) {
    const over = [await recordFailure(`login-ip:${clientIp(req)}`), await recordFailure(`login:${staffId}`)].some(Boolean);
    if (over) return tooMany;
    return Response.json({ ok: false, error: "Staff ID or PIN is wrong, or the account is switched off." }, { status: 401 });
  }
  return new Response(JSON.stringify({ ok: true, staff: { staffId: s._id, name: s.name, role: s.role } }), {
    headers: { "Content-Type": "application/json", "Set-Cookie": sessionCookie(s._id) },
  });
});
