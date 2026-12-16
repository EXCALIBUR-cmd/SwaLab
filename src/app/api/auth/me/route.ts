import { route } from "@/lib/api";
import { CAPABILITIES } from "@/lib/permissions";
import { currentSession } from "@/lib/session";

// Who is signed in, and when the session will expire if nothing happens. This check does not
// count as activity, so a page left open can't keep a session alive on its own.
export const GET = route(async function me(req: Request) {
  const s = await currentSession(req, new Date(), { touch: false });
  if (!s) return Response.json({ ok: false, error: "Please sign in." }, { status: 401 });
  return Response.json({
    ok: true,
    staff: { staffId: s.staffId, name: s.name, role: s.role },
    capabilities: CAPABILITIES[s.role],
    device: s.device,
    idleExpiresAt: s.idleExpiresAt,
    absoluteExpiresAt: s.absoluteExpiresAt,
  });
});
