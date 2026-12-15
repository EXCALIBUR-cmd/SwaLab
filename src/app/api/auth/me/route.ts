import { route } from "@/lib/api";
import { currentActor } from "@/lib/auth";

export const GET = route(async function me(req: Request) {
  const actor = await currentActor(req);
  return actor ? Response.json({ ok: true, staff: actor }) : Response.json({ ok: false, error: "Please sign in." }, { status: 401 });
});
