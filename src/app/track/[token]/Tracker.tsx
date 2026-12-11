"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { STAGES, STAGE_LABEL, stageIndex } from "@/lib/stages";
import { formatIST } from "@/lib/time";
import type { PatientOrder } from "@/lib/views";
import { readJson } from "@/lib/http";

// Patient page: progress only. No results, no names, contact details masked.
export function Tracker() {
  const { token } = useParams<{ token: string }>();
  const [order, setOrder] = useState<PatientOrder | null>(null);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState<Date | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(`/api/track/${token}`, { cache: "no-store" })
        .then(async (r) => ({ ok: r.ok, data: await readJson(r) }))
        .then(({ ok, data }) => {
          if (!alive) return;
          if (ok) {
            setOrder(data.order as PatientOrder);
            setUpdated(new Date());
            setError("");
          } else setError(data.error);
        })
        .catch(() => alive && setError("No connection. We'll keep trying."));
    load();
    const id = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [token]);

  if (error && !order) return <main className="mx-auto max-w-md p-6 text-center text-slate-700">{error}</main>;
  if (!order) return <main className="mx-auto max-w-md p-6 text-center text-slate-500">Loading…</main>;

  const total = order.tests.length;
  const released = !!order.releasedAt;

  return (
    <main className="mx-auto max-w-md px-4 py-6">
      <p className="text-sm font-semibold text-teal-700">SwaLab · Report tracking</p>
      <h1 className="mt-1 font-mono text-lg">{order.sampleId}</h1>

      <section className={`mt-4 rounded-2xl p-5 ${released ? "bg-emerald-600 text-white" : "bg-white shadow-sm"}`}>
        {released ? (
          <>
            <p className="text-sm opacity-90">Your report is ready</p>
            <p className="mt-1 text-lg font-semibold">
              {order.delivery.method === "whatsapp" && `Sent on WhatsApp to ${order.delivery.contactMasked}`}
              {order.delivery.method === "sms" && `Download link sent by SMS to ${order.delivery.contactMasked}`}
              {order.delivery.method === "email" && `Sent to ${order.delivery.contactMasked}`}
              {order.delivery.method === "collect" && "Collect it at the lab counter (8 AM to 8 PM) with your sample ID"}
            </p>
          </>
        ) : !order.reportEta ? (
          <>
            <p className="text-sm text-slate-500">We need a fresh sample</p>
            <p className="mt-1 text-lg font-semibold">The lab will contact you to collect it again. We&apos;ll show a new time once it&apos;s taken.</p>
          </>
        ) : (
          <>
            <p className="text-sm text-slate-500">Full report expected by</p>
            <p className="mt-1 text-2xl font-semibold">{formatIST(order.reportEta)}</p>
            <p className="mt-2 text-sm text-slate-600">
              {order.doneCount} of {total} test{total > 1 ? "s" : ""} complete
            </p>
            <div className="mt-2 h-2 rounded-full bg-slate-100">
              <div className="h-2 rounded-full bg-teal-600" style={{ width: `${(order.doneCount / total) * 100}%` }} />
            </div>
          </>
        )}
      </section>

      <ul className="mt-5 space-y-4">
        {order.tests.map((t) => {
          const at = stageIndex(t.stage);
          return (
            <li key={t.name} className="rounded-2xl bg-white p-4 shadow-sm">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-semibold">{t.name}</h2>
                {t.stage !== "done" && t.eta && <span className="text-xs text-slate-500">by {formatIST(t.eta)}</span>}
              </div>
              <p className={`mt-1 text-sm ${t.repeat && t.stage !== "done" ? "text-amber-700" : "text-slate-600"}`}>{t.message}</p>
              <ol className="mt-3 flex gap-1">
                {STAGES.map((s, i) => (
                  <li key={s} className="flex-1" title={STAGE_LABEL[s]}>
                    <div className={`h-1.5 rounded-full ${i <= at ? "bg-teal-600" : "bg-slate-200"}`} />
                  </li>
                ))}
              </ol>
              <p className="mt-1 text-xs text-slate-500">{STAGE_LABEL[t.stage]}</p>
            </li>
          );
        })}
      </ul>

      <p className="mt-6 text-center text-xs text-slate-400">
        Updates on its own every few seconds{updated ? ` · last checked ${updated.toLocaleTimeString("en-IN")}` : ""}
        {error ? ` · ${error}` : ""}
      </p>
      <p className="mt-2 text-center text-xs text-slate-400">This page shows progress only, never your results.</p>
    </main>
  );
}
