"use client";

import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { postJson } from "@/lib/client";
import { readJson } from "@/lib/http";
import type { Actor } from "@/lib/stages";
import { formatIST } from "@/lib/time";

type SessionRow = { pid: string; device: "shared" | "personal"; since: string; lastSeenAt: string; idleExpiresAt: string; current: boolean };
type Row = { staffId: string; name: string; role: string; active: boolean; sessions: SessionRow[] };

// Owner only. Accounts and the devices each person is signed in on. Switching an account off
// also ends all its sessions; any single device can be signed out. Both take effect on that
// device's very next request, because the server checks the session every time.
function Staff({ me }: { me: Actor }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const d = await readJson(await fetch("/api/staff", { cache: "no-store" }));
    if (d.ok) setRows(d.staff as Row[]);
    else setMsg(d.message);
  }, []);
  useEffect(() => {
    let live = true;
    fetch("/api/staff", { cache: "no-store" })
      .then(readJson)
      .then((d) => live && (d.ok ? setRows(d.staff as Row[]) : setMsg(d.message)));
    return () => {
      live = false;
    };
  }, []);

  async function act(payload: object) {
    const d = await postJson("/api/staff", payload);
    setMsg(d.message);
    await load();
  }

  return (
    <>
      {msg && <p className="mb-4 rounded-lg bg-slate-100 p-3 text-sm">{msg}</p>}
      {!rows && !msg && <p>Loading…</p>}
      {rows && (
        <ul className="max-w-2xl space-y-2">
          {rows.map((r) => (
            <li key={r.staffId} className="rounded-lg border bg-white px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <span>
                  <span className="font-mono text-sm">{r.staffId}</span> {r.name} <span className="text-xs text-slate-500">· {r.role}</span>
                  {!r.active && <span className="ml-2 rounded bg-slate-200 px-1.5 text-xs">switched off</span>}
                </span>
                {r.staffId === me.staffId ? (
                  <span className="text-xs text-slate-500">you</span>
                ) : (
                  <button onClick={() => act({ action: "set_active", staffId: r.staffId, active: !r.active })} className={`rounded-lg px-3 py-1.5 text-sm ${r.active ? "border" : "bg-teal-700 text-white"}`}>
                    {r.active ? "Switch off" : "Switch on"}
                  </button>
                )}
              </div>
              {r.sessions.length > 0 && (
                <ul className="mt-2 space-y-1 border-t pt-2 text-xs text-slate-600">
                  {r.sessions.map((s) => (
                    <li key={s.pid} className="flex items-center justify-between gap-2">
                      <span>
                        {s.device === "shared" ? "Lab computer" : "Personal phone"} · signed in {formatIST(s.since)} · last active {formatIST(s.lastSeenAt)} · signs out if idle at {formatIST(s.idleExpiresAt)}
                        {s.current && " (this device)"}
                      </span>
                      {!s.current && <button onClick={() => act({ action: "revoke_session", pid: s.pid })} className="text-red-700 underline">Sign out</button>}
                    </li>
                  ))}
                  {r.sessions.length > 1 && r.staffId !== me.staffId && (
                    <li><button onClick={() => act({ action: "revoke_all", staffId: r.staffId })} className="text-red-700 underline">Sign out everywhere</button></li>
                  )}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 max-w-2xl text-xs text-slate-500">Prototype: accounts are the mocked demo staff. A real lab would add people here and have them set their own PIN.</p>
    </>
  );
}

export default function StaffPage() {
  return <Shell title="Staff" capability="staff:manage">{(me) => <Staff me={me} />}</Shell>;
}
