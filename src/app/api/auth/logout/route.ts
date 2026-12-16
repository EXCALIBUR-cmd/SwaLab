import { route } from "@/lib/api";
import { clearCookie, currentSession, revokeSession, sameOrigin } from "@/lib/session";

// Signing out ends the session on the server, not just in the browser: the old cookie stops working.
export const POST = route(async function logout(req: Request) {
  if (!sameOrigin(req)) return Response.json({ ok: false }, { status: 403 });
  const s = await currentSession(req, new Date(), { touch: false });
  if (s) await revokeSession({ _id: s.sessionId }, "signed out");
  return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json", "Set-Cookie": clearCookie } });
});
