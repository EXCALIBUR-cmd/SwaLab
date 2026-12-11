import { route } from "@/lib/api";
import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models";
import { getTest, SECTIONS, type Section } from "@/lib/catalog";
import { STAGES, STAGE_LABEL, scanPointFor, stageIndex, type Stage } from "@/lib/stages";
// One scan moves every matching test of the sample one step at this station.
// Stations: "collection", "reception", "<Section>:load", "<Section>:out", "reject".
type Rule = { from: Stage; to: Stage; section?: Section };

function ruleFor(station: string): Rule | null {
  if (station === "collection") return { from: "registered", to: "collected" };
  if (station === "reception") return { from: "collected", to: "in_lab" };
  const [section, step] = station.split(":") as [Section, string];
  if (!SECTIONS.includes(section)) return null;
  if (step === "load") return { from: "in_lab", to: "testing", section };
  if (step === "out") return { from: "testing", to: "checking", section };
  return null;
}

export const POST = route(async function postHandler(req: Request) {
  const body = await req.json().catch(() => null);
  const sampleId = String(body?.sampleId ?? "").trim().toUpperCase();
  if (body?.station === "reject") return rejectSample(sampleId);
  const rule = ruleFor(String(body?.station ?? ""));
  if (!rule) return Response.json({ ok: false, message: "Pick a station first." }, { status: 400 });

  await connectDB();
  const doc = await Order.findOne({ sampleId });
  if (!doc) return Response.json({ ok: false, message: `${sampleId || "That code"} is not a registered sample.` }, { status: 404 });
  if (doc.releasedAt) return Response.json({ ok: false, message: `${sampleId}: report already released.` });

  const now = new Date();
  const moved: string[] = [];
  const blocked: string[] = [];
  const missed = new Set<string>();
  for (const t of doc.tests) {
    if (rule.section && getTest(t.code).section !== rule.section) continue;
    const from = stageIndex(t.stage as Stage);
    const to = stageIndex(rule.to);
    if (from >= to) continue; // already at or past this step: scanning twice changes nothing
    // A tube marked unusable must not be tested: only a fresh collection may move it on.
    if (t.recollect && t.stage === "registered" && rule.to !== "collected") {
      blocked.push(getTest(t.code).name);
      continue;
    }
    // Someone earlier forgot to scan. Don't block the person holding the tube now:
    // fill in the skipped steps, marked so the board can show where scans get missed.
    for (let i = from + 1; i < to; i++) {
      t.history.push({ stage: STAGES[i], at: now, note: "scan missed" });
      missed.add(scanPointFor(STAGES[i], getTest(t.code).section));
    }
    t.stage = rule.to;
    t.history.push({ stage: rule.to, at: now });
    if (rule.to === "collected") t.recollect = false; // the fresh sample has been taken
    moved.push(getTest(t.code).name);
  }

  if (blocked.length > 0 && moved.length === 0) {
    return Response.json({
      ok: false,
      message: `${sampleId}: this tube was marked unusable for ${blocked.join(", ")}. Collect a fresh sample first.`,
    });
  }

  if (moved.length === 0) {
    const where = doc.tests
      .filter((t) => !rule.section || getTest(t.code).section === rule.section)
      .map((t) => `${getTest(t.code).name}: ${STAGE_LABEL[t.stage as Stage]}`)
      .join("; ");
    return Response.json({
      ok: false,
      message: `Nothing to move for ${sampleId} at this station.${where ? ` Current: ${where}.` : " It has no tests for this section."}`,
    });
  }
  await doc.save();
  const extra = missed.size > 0 ? ` (missed scan filled in: ${[...missed].join(", ")})` : ""; return Response.json({ ok: true, message: `${sampleId}: ${moved.join(", ")} → ${STAGE_LABEL[rule.to]}${extra}` });
});

// The tube can't be used (clotted, leaked, wrong tube, kept too warm). Every test on it
// that isn't finished needs a fresh sample, so those tests go back to the start.
// Finished tests keep their results.
async function rejectSample(sampleId: string) {
  await connectDB();
  const doc = await Order.findOne({ sampleId });
  if (!doc) return Response.json({ ok: false, message: `${sampleId || "That code"} is not a registered sample.` }, { status: 404 });
  if (doc.releasedAt) return Response.json({ ok: false, message: `${sampleId}: report already released.` });
  const now = new Date();
  const reset: string[] = [];
  for (const t of doc.tests) {
    if (t.stage === "done" || t.recollect) continue;
    t.stage = "registered";
    t.recollect = true;
    t.repeat = false;
    t.history.push({ stage: "registered", at: now, note: "sample unusable: new sample needed" });
    reset.push(getTest(t.code).name);
  }
  if (reset.length === 0) return Response.json({ ok: false, message: `${sampleId}: nothing to reset (all tests finished or already waiting for a new sample).` });
  await doc.save();
  return Response.json({ ok: true, message: `${sampleId}: new sample needed for ${reset.join(", ")}. Contact the patient.` });
}
