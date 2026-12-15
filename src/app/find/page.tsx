"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { readJson } from "@/lib/http";

// Opened from the QR poster in the waiting room.
export default function FindPage() {
  const router = useRouter();
  const [orderId, setOrderId] = useState("");
  const [last4, setLast4] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/find", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, last4 }),
    });
    const data = await readJson(res);
    setBusy(false);
    if (!res.ok) return setError(data.error);
    router.push(`/track/${data.token}`);
  }

  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <p className="text-sm font-semibold text-teal-700">SwaLab</p>
      <h1 className="mt-1 text-2xl font-semibold">Check your report status</h1>
      <form onSubmit={submit} className="mt-6 space-y-4 rounded-2xl bg-white p-5 shadow-sm">
        <label className="block">
          <span className="text-sm font-medium">Order number</span>
          <input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="e.g. LAB-261216-0004" className="mt-1 w-full rounded-lg border px-3 py-3 font-mono uppercase placeholder:font-sans placeholder:normal-case" />
          <span className="text-xs text-slate-500">It is in the SMS or WhatsApp message we sent you.</span>
        </label>
        <label className="block">
          <span className="text-sm font-medium">Last 4 digits of your mobile number</span>
          <input value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" maxLength={4} placeholder="Last 4 digits" className="mt-1 w-full rounded-lg border px-3 py-3 tracking-widest" />
        </label>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        <p className="text-xs text-slate-500">For your privacy, a few wrong tries in a row pause this check for 15 minutes.</p>
        <button disabled={busy} className="w-full rounded-lg bg-teal-700 py-3 text-white disabled:opacity-50">{busy ? "Checking…" : "Show progress"}</button>
      </form>
    </main>
  );
}
