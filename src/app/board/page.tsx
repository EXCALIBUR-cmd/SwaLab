"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { formatIST, formatWindow } from "@/lib/time";
import { STAGE_LABEL, scanPointFor, type Actor } from "@/lib/stages";
import type { StaffOrder } from "@/lib/views";
import type { LabConditions } from "@/lib/lab";
import { readJson } from "@/lib/http";
import { postJson } from "@/lib/client";

type BoardOrder = StaffOrder & { refusedScans: number };

const STAGE_COLOR: Record<string, string> = {
  registered: "bg-slate-100 text-slate-700",
  collected: "bg-sky-100 text-sky-800",
  in_lab: "bg-indigo-100 text-indigo-800",
  testing: "bg-amber-100 text-amber-800",
  result_ready: "bg-violet-100 text-violet-800",
  verified: "bg-fuchsia-100 text-fuchsia-800",
  authorised: "bg-teal-100 text-teal-800",
  released: "bg-emerald-100 text-emerald-800",
};
const TUBE_COLOR: Record<string, string> = {
  registered: "bg-slate-100 text-slate-700",
  collected: "bg-sky-100 text-sky-800",
  received: "bg-indigo-100 text-indigo-800",
  flagged: "bg-amber-200 text-amber-900",
  rejected: "bg-red-100 text-red-800 line-through",
};

const TUBE_STATUS: Record<string, string> = {
  registered: "not collected yet",
  collected: "collected",
  received: "at the lab",
  flagged: "flagged",
  rejected: "rejected",
};

function hm(min: number) {
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

// What needs a person, most urgent first.
const needsSample = (o: StaffOrder) => !o.releasedAt && o.tests.some((t) => t.recollect && t.stage === "registered");
const flagged = (o: StaffOrder) => o.samples.some((s) => s.status === "flagged");
const isStuck = (o: StaffOrder) => !o.releasedAt && o.tests.some((t) => t.overdue > 0);
const toAuthorise = (o: StaffOrder) => o.tests.some((t) => t.stage === "verified");
const toRelease = (o: StaffOrder) => o.tests.some((t) => t.stage === "authorised");
// The tube reached the lab without a collection scan: held until someone confirms whose it is.
const identityUnchecked = (o: StaffOrder) => o.samples.some((s) => s.identityPending);
// A dangerously abnormal result nobody has phoned through yet: the most urgent thing on the board.
const criticalUncalled = (o: StaffOrder) => o.tests.some((t) => t.critical && !t.critical.calledAt);
const priority = (o: StaffOrder) =>
  criticalUncalled(o) ? -1 : needsSample(o) ? 0 : identityUnchecked(o) || flagged(o) ? 1 : isStuck(o) ? 2 : toRelease(o) ? 3 : toAuthorise(o) ? 4 : o.releasedAt ? 6 : 5;

type AuditEvent = { type: string; barcode?: string; testCode?: string; reason?: string; actor?: { name: string }; deviceTime?: string; serverTime: string; outcome?: { ok: boolean; message: string } };

function History({ orderId }: { orderId: string }) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch(`/api/orders/${orderId}/events`, { cache: "no-store" })
      .then(readJson)
      .then((d) => (d.ok ? setEvents(d.events as AuditEvent[]) : setError(d.message)))
      .catch(() => setError("Could not load history."));
  }, [orderId]);
  if (error) return <p className="mt-3 text-sm text-red-700">{error}</p>;
  if (!events) return <p className="mt-3 text-sm text-slate-500">Loading history…</p>;
  return (
    <ol className="mt-3 space-y-1 border-t pt-3 text-xs">
      {events.map((e, i) => {
        const late = e.deviceTime && Math.abs(new Date(e.serverTime).getTime() - new Date(e.deviceTime).getTime()) > 5 * 60_000;
        return (
          <li key={i} className={e.outcome?.ok === false ? "text-red-700" : "text-slate-700"}>
            <span className="font-mono">{formatIST(e.serverTime)}</span> · {e.actor?.name ?? "?"} · <strong>{e.type}</strong>
            {e.barcode ? ` ${e.barcode}` : ""}
            {e.testCode ? ` ${e.testCode}` : ""} — {e.outcome?.ok === false ? "refused: " : ""}
            {e.outcome?.message}
            {late && <span className="text-amber-700"> (done on device at {formatIST(e.deviceTime!)}, synced later)</span>}
          </li>
        );
      })}
    </ol>
  );
}

function CorrectPhone({ orderId, onDone }: { orderId: string; onDone: (msg: string) => void }) {
  const [phone, setPhone] = useState("");
  const [msg, setMsg] = useState("");
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const d = await postJson(`/api/orders/${orderId}/phone`, { phone, reason: "wrong number at registration" });
    if (!d.ok) return setMsg(d.message);
    onDone(d.message);
  }
  return (
    <form onSubmit={save} className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3 text-sm">
      <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="numeric" placeholder="Correct 10-digit number" className="rounded-lg border px-3 py-1.5" />
      <button className="rounded-lg bg-teal-700 px-3 py-1.5 text-white">Save and send new link</button>
      <span className="text-xs text-slate-500">The old tracking link stops working immediately.</span>
      {msg && <span className="w-full text-red-700">{msg}</span>}
    </form>
  );
}

function OrderCard({ o, staff }: { o: BoardOrder; staff: Actor }) {
  const [open, setOpen] = useState<"" | "history" | "phone">("");
  const [note, setNote] = useState("");
  const canPhone = staff.role === "desk" || staff.role === "owner";
  return (
    <article className={`rounded-xl border p-4 ${criticalUncalled(o) ? "border-red-600 bg-red-50 ring-2 ring-red-300" : needsSample(o) ? "border-red-400 bg-red-50" : flagged(o) ? "border-amber-400 bg-amber-50" : "bg-white"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="font-mono font-semibold">{o.orderId}</span>
          <span className="ml-3 text-sm text-slate-500">{o.phoneMasked}</span>
          {o.refusedScans > 0 && <span className="ml-2 rounded bg-red-100 px-1.5 text-xs text-red-800">{o.refusedScans} refused action(s) today</span>}
          {identityUnchecked(o) && (
            <span className="ml-2 rounded bg-red-100 px-1.5 text-xs text-red-800">ON HOLD: confirm patient identity (scan at Collection with their last 4 digits)</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {o.releasedAt ? (
            <span className="text-emerald-700">All released {formatIST(o.releasedAt)}</span>
          ) : needsSample(o) ? (
            <span className="whitespace-nowrap rounded-full bg-red-700 px-3 py-1 text-white">Call patient: new sample needed</span>
          ) : flagged(o) ? (
            <span className="whitespace-nowrap rounded-full bg-amber-600 px-3 py-1 text-white">Tube flagged: lab to decide</span>
          ) : (
            <span>
              Patient told: <strong>{o.promise ? formatWindow(o.promise) : "-"}</strong>
              {o.reportEta && o.promise && new Date(o.reportEta) > new Date(o.promise.to) && <span className="ml-1 text-red-700">(now later: {formatIST(o.reportEta)})</span>}
            </span>
          )}
          <a href={`/track/${o.trackingToken}`} target="_blank" className="text-teal-700 underline">patient view</a>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {o.samples.map((s) => (
          <span key={s.barcode} title={s.containerLabel} className={`rounded px-2 py-0.5 font-mono ${TUBE_COLOR[s.status]}`}>
            {s.barcode.split("-").pop()} · {s.identityPending ? "at the lab, on hold" : TUBE_STATUS[s.status]}
            {s.flag && ` (${s.flag.reason})`}
            {s.rejection && ` (${s.rejection.reason})`}
          </span>
        ))}
      </div>

      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {o.tests.map((t) => (
          <li key={t.code} className="flex items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-sm">
            <span>
              {t.name}
              {t.resultVersion > 1 && <span className="ml-2 text-xs text-violet-700">v{t.resultVersion}</span>}
              {t.critical && (
                <span className={`ml-2 rounded px-1.5 text-xs ${t.critical.calledAt ? "bg-slate-100 text-slate-700" : "bg-red-600 text-white"}`}>
                  {t.critical.calledAt ? "critical: phoned" : "CRITICAL: phone now"}
                </span>
              )}
              {t.repeat && t.stage !== "released" && <span className="ml-2 text-xs text-amber-700">repeat</span>}
              {t.recollect && t.stage === "registered" && <span className="ml-2 text-xs text-red-700">new sample needed</span>}
              {t.history.some((h) => h.note === "scan missed") && (
                <span className="ml-2 rounded bg-slate-100 px-1.5 text-xs text-slate-600">
                  missed: {[...new Set(t.history.filter((h) => h.note === "scan missed").map((h) => scanPointFor(h.stage, t.section)))].join(", ")}
                </span>
              )}
            </span>
            <span className="flex items-center gap-2">
              {t.machineDown && <span className="whitespace-nowrap rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">analyser down</span>}
              {t.overdue > 0 && <span className="whitespace-nowrap rounded bg-red-100 px-2 py-0.5 text-xs text-red-800">stuck +{hm(t.overdue)}</span>}
              <span className={`whitespace-nowrap rounded px-2 py-0.5 text-xs ${STAGE_COLOR[t.stage]}`}>{STAGE_LABEL[t.stage]}</span>
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex flex-wrap gap-3 text-sm">
        {(criticalUncalled(o) || toAuthorise(o) || toRelease(o) || o.tests.some((t) => t.stage === "result_ready")) && (
          <Link href={`/review?order=${o.orderId}`} className="text-teal-700 underline">Review &amp; release</Link>
        )}
        {staff.role !== "collector" && (
          <button onClick={() => setOpen(open === "history" ? "" : "history")} className="text-teal-700 underline">{open === "history" ? "Hide history" : "History"}</button>
        )}
        {canPhone && !o.releasedAt && (
          <button onClick={() => setOpen(open === "phone" ? "" : "phone")} className="text-teal-700 underline">Correct phone</button>
        )}
      </div>
      {note && <p className="mt-2 rounded bg-emerald-50 p-2 text-sm text-emerald-900">{note}</p>}
      {open === "history" && <History orderId={o.orderId} />}
      {open === "phone" && <CorrectPhone orderId={o.orderId} onDone={(m) => { setNote(m); setOpen(""); }} />}
    </article>
  );
}

function Board({ staff }: { staff: Actor }) {
  const [orders, setOrders] = useState<BoardOrder[] | null>(null);
  const [lab, setLab] = useState<LabConditions | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/orders", { cache: "no-store" })
        .then(readJson)
        .then((d) => {
          if (!alive) return;
          if (!d.orders) return setError(d.error || "Could not load");
          setOrders(d.orders as BoardOrder[]);
          setLab((d.lab as LabConditions) ?? null);
          setError("");
        })
        .catch(() => alive && setError("Could not load"));
    load();
    const id = setInterval(load, 10_000); // polling is enough here; no websockets needed
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  // A patient on the phone gives their order number, a tube barcode or the last 4 digits of their number.
  const q = query.trim().toUpperCase();
  const shown = (orders ?? [])
    .filter((o) => !q || o.orderId.includes(q) || o.samples.some((s) => s.barcode.includes(q)) || (/^\d{4}$/.test(q) && o.phoneMasked.endsWith(q)))
    .sort((a, b) => priority(a) - priority(b) || b.createdAt.localeCompare(a.createdAt));
  const count = (f: (o: StaffOrder) => boolean) => orders?.filter((o) => !o.releasedAt && f(o)).length ?? 0;

  return (
    <>
      {lab && (Object.keys(lab.down).length > 0 || lab.cancelledRuns.length > 0) && (
        <p className="mb-3 rounded-lg bg-amber-100 p-3 text-sm text-amber-900">
          {Object.entries(lab.down).map(([s, d]) => `${s} analyser down until ${formatIST(d!.until)}`).join(" · ")}
          {Object.keys(lab.down).length > 0 && lab.cancelledRuns.length > 0 && " · "}
          {lab.cancelledRuns.length > 0 && `${lab.cancelledRuns.length} batch run(s) cancelled`}
          {" · "}
          <Link href="/lab" className="underline">Lab status</Link>
        </p>
      )}
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search order, tube barcode or last 4 phone digits" className="mb-3 w-full max-w-md rounded-lg border bg-white px-3 py-2" />
      <p className="mb-4 flex flex-wrap gap-x-3 text-sm text-slate-600">
        <span>Refreshes every 10 seconds.</span>
        {count(criticalUncalled) > 0 && <strong className="rounded bg-red-600 px-2 text-white">{count(criticalUncalled)} CRITICAL result(s) to phone through</strong>}
        {count(needsSample) > 0 && <strong className="text-red-700">{count(needsSample)} patient(s) to call for a new sample</strong>}
        {count(flagged) > 0 && <strong className="text-amber-700">{count(flagged)} flagged tube(s) to decide</strong>}
        {count(identityUnchecked) > 0 && <strong className="text-red-700">{count(identityUnchecked)} tube(s) on hold: identity not confirmed</strong>}
        {count(isStuck) > 0 && <strong className="text-red-700">{count(isStuck)} order(s) stuck somewhere</strong>}
        {count(toAuthorise) > 0 && <strong className="text-fuchsia-800">{count(toAuthorise)} waiting for doctor approval</strong>}
        {count(toRelease) > 0 && <strong className="text-teal-800">{count(toRelease)} with results ready to send</strong>}
      </p>
      {error && <p className="text-red-700">{error}</p>}
      {!orders && !error && <p>Loading…</p>}
      {orders?.length === 0 && <p className="text-slate-500">No orders yet. Register one first.</p>}
      <div className="space-y-3">
        {orders && orders.length > 0 && shown.length === 0 && <p className="text-slate-500">Nothing matches “{query}”.</p>}
        {shown.map((o) => <OrderCard key={o.orderId} o={o} staff={staff} />)}
      </div>
    </>
  );
}

export default function BoardPage() {
  return <Shell title="Desk board">{(staff) => <Board staff={staff} />}</Shell>;
}
