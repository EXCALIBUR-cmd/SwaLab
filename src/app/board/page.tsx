"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Shell } from "@/components/Shell";
import { postJson } from "@/lib/client";
import { readJson } from "@/lib/http";
import { scanPointFor, STAGE_LABEL, type Actor } from "@/lib/stages";
import { formatIST, formatWindow } from "@/lib/time";
import type { Audience, CollectionOrder, DeskOrder, FullOrder, LabOrder } from "@/lib/views";

// The board shows each role only what its job needs (the server builds the shape, see
// views.ts): the desk sees operational status, collectors see tubes to collect, the lab sees lab
// detail, the owner sees both. The list is paged (oldest open orders first, so nothing old is
// pushed off), and refreshes every 10 seconds by asking only for orders changed since the last
// refresh. Those refreshes don't count as activity, so a forgotten screen still signs out.

type LabRow = (LabOrder | FullOrder) & { refusedScans?: number };
type Row = DeskOrder | CollectionOrder | LabRow;
type Summary = { delays: { section: string; until: string }[] };
type Page = { audience: Audience; serverTime: string; nextCursor: string | null; complete: boolean; orders: Row[]; lab: Summary | { down: Record<string, { until: string }>; cancelledRuns: string[] } };

const isOpen = (o: Row) => !("releasedAt" in o) || !o.releasedAt;

function hm(min: number) {
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

// ---------- desk (operational) ----------
function DeskCard({ o }: { o: DeskOrder }) {
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [note, setNote] = useState("");
  const alert = o.alerts.needsNewSample ? "Call patient: new sample needed" : o.alerts.tubeOnHold ? "On hold: the lab is checking a tube" : o.alerts.delayed ? "Running late" : "";
  return (
    <article className={`rounded-xl border p-4 ${o.alerts.needsNewSample ? "border-red-400 bg-red-50" : o.alerts.tubeOnHold ? "border-amber-400 bg-amber-50" : "bg-white"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="font-mono font-semibold">{o.orderId}</span>
          <span className="ml-3 text-sm text-slate-500">{o.phoneHint}</span>
          {alert && <span className="ml-2 rounded bg-red-100 px-1.5 text-xs text-red-800">{alert}</span>}
        </div>
        <div className="text-sm">
          {o.releasedAt ? <span className="text-emerald-700">All sent {formatIST(o.releasedAt)}</span> : <>Patient told: <strong>{o.promise ? formatWindow(o.promise) : "no time yet"}</strong></>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {o.samples.map((s) => (
          <span key={s.barcode} title={s.containerLabel} className="rounded bg-slate-100 px-2 py-0.5 font-mono">{s.barcode.split("-").pop()} · {s.status}</span>
        ))}
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {o.tests.map((t) => (
          <li key={t.code} className="flex items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-sm">
            <span>{t.name}</span>
            <span className="flex items-center gap-2 text-xs">
              {t.delayed && <span className="rounded bg-red-100 px-2 py-0.5 text-red-800">late</span>}
              <span className="rounded bg-slate-100 px-2 py-0.5">{t.status}</span>
              {!t.released && t.expectedAt && <span className="text-slate-500">{formatIST(t.expectedAt)}</span>}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-3 text-sm">
        {o.tests.some((t) => t.releasable) && <Link href={`/review?order=${o.orderId}`} className="text-teal-700 underline">Send results</Link>}
        <Link href={`/preview/${o.orderId}`} className="text-teal-700 underline">Patient view</Link>
        {!o.releasedAt && <button onClick={() => setPhoneOpen(!phoneOpen)} className="text-teal-700 underline">Correct phone</button>}
      </div>
      {note && <p className="mt-2 rounded bg-emerald-50 p-2 text-sm text-emerald-900">{note}</p>}
      {phoneOpen && <CorrectPhone orderId={o.orderId} onDone={(m) => { setNote(m); setPhoneOpen(false); }} />}
    </article>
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
      <span className="text-xs text-slate-500">Every earlier link stops working immediately.</span>
      {msg && <span className="w-full text-red-700">{msg}</span>}
    </form>
  );
}

// ---------- collector ----------
function CollectionCard({ o }: { o: CollectionOrder }) {
  return (
    <article className="rounded-xl border bg-white p-4">
      <span className="font-mono font-semibold">{o.orderId}</span>
      <ul className="mt-2 flex flex-wrap gap-2 text-sm">
        {o.samples.map((s) => (
          <li key={s.barcode} className={`rounded px-2 py-1 font-mono ${s.collected ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}>
            {s.barcode.split("-").pop()} · {s.containerLabel} · {s.collected ? "collected" : "to collect"}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-500">Ask the patient for the last 4 digits of their phone at the scan station.</p>
    </article>
  );
}

// ---------- lab (technician, doctor) and owner ----------
type AuditEvent = { seq: number; type: string; barcode?: string; testCode?: string; reason?: string; actor?: { name: string }; deviceTime?: string; serverTime: string; outcome?: { ok: boolean; message: string } };
type Chain = { ok: true; count: number } | { ok: false; count: number; brokenAt: number; problem: string } | null;
type AuditPage = { ok: boolean; message: string; events: AuditEvent[]; chain: Chain; nextCursor: string | null };

function History({ orderId }: { orderId: string }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [chain, setChain] = useState<Chain>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const fetchPage = useCallback((from: string | null) => fetch(`/api/orders/${orderId}/events?limit=100${from ? `&cursor=${from}` : ""}`, { cache: "no-store" }).then(readJson) as Promise<unknown> as Promise<AuditPage>, [orderId]);
  const apply = (d: AuditPage, append: boolean) => {
    if (!d.ok) return setError(d.message);
    setEvents((prev) => (append ? [...prev, ...d.events] : d.events));
    setChain(d.chain);
    setCursor(d.nextCursor ?? null);
    setLoaded(true);
  };
  useEffect(() => {
    let live = true;
    fetchPage(null).then((d) => live && apply(d, false));
    return () => {
      live = false;
    };
  }, [fetchPage]);
  if (error) return <p className="mt-3 text-sm text-red-700">{error}</p>;
  if (!loaded) return <p className="mt-3 text-sm text-slate-500">Loading history…</p>;
  return (
    <div className="mt-3 border-t pt-3 text-xs">
      {chain && (
        <p className={`mb-2 rounded px-2 py-1 ${chain.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-100 text-red-800"}`}>
          {chain.ok ? `Audit chain verified: ${chain.count} events, none changed, removed or reordered.` : `Audit chain BROKEN at event ${chain.brokenAt}: ${chain.problem}.`}
        </p>
      )}
      <ol className="space-y-1">
        {events.map((e) => {
          const late = e.deviceTime && Math.abs(new Date(e.serverTime).getTime() - new Date(e.deviceTime).getTime()) > 5 * 60_000;
          return (
            <li key={e.seq} className={e.outcome?.ok === false ? "text-red-700" : "text-slate-700"}>
              <span className="font-mono">#{e.seq} {formatIST(e.serverTime)}</span> · {e.actor?.name ?? "?"} · <strong>{e.type}</strong>
              {e.barcode ? ` ${e.barcode}` : ""}
              {e.testCode ? ` ${e.testCode}` : ""} — {e.outcome?.ok === false ? "refused: " : ""}
              {e.outcome?.message}
              {late && <span className="text-amber-700"> (done on device at {formatIST(e.deviceTime!)}, synced later)</span>}
            </li>
          );
        })}
      </ol>
      {cursor && <button onClick={() => fetchPage(cursor).then((d) => apply(d, true))} className="mt-2 text-teal-700 underline">Load more</button>}
    </div>
  );
}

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

function LabCard({ o, staff }: { o: LabRow; staff: Actor }) {
  const [open, setOpen] = useState<"" | "history" | "phone">("");
  const [note, setNote] = useState("");
  const full = "phoneHint" in o ? (o as FullOrder) : null;
  const criticalOpen = o.tests.some((t) => t.critical && !t.critical.calledAt);
  const needsSample = !o.releasedAt && o.tests.some((t) => t.recollect && t.stage === "registered");
  const hold = o.samples.some((s) => s.identityPending || s.status === "flagged");
  return (
    <article className={`rounded-xl border p-4 ${criticalOpen ? "border-red-600 bg-red-50 ring-2 ring-red-300" : needsSample ? "border-red-400 bg-red-50" : hold ? "border-amber-400 bg-amber-50" : "bg-white"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="font-mono font-semibold">{o.orderId}</span>
          {full && <span className="ml-3 text-sm text-slate-500">{full.phoneHint}</span>}
          {(o.refusedScans ?? 0) > 0 && <span className="ml-2 rounded bg-red-100 px-1.5 text-xs text-red-800">{o.refusedScans} refused action(s) today</span>}
          {criticalOpen && <span className="ml-2 rounded bg-red-600 px-1.5 text-xs text-white">CRITICAL: phone now</span>}
          {o.samples.some((s) => s.identityPending) && <span className="ml-2 rounded bg-red-100 px-1.5 text-xs text-red-800">ON HOLD: confirm patient identity</span>}
        </div>
        <div className="text-sm">{o.releasedAt ? <span className="text-emerald-700">All released {formatIST(o.releasedAt)}</span> : o.reportEta ? <>Report due {formatIST(o.reportEta)}</> : "Waiting on a sample or decision"}</div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {o.samples.map((s) => (
          <span key={s.barcode} title={s.flag?.reason ?? s.rejection?.reason ?? s.containerLabel} className="rounded bg-slate-100 px-2 py-0.5 font-mono">
            {s.barcode.split("-").pop()} · {s.identityPending ? "on hold" : s.status}
            {s.flag && ` (${s.flag.reason})`}
          </span>
        ))}
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {o.tests.map((t) => (
          <li key={t.code} className="flex items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-sm">
            <span>
              {t.name}
              {t.resultVersion > 1 && <span className="ml-2 text-xs text-violet-700">v{t.resultVersion}</span>}
              {t.repeat && t.stage !== "released" && <span className="ml-2 text-xs text-amber-700">repeat</span>}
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
        <Link href={`/review?order=${o.orderId}`} className="text-teal-700 underline">Review</Link>
        <button onClick={() => setOpen(open === "history" ? "" : "history")} className="text-teal-700 underline">{open === "history" ? "Hide history" : "History"}</button>
        {full && <Link href={`/preview/${o.orderId}`} className="text-teal-700 underline">Patient view</Link>}
        {full && !o.releasedAt && staff.role === "owner" && <button onClick={() => setOpen(open === "phone" ? "" : "phone")} className="text-teal-700 underline">Correct phone</button>}
      </div>
      {note && <p className="mt-2 rounded bg-emerald-50 p-2 text-sm text-emerald-900">{note}</p>}
      {open === "history" && <History orderId={o.orderId} />}
      {open === "phone" && <CorrectPhone orderId={o.orderId} onDone={(m) => { setNote(m); setOpen(""); }} />}
    </article>
  );
}

// ---------- page ----------
async function getPage(url: string, background = false) {
  const r = await fetch(url, { cache: "no-store", headers: background ? { "X-Background": "1" } : {} });
  return { status: r.status, ok: r.ok, d: (await readJson(r)) as unknown as Page & { error?: string } };
}

function Board({ staff }: { staff: Actor }) {
  const [view, setView] = useState<"open" | "recent">("open");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const since = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    const first = () =>
      getPage(`/api/orders?view=${view}&limit=50`)
        .then(({ ok, d }) => {
          if (!alive) return;
          if (!ok) return setError(d.error ?? "Could not load");
          setRows(d.orders);
          setPage(d);
          since.current = d.serverTime;
          setError("");
        })
        .catch(() => alive && setError("Could not load"));
    void first();

    // Every 10 s: only orders changed since the last refresh, merged in. Paused while hidden.
    const tick = async () => {
      if (document.visibilityState !== "visible" || !since.current) return;
      try {
        const { ok, d } = await getPage(`/api/orders?since=${encodeURIComponent(since.current)}`, true);
        if (!ok || !alive) return;
        since.current = d.serverTime;
        if (!d.complete) return void first(); // too many changes: reload the page instead
        if (!d.orders.length) return;
        setRows((prev) => {
          const map = new Map((prev ?? []).map((o) => [o.orderId, o]));
          for (const o of d.orders) {
            if ((view === "open") === isOpen(o)) map.set(o.orderId, o);
            else map.delete(o.orderId);
          }
          return [...map.values()];
        });
      } catch {
        // offline: try again next tick
      }
    };
    const id = setInterval(tick, 10_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [view]);

  async function loadMore() {
    if (!page?.nextCursor) return;
    const { ok, d } = await getPage(`/api/orders?view=${view}&limit=50&cursor=${encodeURIComponent(page.nextCursor)}`);
    if (!ok) return;
    setRows((prev) => {
      const have = new Set((prev ?? []).map((p) => p.orderId));
      return [...(prev ?? []), ...d.orders.filter((o) => !have.has(o.orderId))];
    });
    setPage((p) => (p ? { ...p, nextCursor: d.nextCursor } : d));
  }

  const q = query.trim().toUpperCase();
  const shown = (rows ?? []).filter((o) => !q || o.orderId.includes(q) || o.samples.some((s) => s.barcode.includes(q)));
  const delays = !page ? [] : "delays" in page.lab ? page.lab.delays : Object.entries(page.lab.down).map(([section, d]) => ({ section, until: d.until }));

  return (
    <>
      {delays.length > 0 && (
        <p className="mb-3 rounded-lg bg-amber-100 p-3 text-sm text-amber-900">
          {delays.map((d) => `${d.section} delayed until ${formatIST(d.until)}`).join(" · ")} · <Link href="/lab" className="underline">Lab status</Link>
        </p>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search order or tube barcode" className="w-full max-w-sm rounded-lg border bg-white px-3 py-2" />
        {staff.role !== "collector" && (
          <div className="flex gap-1 text-sm">
            {(["open", "recent"] as const).map((v) => (
              <button key={v} onClick={() => { setRows(null); setView(v); }} className={`rounded-full border px-3 py-1 ${view === v ? "bg-teal-700 text-white" : "bg-white"}`}>
                {v === "open" ? "Open orders" : "Sent in last 36 h"}
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="mb-4 text-sm text-slate-600">Refreshes every 10 seconds with only what changed.</p>
      {error && <p className="text-red-700">{error}</p>}
      {!rows && !error && <p>Loading…</p>}
      {rows?.length === 0 && <p className="text-slate-500">{staff.role === "collector" ? "No tubes waiting to be collected." : "Nothing here yet."}</p>}
      <div className="space-y-3">
        {rows && rows.length > 0 && shown.length === 0 && <p className="text-slate-500">Nothing matches “{query}”.</p>}
        {shown.map((o) =>
          page?.audience === "operational" ? (
            <DeskCard key={o.orderId} o={o as DeskOrder} />
          ) : page?.audience === "collection" ? (
            <CollectionCard key={o.orderId} o={o as CollectionOrder} />
          ) : (
            <LabCard key={o.orderId} o={o as LabRow} staff={staff} />
          )
        )}
      </div>
      {page?.nextCursor && <button onClick={loadMore} className="mt-4 rounded-lg border bg-white px-4 py-2 text-sm">Load more</button>}
    </>
  );
}

export default function BoardPage() {
  return <Shell title="Board" capability="orders:board">{(staff) => <Board staff={staff} />}</Shell>;
}
