"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Shell } from "@/components/Shell";
import { SECTIONS, TUBE_PROBLEMS as REASONS } from "@/lib/catalog";
import { newEvent, sendEvent, type SendResult } from "@/lib/client";
import type { Role } from "@/lib/stages";

// A station is chosen once per shift. After that, staff only scan: a USB/Bluetooth barcode
// scanner types the tube barcode and presses Enter, so gloved hands rarely need the screen.
type Station = { value: string; label: string; roles: Role[] };
const STATIONS: Station[] = [
  { value: "collection", label: "Collection: sample taken (checks patient's phone digits)", roles: ["collector", "desk", "technician"] },
  { value: "reception", label: "Lab reception: tube received", roles: ["technician", "desk"] },
  ...SECTIONS.flatMap((s): Station[] => [
    { value: `${s}:load`, label: `${s}: loaded on machine`, roles: ["technician"] },
    { value: `${s}:out`, label: `${s}: results out`, roles: ["technician"] },
  ]),
  { value: "problem", label: "Problem tube: flag, confirm unusable, or clear", roles: ["collector", "desk", "technician", "doctor"] },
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

// Gloved staff often aren't looking at the screen: one high beep = done, two low beeps = refused,
// a rising pair = saved offline.
function beep(kind: "ok" | "bad" | "queued") {
  try {
    const ctx = new AudioContext();
    const tones = kind === "ok" ? [{ f: 880, t: 0 }] : kind === "bad" ? [{ f: 220, t: 0 }, { f: 220, t: 0.22 }] : [{ f: 520, t: 0 }, { f: 700, t: 0.2 }];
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

function Feedback({ r }: { r: SendResult | null }) {
  if (!r) return null;
  const hold = r.ok && r.message.includes("ON HOLD");
  const tone = r.queued || hold ? "bg-amber-100 text-amber-900" : r.ok ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900";
  return (
    <p role="status" className={`mt-6 max-w-2xl rounded-xl p-5 text-lg font-medium sm:text-xl ${tone}`}>
      {r.queued ? "Saved offline: " : hold ? "Received, on hold: " : r.ok ? "Done: " : "Refused: "}
      {r.message}
      {r.duplicate && " (already recorded earlier; nothing changed)"}
      {r.ok && r.toCollect && r.toCollect.length > 0 && (
        <span className="mt-2 block text-base font-normal">The patient&apos;s digits are kept: scan their next tube.</span>
      )}
    </p>
  );
}

function StationScreen({ role, staffId }: { role: Role; staffId: string }) {
  const saved = useSyncExternalStore(subscribe, readStation, () => "");
  const allowed = STATIONS.filter((s) => s.roles.includes(role));
  const station = allowed.some((s) => s.value === saved) ? saved : "";
  const [code, setCode] = useState("");
  const [last4, setLast4] = useState("");
  const [reason, setReason] = useState(REASONS[0]);
  const [other, setOther] = useState("");
  const [result, setResult] = useState<SendResult | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, [station, result]);

  function pick(s: string) {
    try {
      localStorage.setItem(KEY, s);
    } catch {}
    window.dispatchEvent(new Event("station-change"));
    setResult(null);
  }

  async function send(type: string, extra: Record<string, string> = {}) {
    const barcode = code.trim().toUpperCase();
    if (!barcode) return;
    const [section, step] = station.split(":");
    const ev = newEvent(staffId, {
      type,
      barcode,
      ...(step ? { section } : {}),
      ...extra,
    });
    const r = await sendEvent(ev);
    beep(r.queued ? "queued" : r.ok ? "ok" : "bad");
    setResult(r);
    setCode("");
    // Same patient, more tubes to collect: keep their digits so the agent just scans the next tube.
    // If the next tube belongs to someone else, the digits won't match and the scan is refused.
    if (type === "collect" && !(r.ok && r.toCollect && r.toCollect.length > 0)) setLast4("");
  }

  function onScan(e: React.FormEvent) {
    e.preventDefault();
    if (station === "collection") {
      if (!/^\d{4}$/.test(last4)) return setResult({ ok: false, message: "Ask the patient for the last 4 digits of their phone number and enter them first." });
      return send("collect", { last4 });
    }
    if (station === "reception") return send("receive");
    if (station.endsWith(":load")) return send("load");
    if (station.endsWith(":out")) return send("result_out");
  }

  const why = reason === "Other" ? other.trim() : reason;
  const canDecide = role === "technician" || role === "doctor";

  return (
    <>
      <label className="block max-w-md">
        <span className="text-sm font-medium">This station</span>
        <select value={station} onChange={(e) => pick(e.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2">
          <option value="">Choose once per shift…</option>
          {allowed.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>
      </label>

      {station && (
        <form onSubmit={onScan} className="mt-6 max-w-md space-y-3">
          {station === "collection" && (
            <label className="block">
              <span className="text-sm font-medium">Patient says the last 4 digits of their phone</span>
              <input value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" placeholder="e.g. 2998" className="mt-1 w-40 rounded-lg border px-3 py-2 font-mono text-xl tracking-widest" />
              <span className="mt-1 block text-xs text-slate-500">Stops a tube being stuck on the wrong patient. Ask, don&apos;t read it out.</span>
            </label>
          )}
          <label className="block">
            <span className="text-sm font-medium">Scan the tube label (or type the barcode and press Enter)</span>
            <input
              ref={input}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="off"
              placeholder="LAB-YYMMDD-NNNN-EDTA"
              className="mt-1 w-full rounded-lg border-2 border-teal-600 px-4 py-4 font-mono text-xl uppercase placeholder:font-sans placeholder:text-base placeholder:normal-case sm:text-2xl"
            />
          </label>

          {station !== "problem" && (
            // A form with two boxes (phone digits + barcode) only submits on Enter if it has a
            // submit button, so there is always one. It also helps on phones with no scanner.
            <button type="submit" className="w-full rounded-lg bg-teal-700 px-4 py-3 text-lg font-medium text-white">
              Record scan
            </button>
          )}

          {station === "problem" && (
            <div className="space-y-3 rounded-xl border bg-white p-4">
              <label className="block text-sm font-medium">
                Reason
                <select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full rounded-lg border bg-white px-3 py-2">
                  {[...REASONS, "Other"].map((r) => <option key={r}>{r}</option>)}
                </select>
              </label>
              {reason === "Other" && <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Describe the problem" className="w-full rounded-lg border px-3 py-2" />}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!code.trim() || !why} onClick={() => send("flag", { reason: why })} className="rounded-lg bg-amber-500 px-4 py-2 text-white disabled:opacity-40">
                  Flag for the lab to check
                </button>
                {canDecide && (
                  <>
                    <button type="button" disabled={!code.trim() || !why} onClick={() => send("reject", { reason: why })} className="rounded-lg bg-red-600 px-4 py-2 text-white disabled:opacity-40">
                      Unusable: new sample needed
                    </button>
                    <button type="button" disabled={!code.trim()} onClick={() => send("clear_flag")} className="rounded-lg border px-4 py-2">
                      Tube is fine: clear flag
                    </button>
                  </>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {canDecide
                  ? "Unusable creates a replacement tube label (e.g. -EDTA2) for the same order. Tests already verified are not affected."
                  : "Only lab staff can declare a tube unusable. A flag stops it being tested until they decide."}
              </p>
            </div>
          )}
        </form>
      )}

      <Feedback r={result} />
    </>
  );
}

export default function StationPage() {
  return <Shell title="Scan station" roles={["collector", "desk", "technician", "doctor"]}>{(staff) => <StationScreen role={staff.role} staffId={staff.staffId} />}</Shell>;
}
