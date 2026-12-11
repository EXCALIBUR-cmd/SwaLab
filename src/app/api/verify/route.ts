import { route } from "@/lib/api";
import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models";
import { getTest } from "@/lib/catalog";

// Technician check, per test: "ok" marks the result ready; "repeat" sends it back to the bench.
export const POST = route(async function postHandler(req: Request) {
  const body = await req.json().catch(() => null);
  const sampleId = String(body?.sampleId ?? "").trim().toUpperCase();
  const code = String(body?.code ?? "");
  const action = body?.action;
  if (action !== "ok" && action !== "repeat") return Response.json({ ok: false, message: "Unknown action." }, { status: 400 });

  await connectDB();
  const doc = await Order.findOne({ sampleId });
  const t = doc?.tests.find((x) => x.code === code);
  if (!doc || !t) return Response.json({ ok: false, message: "Sample or test not found." }, { status: 404 });
  if (t.stage !== "checking") return Response.json({ ok: false, message: `${getTest(code).name} is not waiting for a check.` });

  const now = new Date();
  if (action === "ok") {
    t.stage = "done";
    t.history.push({ stage: "done", at: now });
  } else {
    t.repeat = true;
    t.stage = "in_lab";
    t.history.push({ stage: "in_lab", at: now, note: "repeat requested" });
  }
  await doc.save();
  return Response.json({ ok: true, message: `${sampleId}: ${getTest(code).name} → ${action === "ok" ? "Result ready" : "sent back for a repeat run"}` });
});

// The verification desk loads a sample to see which tests are waiting for a check.
export const GET = route(async function getHandler(req: Request) {
  const sampleId = (new URL(req.url).searchParams.get("sampleId") ?? "").trim().toUpperCase();
  await connectDB();
  const doc = await Order.findOne({ sampleId }).lean();
  if (!doc) return Response.json({ ok: false, message: `${sampleId || "That code"} is not a registered sample.` }, { status: 404 });
  return Response.json({
    ok: true,
    sampleId,
    tests: doc.tests.map((t) => ({ code: t.code, name: getTest(t.code).name, stage: t.stage, repeat: t.repeat })),
  });
});
