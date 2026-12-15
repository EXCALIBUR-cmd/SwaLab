"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { LAB_POLICY } from "@/lib/catalog";
import { newEvent, sendEvent, type SendResult } from "@/lib/client";
import { readJson } from "@/lib/http";
import { STAGE_LABEL, stageIndex, type Actor } from "@/lib/stages";
import { formatIST } from "@/lib/time";
import type { StaffOrder } from "@/lib/views";

type Test = StaffOrder["tests"][number];

// One screen for the three sign-offs after a result comes out:
//   technician verifies (or repeats)  ->  doctor authorises (or sends back)  ->  desk/doctor sends it.
// Each sign-off is tied to the result version it saw; correcting a result makes a new version and
// all sign-offs must be done again. Buttons only appear for your role, and the server checks again.
function TestRow({ t, staff, act }: { t: Test; staff: Actor; act: (type: string, t: Test, reason?: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<"" | "repeat" | "send_back" | "amend">("");
  const r = staff.role;
  const hasResult = stageIndex(t.stage) >= stageIndex("verified"); // a checked result exists

  const btn = "rounded-lg px-3 py-1.5 text-sm text-white disabled:opacity-40";
  async function confirm() {
    if (!mode) return;
    await act(mode, t, reason.trim() || undefined);
    setMode("");
    setReason("");
  }

  return (
    <li className="rounded-lg border bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">
            {t.name} {t.resultVersion > 0 && <span className="text-xs text-violet-700">result v{t.resultVersion}</span>}
          </p>
          <p className="text-xs text-slate-500">
            {STAGE_LABEL[t.stage]}
            {t.verifiedVersion != null && ` · verified v${t.verifiedVersion}`}
            {t.authorisedVersion != null && ` · authorised v${t.authorisedVersion}`}
            {t.releasedVersion != null && ` · sent v${t.releasedVersion}`}
            {t.stage !== "released" && t.releaseEta && ` · expected out ${formatIST(t.releaseEta)}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {t.stage === "result_ready" && r === "technician" && (
            <>
              <button onClick={() => act("verify", t)} className={`${btn} bg-emerald-600`}>Verify result</button>
              <button onClick={() => setMode("repeat")} className={`${btn} bg-amber-500`}>Repeat test</button>
            </>
          )}
          {t.stage === "verified" && r === "doctor" && (
            <>
              <button onClick={() => act("authorise", t)} className={`${btn} bg-emerald-700`}>Approve (authorise)</button>
              <button onClick={() => setMode("send_back")} className={`${btn} bg-amber-500`}>Send back for re-check</button>
            </>
          )}
          {t.stage === "authorised" && (r === "desk" || r === "doctor") && (
            <button onClick={() => act("release", t)} className={`${btn} bg-teal-700`}>Send to patient</button>
          )}
          {hasResult && (r === "technician" || r === "doctor") && (
            <button onClick={() => setMode("amend")} className="rounded-lg border px-3 py-1.5 text-sm">Correct result</button>
          )}
        </div>
      </div>
      {mode && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={mode === "amend" ? "Why is the result being corrected? (required)" : "Reason (optional)"}
            className="min-w-60 flex-1 rounded-lg border px-3 py-1.5 text-sm"
          />
          <button disabled={mode === "amend" && !reason.trim()} onClick={confirm} className={`${btn} bg-slate-800`}>
            {mode === "repeat" ? "Confirm repeat" : mode === "send_back" ? "Confirm send back" : "Save correction"}
          </button>
          <button onClick={() => setMode("")} className="text-sm underline">Cancel</button>
          {mode === "amend" && (
            <p className="w-full text-xs text-slate-500">
              Creates result v{t.resultVersion + 1}. Verification and approval must be done again
              {t.releasedVersion != null ? "; the patient is told a corrected report is coming." : "."}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function Review({ staff }: { staff: Actor }) {
  const params = useSearchParams();
  const [code, setCode] = useState(params.get("order") ?? "");
  const [order, setOrder] = useState<StaffOrder | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<SendResult | null>(null);

  const load = useCallback(async (id: string) => {
    if (!id.trim()) return;
    const d = await readJson(await fetch(`/api/orders/${encodeURIComponent(id.trim().toUpperCase())}`, { cache: "no-store" }));
    if (!d.ok) {
      setOrder(null);
      return setError(d.message);
    }
    setError("");
    setOrder(d.order as StaffOrder);
  }, []);

  // Opened from the board with ?order=…: load that order once.
  useEffect(() => {
    const first = params.get("order");
    if (!first) return;
    let live = true;
    fetch(`/api/orders/${encodeURIComponent(first)}`, { cache: "no-store" })
      .then(readJson)
      .then((d) => {
        if (!live) return;
        if (d.ok) setOrder(d.order as StaffOrder);
        else setError(d.message);
      });
    return () => {
      live = false;
    };
  }, [params]);

  async function act(type: string, t: Test, reason?: string) {
    if (!order) return;
    const r = await sendEvent(newEvent(staff.staffId, { type, orderId: order.orderId, testCode: t.code, ...(reason ? { reason } : {}) }));
    setResult(r);
    await load(order.orderId);
  }

  async function releaseAll() {
    if (!order) return;
    for (const t of order.tests.filter((x) => x.stage === "authorised")) {
      await sendEvent(newEvent(staff.staffId, { type: "release", orderId: order.orderId, testCode: t.code }));
    }
    setResult({ ok: true, message: "All approved results sent." });
    await load(order.orderId);
  }

  const approved = order?.tests.filter((t) => t.stage === "authorised").length ?? 0;
  const canRelease = staff.role === "desk" || staff.role === "doctor";
  const allApproved = order ? order.tests.every((t) => stageIndex(t.stage) >= stageIndex("authorised")) : false;

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); void load(code); }} className="flex max-w-md gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Order number or scan any tube" className="flex-1 rounded-lg border-2 border-teal-600 px-3 py-2 font-mono uppercase placeholder:font-sans placeholder:normal-case" />
        <button className="rounded-lg bg-teal-700 px-4 py-2 text-white">Open</button>
      </form>
      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {result && (
        <p className={`mt-4 rounded-lg p-3 ${result.queued ? "bg-amber-100 text-amber-900" : result.ok ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900"}`}>
          {result.message}
        </p>
      )}
      {order && (
        <section className="mt-6 max-w-3xl">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-mono text-lg font-semibold">{order.orderId}</h2>
            <span className="text-sm text-slate-500">{order.phoneMasked} · report by {order.delivery.method}</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {LAB_POLICY.partialRelease
              ? "Each test can be sent as soon as it is approved; the patient sees which ones are still pending."
              : "Lab setting: the report is sent only when every test is approved."}
          </p>
          {canRelease && approved > 1 && (LAB_POLICY.partialRelease || allApproved) && (
            <button onClick={releaseAll} className="mt-3 rounded-lg bg-teal-700 px-4 py-2 text-sm text-white">Send all {approved} approved results</button>
          )}
          <ul className="mt-3 space-y-2">
            {order.tests.map((t) => <TestRow key={t.code} t={t} staff={staff} act={act} />)}
          </ul>
        </section>
      )}
    </>
  );
}

export default function ReviewPage() {
  return (
    <Shell title="Review & release" roles={["technician", "doctor", "desk", "owner"]}>
      {(staff) => (
        <Suspense fallback={<p>Loading…</p>}>
          <Review staff={staff} />
        </Suspense>
      )}
    </Shell>
  );
}
