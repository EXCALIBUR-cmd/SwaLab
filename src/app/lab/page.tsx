"use client";

import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { SECTIONS } from "@/lib/catalog";
import { postJson } from "@/lib/client";
import { readJson } from "@/lib/http";
import type { LabConditions } from "@/lib/lab";
import type { Actor } from "@/lib/stages";
import { formatIST } from "@/lib/time";

type Notice = { id: string; kind: "down" | "cancelled_run" | "closed_day"; section?: string; until?: string; runAt?: string; day?: string; reason?: string; by?: string };
type Run = { section: string; at: string; tests: string[] };
type Status = { lab: LabConditions; notices: Notice[]; runs: Run[]; lastRefresh: { status: string; at: string; result: { moved: number; checked: number } | null } | null };
type Summary = { delays: { section: string; until: string }[]; closedDays: string[] };

// People outside the lab only get the delays that affect patients (server-side, see /api/lab).
function DelaySummary({ s }: { s: Summary }) {
  return (
    <section className="max-w-3xl rounded-xl border bg-white p-4">
      <h2 className="font-semibold">Delays affecting patients</h2>
      {s.delays.length === 0 && s.closedDays.length === 0 && <p className="mt-1 text-sm text-slate-600">None right now.</p>}
      <ul className="mt-2 space-y-1 text-sm">
        {s.delays.map((d) => <li key={d.section}>{d.section} results delayed until {formatIST(d.until)}</li>)}
        {s.closedDays.map((d) => <li key={d}>Lab closed on {d}</li>)}
      </ul>
    </section>
  );
}

// One place to tell the system about lab-wide problems. Each change moves every affected
// patient's expected time once, straight away, and is kept in the history.
function LabStatus({ staff }: { staff: Actor }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const canReport = staff.role === "technician" || staff.role === "owner";
  const isOwner = staff.role === "owner";

  const [downSection, setDownSection] = useState<string>(SECTIONS[0]);
  const [downUntil, setDownUntil] = useState("");
  const [downReason, setDownReason] = useState("");
  const [run, setRun] = useState("");
  const [runReason, setRunReason] = useState("");
  const [day, setDay] = useState("");
  const [dayReason, setDayReason] = useState("");

  const load = useCallback(async () => {
    const d = await readJson(await fetch("/api/lab", { cache: "no-store" }));
    if (d.ok && d.summary) setSummary(d.summary as Summary);
    else if (d.ok) setStatus(d as unknown as Status);
    else setMsg({ ok: false, text: d.message });
  }, []);
  useEffect(() => {
    let live = true;
    fetch("/api/lab", { cache: "no-store" })
      .then(readJson)
      .then((d) => {
        if (!live) return;
        if (!d.ok) return setMsg({ ok: false, text: d.message });
        if (d.summary) setSummary(d.summary as Summary);
        else setStatus(d as unknown as Status);
      });
    return () => {
      live = false;
    };
  }, []);

  async function act(body: object) {
    const d = await postJson("/api/lab", body);
    setMsg({ ok: d.ok, text: d.message });
    if (d.ok) await load();
    return d.ok;
  }

  const box = "rounded-xl border bg-white p-4";
  const input = "rounded-lg border px-3 py-2";
  const btn = "rounded-lg bg-teal-700 px-4 py-2 text-white disabled:opacity-40";

  if (summary) return <DelaySummary s={summary} />;
  if (!status) return <p>{msg?.text ?? "Loading…"}</p>;
  const queue = SECTIONS.filter((s) => status.lab.queue[s]);

  return (
    <div className="max-w-3xl space-y-5">
      {msg && <p className={`rounded-lg p-3 ${msg.ok ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900"}`}>{msg.text}</p>}

      <section className={box}>
        <h2 className="font-semibold">Right now</h2>
        {status.notices.length === 0 && <p className="mt-1 text-sm text-slate-600">Everything is running normally.</p>}
        <ul className="mt-2 space-y-2">
          {status.notices.map((n) => (
            <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
              <span>
                {n.kind === "down" && <><strong>{n.section} analyser down</strong> until {formatIST(n.until!)}{new Date(n.until!) < new Date() && <span className="text-red-700"> (repair time has passed: update it or mark fixed)</span>}</>}
                {n.kind === "cancelled_run" && <><strong>{n.section} run cancelled</strong>: {formatIST(n.runAt!)}</>}
                {n.kind === "closed_day" && <><strong>Lab closed</strong> on {n.day}</>}
                {n.reason && ` · ${n.reason}`} <span className="text-slate-500">({n.by})</span>
              </span>
              {(n.kind !== "closed_day" ? canReport : isOwner) && (
                <button onClick={() => act({ action: "end", id: n.id })} className="rounded-lg border bg-white px-3 py-1">
                  {n.kind === "down" ? "Working again" : n.kind === "cancelled_run" ? "Run back on" : "Reopen"}
                </button>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-slate-600">
          Tubes waiting for an analyser: {queue.length ? queue.map((s) => `${s} ${status.lab.queue[s]}`).join(", ") : "none"}.
          <span className="block text-xs text-slate-500">A long queue pushes estimates back automatically (from each analyser&apos;s tubes-per-hour). Recounted in the background a few seconds after scans.</span>
          {status.lastRefresh && (
            <span className="mt-1 block text-xs text-slate-500">
              Last recalculation of patient times: {status.lastRefresh.status}
              {status.lastRefresh.result && `, ${status.lastRefresh.result.moved} of ${status.lastRefresh.result.checked} open orders changed`}
              {status.lastRefresh.at && ` (${formatIST(status.lastRefresh.at)})`}.
            </span>
          )}
        </p>
      </section>

      {canReport && (
        <section className={box}>
          <h2 className="font-semibold">Analyser down</h2>
          <p className="text-sm text-slate-600">Its tests wait until the time you give, and aren&apos;t shown as stuck. Tests already on it are assumed to run again.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <select value={downSection} onChange={(e) => setDownSection(e.target.value)} className={input}>
              {SECTIONS.map((s) => <option key={s}>{s}</option>)}
            </select>
            <label className="text-sm">
              <span className="block text-xs text-slate-500">Expected working again</span>
              <input type="datetime-local" value={downUntil} onChange={(e) => setDownUntil(e.target.value)} className={input} />
            </label>
            <input value={downReason} onChange={(e) => setDownReason(e.target.value)} placeholder="What happened" className={`${input} min-w-48 flex-1`} />
            <button
              disabled={!downUntil || !downReason.trim()}
              onClick={async () => (await act({ action: "down", section: downSection, until: new Date(downUntil).toISOString(), reason: downReason })) && setDownReason("")}
              className={btn}
            >
              Report down
            </button>
          </div>
        </section>
      )}

      {canReport && (
        <section className={box}>
          <h2 className="font-semibold">Cancel a batch run</h2>
          <p className="text-sm text-slate-600">Tests waiting for it move to the next run.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <select value={run} onChange={(e) => setRun(e.target.value)} className={input}>
              <option value="">Pick a run…</option>
              {status.runs.map((r) => (
                <option key={`${r.section}@${r.at}`} value={`${r.section}@${r.at}`} disabled={status.lab.cancelledRuns.includes(`${r.section}@${r.at}`)}>
                  {r.section} · {formatIST(r.at)} ({r.tests.join(", ")})
                </option>
              ))}
            </select>
            <input value={runReason} onChange={(e) => setRunReason(e.target.value)} placeholder="Why (e.g. reagent not delivered)" className={`${input} min-w-48 flex-1`} />
            <button
              disabled={!run || !runReason.trim()}
              onClick={async () => {
                const [section, runAt] = run.split("@");
                if (await act({ action: "cancel_run", section, runAt, reason: runReason })) {
                  setRun("");
                  setRunReason("");
                }
              }}
              className={btn}
            >
              Cancel run
            </button>
          </div>
        </section>
      )}

      {isOwner && (
        <section className={box}>
          <h2 className="font-semibold">Close the lab for a day</h2>
          <p className="text-sm text-slate-600">For festivals and holidays. No checking, approval or sending is planned that day.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={input} />
            <input value={dayReason} onChange={(e) => setDayReason(e.target.value)} placeholder="Reason (e.g. Diwali)" className={`${input} min-w-48 flex-1`} />
            <button disabled={!day || !dayReason.trim()} onClick={async () => (await act({ action: "close_day", day, reason: dayReason })) && setDayReason("")} className={btn}>
              Close that day
            </button>
          </div>
        </section>
      )}

      <p className="text-xs text-slate-500">
        Doctor approvals are planned only in the pathologist&apos;s hours (mocked: 9 AM–7 PM, Sunday 9 AM–12 PM). Staff hours: 7 AM–9 PM, Sunday 7 AM–1 PM.
      </p>
    </div>
  );
}

export default function LabPage() {
  return <Shell title="Lab status">{(staff) => <LabStatus staff={staff} />}</Shell>;
}
