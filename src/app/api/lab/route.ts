import { body, isResponse, route } from "@/lib/api";
import { appendEvent } from "@/lib/audit";
import { requireStaff, who } from "@/lib/auth";
import { CATALOG, type Section } from "@/lib/catalog";
import { drainJobs, inBackground } from "@/lib/jobs";
import { loadLab, rebuildNotices, scheduleWindowRefresh } from "@/lib/labStatus";
import { Job, LabNotice } from "@/lib/models";
import { can } from "@/lib/permissions";
import { LabBody } from "@/lib/schemas";
import { addMinutes, formatIST, istDate, nextBatch } from "@/lib/time";
import { labSummary } from "@/lib/views";

// Upcoming batch runs that can be cancelled, e.g. "Hormones 2:00 pm today".
function upcomingRuns(now: Date) {
  const runs = new Map<string, { section: Section; at: string; tests: string[] }>();
  for (const t of CATALOG.filter((c) => c.mode === "batch")) {
    let from = now;
    for (let i = 0; i < 3; i++) {
      const at = nextBatch(from, t.batchTimes ?? []);
      const key = `${t.section}@${at.toISOString()}`;
      const r = runs.get(key) ?? { section: t.section, at: at.toISOString(), tests: [] };
      r.tests.push(t.name);
      runs.set(key, r);
      from = addMinutes(at, 1);
    }
  }
  return [...runs.values()].sort((a, b) => a.at.localeCompare(b.at));
}

// Lab status. Lab staff and the owner see everything (queues, notices, upcoming runs, the last
// background recalculation); everyone else sees only which delays affect patients.
export const GET = route(async function status(req: Request) {
  const actor = await requireStaff(req, "orders:board");
  if (isResponse(actor)) return actor;
  const now = new Date();
  const lab = await loadLab();
  if (!can(actor.role, "lab:details")) return Response.json({ ok: true, summary: labSummary(lab) });
  const [notices, lastRefresh] = await Promise.all([
    LabNotice.find({ endedAt: null }).sort({ createdAt: -1 }).limit(100).lean(),
    Job.findOne({ type: "refresh_windows" }).sort({ createdAt: -1 }).lean(),
  ]);
  inBackground(() => drainJobs({ maxJobs: 3, budgetMs: 5_000 }));
  return Response.json({
    ok: true,
    lab,
    notices: notices
      .filter((n) => n.kind === "down" || (n.kind === "cancelled_run" && n.runAt && n.runAt > addMinutes(now, -24 * 60)) || (n.kind === "closed_day" && n.day && n.day >= istDate(now)))
      .map((n) => ({ id: n._id, kind: n.kind, section: n.section, until: n.until, runAt: n.runAt, day: n.day, reason: n.reason, by: n.by?.name, createdAt: n.createdAt })),
    runs: upcomingRuns(now),
    lastRefresh: lastRefresh ? { status: lastRefresh.status, at: lastRefresh.doneAt ?? lastRefresh.updatedAt, result: lastRefresh.result } : null,
  });
});

// Technicians report analysers and cancelled runs; only the owner closes the lab for a day.
// The change is saved and the shared lab state updated at once; recalculating every patient's
// window is queued as a background job, so this request stays fast however many orders are open.
export const POST = route(async function change(req: Request) {
  const input = await body(req, LabBody);
  if (isResponse(input)) return input;
  const actor = await requireStaff(req, input.action === "close_day" ? "lab:close_day" : "lab:report");
  if (isResponse(actor)) return actor;
  const now = new Date();
  const by = who(actor);
  const bad = (message: string) => Response.json({ ok: false, message }, { status: 400 });
  let summary: string;
  let section: string | null = null;

  if (input.action === "down") {
    const until = new Date(input.until);
    if (until <= now) return bad("Give the expected time it will be working again (in the future).");
    section = input.section;
    await LabNotice.updateMany({ kind: "down", section, endedAt: null }, { endedAt: now, endedBy: by });
    await LabNotice.create({ _id: crypto.randomUUID(), kind: "down", section, until, reason: input.reason, by });
    summary = `${section} analyser down until ${formatIST(until)}: ${input.reason}`;
  } else if (input.action === "cancel_run") {
    const runAt = new Date(input.runAt);
    section = input.section;
    if (await LabNotice.exists({ kind: "cancelled_run", section, runAt, endedAt: null })) return bad("That run is already cancelled.");
    await LabNotice.create({ _id: crypto.randomUUID(), kind: "cancelled_run", section, runAt, reason: input.reason, by });
    summary = `${section} run at ${formatIST(runAt)} cancelled: ${input.reason}`;
  } else if (input.action === "close_day") {
    if (input.day < istDate(now)) return bad("Pick today or a future date.");
    if (await LabNotice.exists({ kind: "closed_day", day: input.day, endedAt: null })) return bad("The lab is already marked closed that day.");
    await LabNotice.create({ _id: crypto.randomUUID(), kind: "closed_day", day: input.day, reason: input.reason, by });
    summary = `Lab closed on ${input.day}: ${input.reason}`;
  } else {
    const n = await LabNotice.findOne({ _id: input.id, endedAt: null });
    if (!n) return bad("That notice is already over.");
    if (n.kind === "closed_day" && !can(actor.role, "lab:close_day")) return Response.json({ ok: false, message: "Only the owner can reopen a closed day." }, { status: 403 });
    n.endedAt = now;
    n.endedBy = by;
    await n.save();
    section = n.section ?? null;
    summary = n.kind === "down" ? `${n.section} analyser working again` : n.kind === "cancelled_run" ? `${n.section} run at ${formatIST(n.runAt!)} back on` : `Lab open again on ${n.day}`;
  }

  await rebuildNotices(now);
  await scheduleWindowRefresh();
  inBackground(() => drainJobs({ maxJobs: 3, budgetMs: 8_000 }));
  await appendEvent({
    _id: crypto.randomUUID(), orderId: "-", type: `lab_${input.action}`, section, reason: "reason" in input ? input.reason : null, actor: by,
    serverTime: now, deviceTime: now, outcome: { ok: true, changed: true, message: summary },
  });
  return Response.json({ ok: true, message: `${summary}. Patients' expected times are being recalculated in the background.` });
});
