import { route } from "@/lib/api";
import { safeEqual } from "@/lib/crypto";
import { drainJobs } from "@/lib/jobs";
import { scheduleQueueRecount } from "@/lib/labStatus";
import "@/lib/labStatus"; // registers the job handlers

// Safety net for background jobs: a scheduled call (Vercel Cron, see vercel.json) runs anything
// still waiting, e.g. if no request came along after a lab change. Protected by CRON_SECRET,
// which Vercel sends as a Bearer token.
export const GET = route(async function run(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (secret.length < 32 || !safeEqual(given, secret)) return Response.json({ ok: false }, { status: 401 });
  await scheduleQueueRecount();
  const results = await drainJobs({ maxJobs: 20, budgetMs: 50_000 });
  return Response.json({ ok: true, ran: results });
});
