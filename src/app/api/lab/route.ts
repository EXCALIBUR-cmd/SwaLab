import { route } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { CATALOG, SECTIONS, type Section } from "@/lib/catalog";
import { LabEvent, LabNotice } from "@/lib/models";
import { forgetLab, loadLab, refreshWindows } from "@/lib/labStatus";
import { addMinutes, formatIST, istDate, nextBatch } from "@/lib/time";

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

// Any signed-in staff member can see the lab status; it explains delays on the board.
export const GET = route(async function status(req: Request) {
  const actor = await requireStaff(req);
  if (actor instanceof Response) return actor;
  const now = new Date();
  const [lab, notices] = await Promise.all([loadLab(now), LabNotice.find({ endedAt: null }).sort({ createdAt: -1 }).lean()]);
  return Response.json({
    ok: true,
    lab,
    notices: notices
      .filter((n) => n.kind === "down" || (n.kind === "cancelled_run" && n.runAt && n.runAt > addMinutes(now, -24 * 60)) || (n.kind === "closed_day" && n.day && n.day >= istDate(now)))
      .map((n) => ({ id: n._id, kind: n.kind, section: n.section, until: n.until, runAt: n.runAt, day: n.day, reason: n.reason, by: n.by?.name, createdAt: n.createdAt })),
    runs: upcomingRuns(now),
  });
});

// Technicians report analysers and cancelled runs; only the owner closes the lab for a day.
export const POST = route(async function change(req: Request) {
  const body = await req.json().catch(() => null);
  const action = String(body?.action ?? "");
  const actor = await requireStaff(req, action === "close_day" ? ["owner"] : ["technician", "owner"]);
  if (actor instanceof Response) return actor;
  const now = new Date();
  const section = SECTIONS.includes(body?.section) ? (body.section as Section) : null;
  const reason = String(body?.reason ?? "").trim().slice(0, 200);
  const bad = (message: string) => Response.json({ ok: false, message }, { status: 400 });
  let summary: string;

  if (action === "down") {
    const until = new Date(String(body?.until ?? ""));
    if (!section) return bad("Pick a section.");
    if (Number.isNaN(until.getTime()) || until <= now) return bad("Give the expected time it will be working again (in the future).");
    if (!reason) return bad("Say what happened (e.g. analyser error, service visit).");
    // One open "down" per section: a new report replaces the old expected time.
    await LabNotice.updateMany({ kind: "down", section, endedAt: null }, { endedAt: now, endedBy: actor });
    await LabNotice.create({ _id: crypto.randomUUID(), kind: "down", section, until, reason, by: actor });
    summary = `${section} analyser down until ${formatIST(until)}: ${reason}`;
  } else if (action === "cancel_run") {
    const runAt = new Date(String(body?.runAt ?? ""));
    if (!section || Number.isNaN(runAt.getTime())) return bad("Pick the run to cancel.");
    if (!reason) return bad("Say why the run is cancelled.");
    if (await LabNotice.exists({ kind: "cancelled_run", section, runAt, endedAt: null })) return bad("That run is already cancelled.");
    await LabNotice.create({ _id: crypto.randomUUID(), kind: "cancelled_run", section, runAt, reason, by: actor });
    summary = `${section} run at ${formatIST(runAt)} cancelled: ${reason}`;
  } else if (action === "close_day") {
    const day = String(body?.day ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < istDate(now)) return bad("Pick today or a future date.");
    if (!reason) return bad("Give the reason (e.g. Diwali).");
    if (await LabNotice.exists({ kind: "closed_day", day, endedAt: null })) return bad("The lab is already marked closed that day.");
    await LabNotice.create({ _id: crypto.randomUUID(), kind: "closed_day", day, reason, by: actor });
    summary = `Lab closed on ${day}: ${reason}`;
  } else if (action === "end") {
    // Analyser fixed, run back on, or closure undone. Kept in the history, never deleted.
    const n = await LabNotice.findOne({ _id: String(body?.id ?? ""), endedAt: null });
    if (!n) return bad("That notice is already over.");
    if (n.kind === "closed_day" && actor.role !== "owner") return Response.json({ ok: false, message: "Only the owner can reopen a closed day." }, { status: 403 });
    n.endedAt = now;
    n.endedBy = actor;
    await n.save();
    summary = n.kind === "down" ? `${n.section} analyser working again` : n.kind === "cancelled_run" ? `${n.section} run at ${formatIST(n.runAt!)} back on` : `Lab open again on ${n.day}`;
  } else {
    return bad("Unknown action.");
  }

  // Move every affected patient's window once, now, rather than as each one refreshes.
  forgetLab();
  const lab = await loadLab(now);
  const { moved } = await refreshWindows(lab, now);
  await LabEvent.create({
    _id: crypto.randomUUID(), orderId: "-", type: `lab_${action}`, section: section ?? undefined, reason, actor,
    serverTime: now, deviceTime: now, outcome: { ok: true, changed: true, message: summary },
  });
  return Response.json({
    ok: true,
    message: `${summary}. ${moved === 0 ? "No patient's expected time changed." : `${moved} patient${moved === 1 ? "'s" : "s'"} expected time changed; each would get one update message (mocked).`}`,
  });
});
