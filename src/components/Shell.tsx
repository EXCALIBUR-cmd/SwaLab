"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { flushQueue, postJson, useQueue, useStaff } from "@/lib/client";
import type { Actor, Role } from "@/lib/stages";
import { can, type Capability } from "@/lib/permissions";

const NAV: { href: string; label: string; roles: Role[] }[] = [
  { href: "/register", label: "Register", roles: ["desk", "owner"] },
  { href: "/board", label: "Desk board", roles: ["desk", "owner", "technician", "doctor", "collector"] },
  { href: "/station", label: "Scan station", roles: ["collector", "desk", "technician", "doctor"] },
  { href: "/review", label: "Review & release", roles: ["technician", "doctor", "desk", "owner"] },
  { href: "/lab", label: "Lab status", roles: ["technician", "owner", "desk", "doctor", "collector"] },
  { href: "/staff", label: "Staff", roles: ["owner"] },
  { href: "/poster", label: "QR poster", roles: ["desk", "owner"] },
];

const ROLE_NAME: Record<Role, string> = {
  desk: "front desk",
  collector: "home collection",
  technician: "technician",
  doctor: "doctor",
  owner: "owner",
};

const DEMO = [
  ["D1", "Front desk", "1111"],
  ["C1", "Home collection", "2222"],
  ["T1", "Technician", "3333"],
  ["R1", "Doctor (pathologist)", "4444"],
  ["O1", "Owner", "5555"],
];

function Login({ onDone }: { onDone: (a: Actor) => void }) {
  const [staffId, setStaffId] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const d = await postJson("/api/auth/login", { staffId, pin });
    if (!d.ok) return setError(d.error);
    onDone(d.staff as Actor);
  }
  return (
    <div className="mx-auto max-w-md">
      <form onSubmit={submit} className="rounded-xl border bg-white p-5">
        <h2 className="text-lg font-semibold">Staff sign-in</h2>
        <p className="mt-1 text-sm text-slate-600">Every action is recorded under your name. What you can do depends on your role, checked by the server.</p>
        <label className="mt-4 block text-sm font-medium">
          Staff ID
          <input value={staffId} onChange={(e) => setStaffId(e.target.value)} autoComplete="username" className="mt-1 w-full rounded-lg border px-3 py-2 uppercase" />
        </label>
        <label className="mt-3 block text-sm font-medium">
          PIN
          <input value={pin} onChange={(e) => setPin(e.target.value)} type="password" inputMode="numeric" autoComplete="current-password" className="mt-1 w-full rounded-lg border px-3 py-2" />
        </label>
        {error && <p className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
        <button className="mt-4 w-full rounded-lg bg-teal-700 px-4 py-2 font-medium text-white">Sign in</button>
      </form>
      <div className="mt-4 rounded-xl border border-dashed bg-slate-50 p-4 text-sm">
        <p className="font-medium">Demo accounts (mocked, for reviewers)</p>
        <table className="mt-2 w-full">
          <tbody>
            {DEMO.map(([id, role, p]) => (
              <tr key={id}>
                <td className="py-0.5 font-mono">{id}</td>
                <td>{role}</td>
                <td className="font-mono">PIN {p}</td>
                <td className="text-right">
                  <button type="button" onClick={() => { setStaffId(id); setPin(p); }} className="text-teal-700 underline">fill</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Staff pages share this header and sign-in gate. Patient pages (track, find) don't use it.
// The gate is for convenience only; the server checks the role on every request regardless.
// `roles` limits a page to some roles; `capability` to roles that have a capability (permissions.ts).
export function Shell({ title, roles, capability, children }: { title: string; roles?: Role[]; capability?: Capability; children: (staff: Actor) => React.ReactNode }) {
  const { staff, setStaff } = useStaff();
  const queue = useQueue();

  // Try to send anything waiting in this device's queue when the connection returns, and every 20 s.
  useEffect(() => {
    if (!staff) return;
    const go = () => void flushQueue(staff.staffId);
    go();
    window.addEventListener("online", go);
    const t = setInterval(go, 20_000);
    return () => {
      window.removeEventListener("online", go);
      clearInterval(t);
    };
  }, [staff]);

  const [idleNote, setIdleNote] = useState(false);
  const allowed = (a: Actor) => (!roles || roles.includes(a.role)) && (!capability || can(a.role, capability));
  async function signOut() {
    await postJson("/api/auth/logout", {});
    setStaff(null);
  }

  // The server decides when a session ends (15 idle minutes on lab PCs, sign-out by the owner,
  // account switched off). This only notices it: every 30 s it asks, without counting as
  // activity, and shows the sign-in screen once the server says the session is over. Network
  // errors (e.g. a collection phone offline) never sign anyone out; queued scans are kept.
  useEffect(() => {
    if (!staff) return;
    const t = setInterval(async () => {
      try {
        const r = await fetch("/api/auth/me", { cache: "no-store", headers: { "X-Background": "1" } });
        if (r.status === 401) {
          clearInterval(t);
          setStaff(null);
          setIdleNote(true);
        }
      } catch {
        // offline: keep going
      }
    }, 30_000);
    return () => clearInterval(t);
  }, [staff, setStaff]);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6">
      <header className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/" className="text-sm font-semibold text-teal-700">SwaLab</Link>
          <h1 className="text-2xl font-semibold">{title}</h1>
        </div>
        {staff && (
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <nav className="flex flex-wrap gap-2 text-sm">
              {NAV.filter((n) => n.roles.includes(staff.role)).map((n) => (
                <Link key={n.href} href={n.href} className="rounded-full border border-slate-300 bg-white px-3 py-1 hover:bg-slate-100">{n.label}</Link>
              ))}
            </nav>
            <p className="text-xs text-slate-600">
              Signed in as <span className="font-medium">{staff.name}</span> ·{" "}
              <button onClick={signOut} className="text-teal-700 underline">Switch user / sign out</button>
            </p>
          </div>
        )}
      </header>

      {queue.length > 0 && (
        <div className="no-print mb-4 space-y-1 rounded-lg bg-amber-100 p-3 text-sm text-amber-900">
          {[...new Set(queue.map((e) => e.staffId || ""))].map((id) => {
            const n = queue.filter((e) => (e.staffId || "") === id).length;
            const own = staff && (!id || staff.staffId === id);
            return (
              <p key={id}>
                {n} scan{n === 1 ? "" : "s"} by {own ? "you" : id} saved on this device, not sent yet.{" "}
                {own ? (
                  <>
                    They will be sent automatically when the connection is back.{" "}
                    <button onClick={() => void flushQueue(staff.staffId)} className="font-medium underline">Send now</button>
                  </>
                ) : (
                  `They will be sent when ${id} signs in on this device.`
                )}
              </p>
            );
          })}
        </div>
      )}

      {staff === undefined && <p className="text-slate-500">Loading…</p>}
      {staff === null && idleNote && (
        <p className="mx-auto mb-4 max-w-md rounded-lg bg-slate-100 p-3 text-sm text-slate-700">Your session has ended (15 minutes without activity on a lab computer, or signed out by the owner). Please sign in again.</p>
      )}
      {staff === null && <Login onDone={(a) => { setIdleNote(false); setStaff(a); }} />}
      {staff && !allowed(staff) && (
        <div className="max-w-xl rounded-xl border bg-white p-5">
          <p className="font-medium">
            You are signed in as {staff.name}. This page is for: {(roles ?? (Object.keys(ROLE_NAME) as Role[]).filter((r) => !capability || can(r, capability))).map((r) => ROLE_NAME[r]).join(", ")}.
          </p>
          <p className="mt-1 text-sm text-slate-600">Each person only sees the screens for their job, and the server checks this again on every action.</p>
          <button onClick={signOut} className="mt-4 rounded-lg bg-teal-700 px-4 py-2 text-white">Switch user</button>
        </div>
      )}
      {staff && allowed(staff) && children(staff)}
    </div>
  );
}
