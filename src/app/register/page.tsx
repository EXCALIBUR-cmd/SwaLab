"use client";

import { useState } from "react";
import Barcode from "react-barcode";
import { Shell } from "@/components/Shell";
import { CATALOG } from "@/lib/catalog";
import { formatIST } from "@/lib/time";
import type { DeliveryMethod } from "@/lib/stages";
import { readJson } from "@/lib/http";

type Duplicate = { sampleId: string; tests: string[]; createdAt: string };

type Result = {
  order: { sampleId: string; reportEta: string; tests: { name: string; eta: string }[] };
  link: string;
  notice: { channel: string; to: string; text: string };
};

const DELIVERY: { value: DeliveryMethod; label: string }[] = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "sms", label: "SMS link" },
  { value: "email", label: "Email" },
  { value: "collect", label: "Collect at lab" },
];

export default function RegisterPage() {
  const [phone, setPhone] = useState("");
  const [tests, setTests] = useState<string[]>([]);
  const [method, setMethod] = useState<DeliveryMethod>("whatsapp");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [dup, setDup] = useState<Duplicate | null>(null);

  async function submit(e?: React.FormEvent, confirmDuplicate = false) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    setDup(null);
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, tests, delivery: { method, contact: email }, confirmDuplicate }),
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
  }

  if (result) {
    return (
      <Shell title="Sample registered">
        <div className="grid gap-6 md:grid-cols-2">
          <section className="rounded-xl border bg-white p-5">
            <h2 className="font-semibold">Print this label</h2>
            {/* Bar width 1.3 keeps the label inside a phone screen; still easy to scan when printed. */}
            <div className="mt-3 inline-block max-w-full overflow-x-auto rounded border border-dashed p-3">
              <Barcode value={result.order.sampleId} width={1.3} height={50} fontSize={14} />
            </div>
            <ul className="mt-4 space-y-1 text-sm">
              {result.order.tests.map((t) => (
                <li key={t.name} className="flex justify-between gap-4">
                  <span>{t.name}</span>
                  <span className="shrink-0 text-right text-slate-500">{formatIST(t.eta)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm">
              Full report expected: <strong>{formatIST(result.order.reportEta)}</strong>
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <a href={result.link} target="_blank" className="whitespace-nowrap rounded-lg bg-teal-700 px-4 py-2 text-sm text-white">Open tracking page</a>
              <button onClick={reset} className="whitespace-nowrap rounded-lg border px-4 py-2 text-sm">Register next</button>
            </div>
          </section>

          <section>
            <p className="mb-2 text-sm text-slate-500">
              Message the patient receives now ({result.notice.channel} to {result.notice.to}). <em>Mocked, not actually sent.</em>
            </p>
            <div className="mx-auto max-w-xs rounded-[2rem] border-8 border-slate-800 bg-slate-100 p-4 shadow-lg">
              <p className="text-center text-xs text-slate-500">{result.notice.channel}</p>
              <div className="mt-3 whitespace-pre-line break-words rounded-2xl rounded-tl-none bg-white p-3 text-sm shadow [overflow-wrap:anywhere]">{result.notice.text}</div>
            </div>
          </section>
        </div>
      </Shell>
    );
  }

  return (
    <Shell title="Register a sample">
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
            <p className="font-medium text-amber-900">This number already has an open sample</p>
            <p className="mt-1 text-amber-900">
              <span className="font-mono">{dup.sampleId}</span> ({dup.tests.join(", ")}), registered {formatIST(dup.createdAt)}.
              Is this the same visit, or a family member using the same number?
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => submit(undefined, true)} className="rounded-lg bg-amber-600 px-3 py-1.5 text-white">
                Register anyway (new sample)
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
    </Shell>
  );
}
