"use client";

import { useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { formatIST } from "@/lib/time";
import { STAGE_LABEL, scanPointFor } from "@/lib/stages";
import type { StaffOrder } from "@/lib/views";
import { readJson } from "@/lib/http";

const STAGE_COLOR: Record<string, string> = {
  registered: "bg-slate-100 text-slate-700",
  collected: "bg-sky-100 text-sky-800",
  in_lab: "bg-indigo-100 text-indigo-800",
  testing: "bg-amber-100 text-amber-800",
  checking: "bg-violet-100 text-violet-800",
  done: "bg-emerald-100 text-emerald-800",
};

function hm(min: number) {
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

export default function BoardPage() {
  const [orders, setOrders] = useState<StaffOrder[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/orders", { cache: "no-store" })
        .then(readJson)
        .then((d) => alive && (d.orders ? (setOrders(d.orders as StaffOrder[]), setError("")) : setError(d.error ?? "Could not load")))
        .catch(() => alive && setError("Could not load"));
    load();
    const id = setInterval(load, 10_000); // polling is enough here; no websockets needed
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const stuck = orders?.filter((o) => !o.releasedAt && o.tests.some((t) => t.overdue > 0)).length ?? 0;
  // All tests finished but nobody has released the report yet: a delay the patient feels too.
  const isReady = (o: StaffOrder) => !o.releasedAt && o.tests.every((t) => t.stage === "done");
  const needsSample = (o: StaffOrder) => !o.releasedAt && o.tests.some((t) => t.recollect && t.stage === "registered");
  const isStuck = (o: StaffOrder) => !o.releasedAt && o.tests.some((t) => t.overdue > 0);

  // What needs a person first: call a patient, unblock a stuck sample, release a finished report.
  const priority = (o: StaffOrder) => (needsSample(o) ? 0 : isStuck(o) ? 1 : isReady(o) ? 2 : o.releasedAt ? 4 : 3);
  // A patient on the phone gives their sample ID or the last 4 digits of their number.
  const q = query.trim().toUpperCase();
  const shown = (orders ?? [])
    .filter((o) => !q || o.sampleId.includes(q) || (/^\d{4}$/.test(q) && o.phoneMasked.endsWith(q)))
    .sort((a, b) => priority(a) - priority(b) || b.createdAt.localeCompare(a.createdAt));
  const recollect = orders?.filter(needsSample).length ?? 0;
  const ready = orders?.filter(isReady).length ?? 0;

  return (
    <Shell title="Desk board">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search sample ID or last 4 phone digits"
        className="mb-3 w-full max-w-md rounded-lg border bg-white px-3 py-2"
      />
      <p className="mb-4 text-sm text-slate-600">
        Refreshes every 10 seconds.{" "}
        {ready > 0 && <strong className="text-teal-800">{ready} report(s) ready to release. </strong>}
        {recollect > 0 && <strong className="text-red-700">{recollect} patient(s) to call for a new sample. </strong>}
        {stuck > 0 && <strong className="text-red-700">{stuck} sample(s) stuck somewhere.</strong>}
      </p>
      {error && <p className="text-red-700">{error}</p>}
      {!orders && !error && <p>Loading…</p>}
      {orders?.length === 0 && <p className="text-slate-500">No samples yet. Register one first.</p>}
      <div className="space-y-3">
        {orders && orders.length > 0 && shown.length === 0 && <p className="text-slate-500">No sample matches “{query}”.</p>}
        {shown.map((o) => (
          <article
            key={o.sampleId}
            className={`rounded-xl border p-4 ${needsSample(o) ? "border-red-400 bg-red-50" : "bg-white"}`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <span className="font-mono font-semibold">{o.sampleId}</span>
                <span className="ml-3 text-sm text-slate-500">{o.phoneMasked}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                {o.releasedAt ? (
                  <span className="text-emerald-700">Released {formatIST(o.releasedAt)}</span>
                ) : isReady(o) ? (
                  <span className="whitespace-nowrap rounded-full bg-teal-700 px-3 py-1 text-white">Ready to release</span>
                ) : needsSample(o) || !o.reportEta ? (
                  <span className="whitespace-nowrap rounded-full bg-red-700 px-3 py-1 text-white">Call patient: new sample needed</span>
                ) : (
                  <span>Report by <strong>{formatIST(o.reportEta)}</strong></span>
                )}
                <a href={`/track/${o.trackingToken}`} target="_blank" className="text-teal-700 underline">patient view</a>
              </div>
            </div>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {o.tests.map((t) => (
                <li key={t.code} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                  <span>
                    {t.name}
                    {t.repeat && t.stage !== "done" && <span className="ml-2 text-xs text-amber-700">repeat</span>}
                    {t.recollect && t.stage === "registered" && <span className="ml-2 text-xs text-red-700">new sample needed</span>}
                    {t.history.some((h) => h.note === "scan missed") && (
                      <span className="ml-2 rounded bg-slate-100 px-1.5 text-xs text-slate-600">
                        missed:{" "}
                        {[...new Set(t.history.filter((h) => h.note === "scan missed").map((h) => scanPointFor(h.stage, t.section)))].join(", ")}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    {t.overdue > 0 && <span className="whitespace-nowrap rounded bg-red-100 px-2 py-0.5 text-xs text-red-800">stuck +{hm(t.overdue)}</span>}
                    <span className={`whitespace-nowrap rounded px-2 py-0.5 text-xs ${STAGE_COLOR[t.stage]}`}>{STAGE_LABEL[t.stage]}</span>
                  </span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </Shell>
  );
}
