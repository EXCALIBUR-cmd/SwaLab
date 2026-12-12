"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Shell } from "@/components/Shell";
import { SECTIONS } from "@/lib/catalog";
import { STAGE_LABEL, type Stage } from "@/lib/stages";
import { readJson } from "@/lib/http";

// A station is chosen once per shift. After that, staff only scan: a USB/Bluetooth barcode
// scanner types the sample ID and presses Enter, so gloved hands never need the screen.
const STATIONS: { value: string; label: string }[] = [
  { value: "collection", label: "Collection counter: sample taken" },
  { value: "reception", label: "Lab reception: sample received" },
  ...SECTIONS.flatMap((s) => [
    { value: `${s}:load`, label: `${s}: loaded on machine` },
    { value: `${s}:out`, label: `${s}: results out` },
  ]),
  { value: "verify", label: "Check desk: verify or repeat" },
  { value: "release", label: "Release desk: report released" },
  { value: "reject", label: "Problem sample: unusable, needs a new one" },
];

// The chosen station survives reloads on this device (it is a per-device setting).
const KEY = "station";
function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener("station-change", cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener("station-change", cb);
  };
}
function readStation() {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

type Feedback = { ok: boolean; message: string } | null;

// Gloved staff often aren't looking at the screen: one high beep = done, two low beeps = refused.
function beep(ok: boolean) {
  try {
    const ctx = new AudioContext();
    const tones = ok ? [{ f: 880, t: 0 }] : [{ f: 220, t: 0 }, { f: 220, t: 0.22 }];
    for (const { f, t } of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = f;
      gain.gain.value = 0.15;
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + 0.15);
    }
    setTimeout(() => ctx.close(), 800);
  } catch {
    // No sound available: the coloured message is still shown.
  }
}
type CheckTest = { code: string; name: string; stage: Stage; repeat: boolean };

export default function StationPage() {
  const station = useSyncExternalStore(subscribe, readStation, () => "");
  const [code, setCode] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [checking, setChecking] = useState<{ sampleId: string; tests: CheckTest[] } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, [station, feedback]);

  function pick(s: string) {
    try {
      localStorage.setItem(KEY, s);
    } catch {}
    window.dispatchEvent(new Event("station-change"));
    setChecking(null);
    setFeedback(null);
  }

  async function post(url: string, body: object) {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return readJson(res);
  }

  async function onScan(e: React.FormEvent) {
    e.preventDefault();
    const sampleId = code.trim().toUpperCase();
    setCode("");
    if (!sampleId) return;
    if (station === "verify") {
      const res = await fetch(`/api/verify?sampleId=${encodeURIComponent(sampleId)}`);
      const data = await readJson(res);
      if (!data.ok) {
        beep(false);
        return setFeedback({ ok: false, message: data.message });
      }
      setChecking({ sampleId, tests: data.tests as CheckTest[] });
      setFeedback(null);
      return;
    }
    const data = station === "release" ? await post("/api/release", { sampleId }) : await post("/api/scan", { sampleId, station });
    beep(!!data.ok);
    setFeedback({ ok: !!data.ok, message: data.message });
  }

  async function verify(t: CheckTest, action: "ok" | "repeat") {
    if (!checking) return;
    const data = await post("/api/verify", { sampleId: checking.sampleId, code: t.code, action });
    beep(!!data.ok);
    setFeedback({ ok: !!data.ok, message: data.message });
    const res = await fetch(`/api/verify?sampleId=${encodeURIComponent(checking.sampleId)}`);
    const fresh = await readJson(res);
    if (fresh.ok) setChecking({ sampleId: checking.sampleId, tests: fresh.tests as CheckTest[] });
  }

  return (
    <Shell title="Scan station">
      <label className="block max-w-md">
        <span className="text-sm font-medium">This station</span>
        <select value={station} onChange={(e) => pick(e.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2">
          <option value="">Choose once per shift…</option>
          {STATIONS.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>
      </label>

      {station && (
        <form onSubmit={onScan} className="mt-6 max-w-md">
          <label className="text-sm font-medium" htmlFor="scan">Scan label (or type the sample ID and press Enter)</label>
          <input
            id="scan"
            ref={input}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            placeholder="Scan or type sample ID"
            className="mt-1 w-full rounded-lg border-2 border-teal-600 px-4 py-4 font-mono text-2xl uppercase placeholder:font-sans placeholder:text-lg placeholder:normal-case"
          />
        </form>
      )}

      {feedback && (
        <p className={`mt-6 max-w-2xl rounded-xl p-5 text-xl font-medium ${feedback.ok ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900"}`}>
          {feedback.ok ? "✓ " : "✗ "}
          {feedback.message}
        </p>
      )}

      {station === "verify" && checking && (
        <section className="mt-6 max-w-2xl rounded-xl border bg-white p-4">
          <h2 className="font-mono font-semibold">{checking.sampleId}</h2>
          {!checking.tests.some((t) => t.stage === "checking") && (
            <p className="mt-2 rounded-lg bg-slate-100 p-2 text-sm text-slate-700">
              Nothing to check on this sample right now. A test appears here once it has been scanned at its
              section&apos;s &ldquo;results out&rdquo; station.
            </p>
          )}
          <ul className="mt-3 space-y-2">
            {checking.tests.map((t) => (
              <li key={t.code} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                <span>
                  {t.name} <span className="text-sm text-slate-500">· {STAGE_LABEL[t.stage]}{t.repeat ? " · repeat" : ""}</span>
                </span>
                {t.stage === "checking" && (
                  <span className="flex gap-2">
                    <button onClick={() => verify(t, "ok")} className="rounded-lg bg-emerald-600 px-4 py-2 text-white">Result OK</button>
                    <button onClick={() => verify(t, "repeat")} className="rounded-lg bg-amber-500 px-4 py-2 text-white">Repeat test</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Shell>
  );
}
