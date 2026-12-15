"use client";

import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { postJson } from "@/lib/client";
import { readJson } from "@/lib/http";
import type { Actor } from "@/lib/stages";

type Row = { staffId: string; name: string; role: string; active: boolean };

// Owner only. Switching an account off takes effect on that person's next request (the server
// looks the account up every time), and their past actions stay in the history under their name.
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

  async function toggle(r: Row) {
    const d = await postJson("/api/staff", { staffId: r.staffId, active: !r.active });
    setMsg(d.message);
    await load();
  }

  return (
    <>
      {msg && <p className="mb-4 rounded-lg bg-slate-100 p-3 text-sm">{msg}</p>}
      {!rows && !msg && <p>Loading…</p>}
      {rows && (
        <ul className="max-w-xl space-y-2">
          {rows.map((r) => (
            <li key={r.staffId} className="flex items-center justify-between gap-3 rounded-lg border bg-white px-4 py-3">
              <span>
                <span className="font-mono text-sm">{r.staffId}</span> {r.name} <span className="text-xs text-slate-500">· {r.role}</span>
              </span>
              {r.staffId === me.staffId ? (
                <span className="text-xs text-slate-500">you</span>
              ) : (
                <button onClick={() => toggle(r)} className={`rounded-lg px-3 py-1.5 text-sm ${r.active ? "border" : "bg-teal-700 text-white"}`}>
                  {r.active ? "Switch off" : "Switch on"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 max-w-xl text-xs text-slate-500">Prototype: accounts are the mocked demo staff. A real lab would add people here and have them set their own PIN.</p>
    </>
  );
}

export default function StaffPage() {
  return <Shell title="Staff" roles={["owner"]}>{(me) => <Staff me={me} />}</Shell>;
}
