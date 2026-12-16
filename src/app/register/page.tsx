"use client";

import { useState } from "react";
import Barcode from "react-barcode";
import { Shell } from "@/components/Shell";
import { CATALOG } from "@/lib/catalog";
import { formatIST, formatWindow } from "@/lib/time";
import type { DeliveryMethod } from "@/lib/stages";
import { readJson } from "@/lib/http";

type Duplicate = { orderId: string; tests: string[]; createdAt: string };

type Result = {
  order: {
    orderId: string;
    promise?: { from: string; to: string } | null;
    tests: { code: string; name: string; expectedAt?: string | null; releaseEta?: string | null }[];
  };
  labels: { barcode: string; containerLabel: string; tests: string[] }[];
  link: string | null;
  notice: { channel: string; to: string; text: string } | null;
  repeated?: boolean;
};

const DELIVERY: { value: DeliveryMethod; label: string }[] = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "sms", label: "SMS link" },
  { value: "email", label: "Email" },
  { value: "collect", label: "Collect at lab" },
];

function RegisterForm() {
  const [phone, setPhone] = useState("");
  const [tests, setTests] = useState<string[]>([]);
  const [method, setMethod] = useState<DeliveryMethod>("whatsapp");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [dup, setDup] = useState<Duplicate | null>(null);
  // One id per filled-in form: if the request is sent twice (double click, retry after a timeout),
  // the server returns the order it already made instead of creating a second one.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  async function submit(e?: React.FormEvent, confirmDuplicate = false) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    setDup(null);
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId, phone, tests, delivery: { method, contact: email }, confirmDuplicate }),
    });
    const data = await readJson(res);
    setBusy(false);
    if (res.status === 409 && data.duplicate) return setDup(data.duplicate as Duplicate);
    if (!res.ok) return setError(data.error ?? "Something went wrong.");
    setResult(data as unknown as Result);
  }

  function reset() {
    setResult(null);
    setPhone("");
    setTests([]);
    setEmail("");
    setMethod("whatsapp");
    setRequestId(crypto.randomUUID());
  }

  if (result) {
    return (
      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-xl border bg-white p-5">
          <h2 className="font-semibold">Order {result.order.orderId}: print one label per tube</h2>
          <p className="mt-1 text-xs text-slate-500">Each tube type gets its own barcode, so a bad tube can be replaced without touching the others.</p>
          <div className="mt-3 space-y-3">
            {result.labels.map((s) => (
              <div key={s.barcode} className="rounded border border-dashed p-3">
                <p className="text-xs font-medium text-slate-600">{s.containerLabel}</p>
                {/* Bar width 1.1 keeps the label inside a phone screen; still easy to scan when printed. */}
                <div className="max-w-full overflow-x-auto">
                  <Barcode value={s.barcode} width={1.1} height={44} fontSize={13} />
                </div>
                <p className="text-xs text-slate-500">
                  {s.tests.join(", ")}
                </p>
              </div>
            ))}
          </div>
          <ul className="mt-4 space-y-1 text-sm">
            {result.order.tests.map((t) => (
              <li key={t.name} className="flex justify-between gap-4">
                <span>{t.name}</span>
                <span className="shrink-0 text-right text-slate-500">{(t.expectedAt ?? t.releaseEta) ? formatIST((t.expectedAt ?? t.releaseEta)!) : "-"}</span>
              </li>
            ))}
          </ul>
          {result.order.promise && (
            <p className="mt-3 text-sm">
              Patient is told: <strong>{formatWindow(result.order.promise)}</strong>
            </p>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            {result.link ? (
              <a href={result.link} target="_blank" className="whitespace-nowrap rounded-lg bg-teal-700 px-4 py-2 text-sm text-white">Open tracking page</a>
            ) : (
              <a href={`/preview/${result.order.orderId}`} className="whitespace-nowrap rounded-lg bg-teal-700 px-4 py-2 text-sm text-white">Patient view</a>
            )}
            <button onClick={reset} className="whitespace-nowrap rounded-lg border px-4 py-2 text-sm">Register next</button>
          </div>
        </section>

        {!result.notice ? (
          <section className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
            This form had already been submitted, so no second order was made. This is the order it created, and the patient
            already has the message.
          </section>
        ) : (
        <section>
          <p className="mb-2 text-sm text-slate-500">
            Message the patient receives now ({result.notice.channel} to {result.notice.to}). <em>Mocked, not actually sent.</em>
          </p>
          <div className="mx-auto max-w-xs rounded-[2rem] border-8 border-slate-800 bg-slate-100 p-4 shadow-lg">
            <p className="text-center text-xs text-slate-500">{result.notice.channel}</p>
            <div className="mt-3 whitespace-pre-line break-words rounded-2xl rounded-tl-none bg-white p-3 text-sm shadow [overflow-wrap:anywhere]">{result.notice.text}</div>
          </div>
        </section>
        )}
      </div>
    );
  }

  return (
      <form onSubmit={submit} className="max-w-xl space-y-6 rounded-xl border bg-white p-5">
        <label className="block">
          <span className="text-sm font-medium">Patient mobile number</span>
          <input
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setDup(null);
            }}
            inputMode="numeric"
            placeholder="10 digits (use a made-up number)"
            className="mt-1 w-full rounded-lg border px-3 py-2"
          />
          <span className="text-xs text-slate-500">The tracking link is sent here as soon as you register.</span>
        </label>

        <fieldset>
          <legend className="text-sm font-medium">Tests</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {CATALOG.map((t) => (
              <label key={t.code} className="flex items-start gap-2 rounded-lg border p-2 text-sm">
                <input
                  type="checkbox"
                  checked={tests.includes(t.code)}
                  onChange={(e) => {
                    setTests(e.target.checked ? [...tests, t.code] : tests.filter((c) => c !== t.code));
                    setDup(null);
                  }}
                  className="mt-1"
                />
                <span>
                  {t.name}
                  <span className="block text-xs text-slate-500">
                    {t.mode === "batch" ? `Runs at ${t.batchTimes?.join(" & ")}` : "Runs all day"}
                    {t.doctorReview ? " · doctor review" : ""}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-medium">How does the patient want the report?</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {DELIVERY.map((d) => (
              <label key={d.value} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${method === d.value ? "border-teal-700 bg-teal-50" : ""}`}>
                <input type="radio" name="delivery" value={d.value} checked={method === d.value} onChange={() => setMethod(d.value)} className="sr-only" />
                {d.label}
              </label>
            ))}
          </div>
          {method === "email" && (
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="patient@example.com (made-up)"
              className="mt-2 w-full rounded-lg border px-3 py-2"
            />
          )}
          <p className="mt-1 text-xs text-slate-500">Chosen here only. It can&apos;t be changed from the public tracking link.</p>
        </fieldset>

        {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        {dup && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
            <p className="font-medium text-amber-900">This number already has an open order</p>
            <p className="mt-1 text-amber-900">
              <span className="font-mono">{dup.orderId}</span> ({dup.tests.join(", ")}), registered {formatIST(dup.createdAt)}.
              Is this the same visit, or a family member using the same number?
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => submit(undefined, true)} className="rounded-lg bg-amber-600 px-3 py-1.5 text-white">
                Register anyway (new order)
              </button>
              <button type="button" onClick={() => setDup(null)} className="rounded-lg border px-3 py-1.5">
                Cancel
              </button>
            </div>
          </div>
        )}
        <button disabled={busy} className="rounded-lg bg-teal-700 px-5 py-2 text-white disabled:opacity-50">
          {busy ? "Registering…" : "Register and send link"}
        </button>
      </form>
  );
}

export default function RegisterPage() {
  return <Shell title="Register an order" roles={["desk", "owner"]}>{() => <RegisterForm />}</Shell>;
}
