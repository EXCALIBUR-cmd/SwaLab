"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Shell } from "@/components/Shell";
import { LAB_POLICY } from "@/lib/catalog";
import { newEvent, postJson } from "@/lib/client";
import { readJson } from "@/lib/http";
import { STAGE_LABEL, stageIndex, type Actor } from "@/lib/stages";
import { formatIST } from "@/lib/time";
import type { DeskOrder, FullOrder, LabOrder } from "@/lib/views";

type Test = LabOrder["tests"][number];
type AnyOrder = LabOrder | FullOrder | DeskOrder;
type Sendable = { code: string; resultVersion: number };
const isDesk = (o: AnyOrder): o is DeskOrder => "alerts" in o;
type Reply = { ok: boolean; message: string };
type Mode = "" | "repeat" | "send_back" | "amend" | "critical" | "critical_called";
const PIN_ACTIONS = new Set(["authorise", "release", "amend"]);
const criticalOpen = (t: Test) => !!t.critical && !t.critical.calledAt;

// One screen for the sign-offs after a result comes out:
//   technician verifies (or repeats)  ->  doctor authorises (or sends back)  ->  desk/doctor sends it.
// Each sign-off is tied to the result version it saw; correcting a result makes a new version and
// all sign-offs must be done again. Approving, sending and correcting need the person's PIN again.
// Sign-offs need a live connection: they are never saved offline (that would mean storing a PIN).
// Buttons only appear for your role, and the server checks everything again.
function TestRow({ t, staff, pin, act }: { t: Test; staff: Actor; pin: string; act: (type: string, t: Test, reason?: string) => Promise<boolean> }) {
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<Mode>("");
  const r = staff.role;
  const lab = r === "technician" || r === "doctor";
  const hasResult = stageIndex(t.stage) >= stageIndex("verified"); // a checked result exists
  const resultOut = t.resultVersion > 0 && stageIndex(t.stage) >= stageIndex("result_ready");
  const noPin = !pin;

  const btn = "rounded-lg px-3 py-1.5 text-sm text-white disabled:opacity-40";
  const needsReason = mode === "amend" || mode === "critical" || mode === "critical_called";
  async function confirm() {
    if (!mode) return;
    if (await act(mode, t, reason.trim() || undefined)) {
      setMode("");
      setReason("");
    }
  }

  const placeholder: Record<Exclude<Mode, "">, string> = {
    repeat: "Reason (optional)",
    send_back: "What should be re-checked? (optional)",
    amend: "Why is the result being corrected? (required)",
    critical: "Which value is critical? e.g. potassium 7.1 (required)",
    critical_called: "Who was told? e.g. Dr. Mehta, referring doctor; read back (required)",
  };
  const confirmLabel: Record<Exclude<Mode, "">, string> = {
    repeat: "Confirm repeat",
    send_back: "Confirm send back",
    amend: "Save correction",
    critical: "Mark critical",
    critical_called: "Log the call",
  };

  return (
    <li className={`rounded-lg border p-3 ${criticalOpen(t) ? "border-red-500 bg-red-50" : "bg-white"}`}>
      {t.critical && (
        <p className={`mb-2 rounded px-2 py-1 text-sm ${t.critical.calledAt ? "bg-slate-100 text-slate-700" : "bg-red-600 font-medium text-white"}`}>
          CRITICAL: {t.critical.reason}.{" "}
          {t.critical.calledAt
            ? `Phoned to ${t.critical.calledWho} by ${t.critical.calledBy}, ${formatIST(t.critical.calledAt)}.`
            : `Not phoned yet (marked ${formatIST(t.critical.at)} by ${t.critical.by}). It can't be sent until the call is logged.`}
        </p>
      )}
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
              <button disabled={noPin} title={noPin ? "Enter your PIN above" : ""} onClick={() => act("authorise", t)} className={`${btn} bg-emerald-700`}>Approve (authorise)</button>
              <button onClick={() => setMode("send_back")} className={`${btn} bg-amber-500`}>Send back for re-check</button>
            </>
          )}
          {t.stage === "authorised" && (r === "desk" || r === "doctor") && (
            <button disabled={noPin || criticalOpen(t)} title={criticalOpen(t) ? "Log the call first" : noPin ? "Enter your PIN above" : ""} onClick={() => act("release", t)} className={`${btn} bg-teal-700`}>
              Send to patient
            </button>
          )}
          {criticalOpen(t) && (lab || r === "desk") && (
            <button onClick={() => setMode("critical_called")} className={`${btn} bg-red-600`}>Log the call</button>
          )}
          {resultOut && lab && !(t.critical && t.critical.version === t.resultVersion) && (
            <button onClick={() => setMode("critical")} className="rounded-lg border border-red-400 px-3 py-1.5 text-sm text-red-700">Critical result</button>
          )}
          {hasResult && lab && (
            <button onClick={() => setMode("amend")} className="rounded-lg border px-3 py-1.5 text-sm">Correct result</button>
          )}
        </div>
      </div>
      {mode && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder[mode]} className="min-w-60 flex-1 rounded-lg border px-3 py-1.5 text-sm" />
          <button disabled={(needsReason && !reason.trim()) || (mode === "amend" && noPin)} onClick={confirm} className={`${btn} ${mode.startsWith("critical") ? "bg-red-600" : "bg-slate-800"}`}>
            {confirmLabel[mode]}
          </button>
          <button onClick={() => setMode("")} className="text-sm underline">Cancel</button>
          {mode === "amend" && (
            <p className="w-full text-xs text-slate-500">
              Needs your PIN. Creates result v{t.resultVersion + 1}. Verification and approval must be done again
              {t.releasedVersion != null ? "; the patient is told a corrected report is coming." : "."}
            </p>
          )}
          {mode === "critical" && (
            <p className="w-full text-xs text-slate-500">The report can&apos;t be sent until someone logs that the referring doctor or the patient was phoned. The patient page never shows this.</p>
          )}
        </div>
      )}
    </li>
  );
}

function Review({ staff }: { staff: Actor }) {
  const params = useSearchParams();
  const [code, setCode] = useState(params.get("order") ?? "");
  const [order, setOrder] = useState<AnyOrder | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Reply | null>(null);
  const [pin, setPin] = useState("");
  const signsOff = staff.role === "doctor" || staff.role === "desk" || staff.role === "technician";

  const load = useCallback(async (id: string) => {
    if (!id.trim()) return;
    const d = await readJson(await fetch(`/api/orders/${encodeURIComponent(id.trim().toUpperCase())}`, { cache: "no-store" }));
    if (!d.ok) {
      setOrder(null);
      return setError(d.message);
    }
    setError("");
    setOrder(d.order as AnyOrder);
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
        if (d.ok) setOrder(d.order as AnyOrder);
        else setError(d.message);
      });
    return () => {
      live = false;
    };
  }, [params]);

  async function send(type: string, t: Sendable, reason?: string): Promise<Reply> {
    // Every decision says which result version was on screen, so it can't land on a newer one.
    const ev = newEvent(staff.staffId, { type, orderId: order!.orderId, testCode: t.code, basedOnVersion: t.resultVersion, ...(reason ? { reason } : {}) });
    const d = await postJson("/api/events", PIN_ACTIONS.has(type) ? { ...ev, pin } : ev);
    return { ok: d.ok, message: d.message };
  }

  async function act(type: string, t: Sendable, reason?: string) {
    if (!order) return false;
    const r = await send(type, t, reason);
    setResult(r);
    if (PIN_ACTIONS.has(type)) setPin(""); // typed again for each sign-off
    await load(order.orderId);
    return r.ok;
  }

  async function releaseAll() {
    if (!order) return;
    const ready: Sendable[] = isDesk(order) ? order.tests.filter((x) => x.releasable) : order.tests.filter((x) => x.stage === "authorised" && !criticalOpen(x));
    const replies: Reply[] = [];
    for (const t of ready) replies.push(await send("release", t));
    setPin("");
    const failed = replies.filter((x) => !x.ok);
    setResult(failed.length ? failed[0] : { ok: true, message: `${ready.length} approved results sent.` });
    await load(order.orderId);
  }

  const sendable = !order ? 0 : isDesk(order) ? order.tests.filter((t) => t.releasable).length : order.tests.filter((t) => t.stage === "authorised" && !criticalOpen(t)).length;
  const canRelease = staff.role === "desk" || staff.role === "doctor";
  const allApproved = !order ? false : isDesk(order) ? order.tests.every((t) => t.releasable || t.released) : order.tests.every((t) => stageIndex(t.stage) >= stageIndex("authorised"));
  // Unphoned critical results first, then the rest in order.
  const tests = order && !isDesk(order) ? [...order.tests].sort((a, b) => Number(criticalOpen(b)) - Number(criticalOpen(a))) : [];

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); void load(code); }} className="flex max-w-md gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Order number or scan any tube" className="flex-1 rounded-lg border-2 border-teal-600 px-3 py-2 font-mono uppercase placeholder:font-sans placeholder:normal-case" />
        <button className="rounded-lg bg-teal-700 px-4 py-2 text-white">Open</button>
      </form>
      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {result && <p className={`mt-4 rounded-lg p-3 ${result.ok ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900"}`}>{result.message}</p>}
      {order && (
        <section className="mt-6 max-w-3xl">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-mono text-lg font-semibold">{order.orderId}</h2>
            {"delivery" in order && <span className="text-sm text-slate-500">{order.phoneHint} · report by {order.delivery.method}</span>}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {LAB_POLICY.partialRelease
              ? "Each test can be sent as soon as it is approved; the patient sees which ones are still pending."
              : "Lab setting: the report is sent only when every test is approved."}
          </p>
          {signsOff && (
            <label className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-100 p-3 text-sm">
              <span className="font-medium">Your PIN</span>
              <input
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                className="w-28 rounded-lg border bg-white px-3 py-1.5"
              />
              <span className="text-xs text-slate-600">Needed to approve, send or correct a result. Cleared after each one.</span>
            </label>
          )}
          {canRelease && sendable > 1 && (LAB_POLICY.partialRelease || allApproved) && (
            <button disabled={!pin} onClick={releaseAll} className="mt-3 rounded-lg bg-teal-700 px-4 py-2 text-sm text-white disabled:opacity-40">
              Send all {sendable} approved results
            </button>
          )}
          <ul className="mt-3 space-y-2">
            {isDesk(order)
              ? order.tests.map((t) => (
                  <li key={t.code} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-3">
                    <span>
                      <span className="font-medium">{t.name}</span> <span className="text-xs text-slate-500">· {t.status}</span>
                    </span>
                    {t.releasable && (
                      <button disabled={!pin} title={!pin ? "Enter your PIN above" : ""} onClick={() => act("release", t)} className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm text-white disabled:opacity-40">
                        Send to patient
                      </button>
                    )}
                  </li>
                ))
              : tests.map((t) => <TestRow key={t.code} t={t} staff={staff} pin={pin} act={act} />)}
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
