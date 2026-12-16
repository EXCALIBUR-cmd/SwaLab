"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { formatStepTime, formatWindow } from "@/lib/time";
import type { PatientOrder } from "@/lib/views";
import { readJson } from "@/lib/http";

const POLL_MS = 30_000;

// Patient page: progress only. No results, no names, no contact details.
// Polling is light: every 30 seconds, only while the page is visible, and with an ETag so an
// unchanged order costs an empty "304 Not Modified" reply. `source` lets staff preview the same
// page for an order without the patient's secret link.
export function Tracker({ source }: { source?: string } = {}) {
  const { token } = useParams<{ token?: string }>();
  const url = source ?? `/api/track/${token}`;
  const [order, setOrder] = useState<PatientOrder | null>(null);
  const [error, setError] = useState("");
  const [gone, setGone] = useState(false);
  const [updated, setUpdated] = useState<Date | null>(null);

  useEffect(() => {
    let alive = true;
    let etag = "";
    let id: ReturnType<typeof setInterval> | undefined;
    const load = () =>
      fetch(url, { cache: "no-store", headers: etag ? { "If-None-Match": etag } : {} })
        .then(async (r) => {
          if (r.status === 304) return { ok: true, unchanged: true, data: null };
          etag = r.headers.get("etag") ?? "";
          return { ok: r.ok, unchanged: false, data: await readJson(r) };
        })
        .then(({ ok, unchanged, data }) => {
          if (!alive) return;
          if (unchanged) {
            setUpdated(new Date());
            return;
          }
          if (!data) return;
          if (ok) {
            setOrder(data.order as PatientOrder);
            setUpdated(new Date());
            setError("");
          } else {
            setError(data.error);
            if (data.gone) {
              setGone(true); // revoked or expired: stop polling and hide old details
              setOrder(null);
              if (id) clearInterval(id);
            }
          }
        })
        .catch(() => alive && setError("No connection. We'll keep trying."));
    const start = () => {
      if (id) return;
      void load();
      id = setInterval(load, POLL_MS);
    };
    const stop = () => {
      if (id) clearInterval(id);
      id = undefined;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());
    document.addEventListener("visibilitychange", onVisibility);
    start();
    return () => {
      alive = false;
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [url]);

  if (gone || (error && !order)) return <main className="mx-auto max-w-md p-6 text-center text-slate-700">{error}</main>;
  if (!order) return <main className="mx-auto max-w-md p-6 text-center text-slate-500">Loading…</main>;

  const total = order.tests.length;
  const released = !!order.releasedAt;
  const waitingSample = order.tests.some((t) => t.recollect);

  return (
    <main className="mx-auto max-w-md px-4 py-6">
      <p className="text-sm font-semibold text-teal-700">SwaLab · Report tracking</p>
      <h1 className="mt-1 font-mono text-lg">{order.orderId}</h1>

      <section className={`mt-4 rounded-2xl p-5 ${released ? "bg-emerald-600 text-white" : "bg-white shadow-sm"}`}>
        {released ? (
          <>
            <p className="text-sm opacity-90">Your report is ready</p>
            <p className="mt-1 text-lg font-semibold">
              {order.delivery.method === "whatsapp" && "Sent on WhatsApp to your registered number"}
              {order.delivery.method === "sms" && "Download link sent by SMS to your registered number"}
              {order.delivery.method === "email" && "Sent to your registered email"}
              {order.delivery.method === "collect" && "Collect it at the lab counter (7 AM to 9 PM) with your order number"}
            </p>
          </>
        ) : !order.window ? (
          <>
            <p className="text-sm text-slate-500">{waitingSample ? "We need a fresh sample" : "Your sample is being checked"}</p>
            <p className="mt-1 text-lg font-semibold">
              {waitingSample
                ? "The lab will contact you to collect it again. We'll show a new time once it's taken."
                : "The lab is making a quick check on your sample before testing. We'll show a time again as soon as that's done."}
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-slate-500">Full report expected</p>
            <p className="mt-1 text-2xl font-semibold">{formatWindow(order.window)}</p>
            {order.window.changes > 0 && <p className="mt-1 text-xs text-amber-700">Updated: this is later than we first said. Sorry for the wait.</p>}
            <p className="mt-2 text-sm text-slate-600">
              {order.releasedCount} of {total} result{total > 1 ? "s" : ""} sent to you
            </p>
            <div className="mt-2 h-2 rounded-full bg-slate-100">
              <div className="h-2 rounded-full bg-teal-600" style={{ width: `${(order.releasedCount / total) * 100}%` }} />
            </div>
          </>
        )}
      </section>

      <ul className="mt-5 space-y-4">
        {order.tests.map((t) => (
          <li key={t.name} className="rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-semibold">{t.name}</h2>
              {t.released ? (
                <span className="text-xs font-medium text-emerald-700">Sent to you</span>
              ) : (
                <span className="text-xs text-slate-500">In progress</span>
              )}
            </div>
            <p className={`mt-1 text-sm ${t.recollect ? "text-red-700" : "text-slate-600"}`}>{t.message}</p>
            {t.late && (
              <p className="mt-1 text-sm text-amber-700">Running a little behind. The lab can see this and is on it.</p>
            )}
            <ol className="mt-3">
              {t.steps.map((step, i) => (
                <li key={step.label} className="relative flex gap-3 pb-3 last:pb-0">
                  {i < t.steps.length - 1 && (
                    <span className={`absolute left-[7px] top-4 h-full w-0.5 ${step.state === "done" ? "bg-teal-600" : "bg-slate-200"}`} />
                  )}
                  <span
                    className={`relative z-10 mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 ${
                      step.state === "done"
                        ? "border-teal-600 bg-teal-600"
                        : step.state === "current"
                          ? "border-teal-600 bg-white ring-4 ring-teal-100"
                          : "border-slate-300 bg-white"
                    }`}
                  />
                  <span className={`flex-1 text-sm ${step.state === "todo" ? "text-slate-400" : "text-slate-800"} ${step.state === "current" ? "font-semibold" : ""}`}>
                    {step.label}
                  </span>
                  {step.at && <span className="text-xs text-slate-500">{formatStepTime(step.at)}</span>}
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ul>

      <p className="mt-6 text-center text-xs text-slate-400">
        Updates on its own every few seconds{updated ? ` · last checked ${updated.toLocaleTimeString("en-IN")}` : ""}
        {error ? ` · ${error}` : ""}
      </p>
      <p className="mt-2 text-center text-xs text-slate-400">This page shows progress only, never your results.</p>
    </main>
  );
}
