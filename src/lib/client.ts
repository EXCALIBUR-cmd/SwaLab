"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { readJson, type ApiReply } from "./http";
import type { Actor } from "./stages";

export async function postJson(url: string, body: object): Promise<ApiReply> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return readJson(res);
  } catch {
    return { ok: false, error: "No connection. Please try again.", message: "No connection. Please try again." };
  }
}

/** The signed-in staff member (null = signed out, undefined = still checking). */
export function useStaff() {
  const [staff, setStaff] = useState<Actor | null | undefined>(undefined);
  const refresh = useCallback(async () => {
    try {
      const d = await readJson(await fetch("/api/auth/me", { cache: "no-store" }));
      setStaff(d.ok ? (d.staff as Actor) : null);
    } catch {
      setStaff(null);
    }
  }, []);
  useEffect(() => {
    let live = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then(readJson)
      .then((d) => live && setStaff(d.ok ? (d.staff as Actor) : null))
      .catch(() => live && setStaff(null));
    return () => {
      live = false;
    };
  }, []);
  return { staff, refresh, setStaff };
}

// ---------------------------------------------------------------------------------------------
// Offline-safe events. Every action gets an id and the device time the moment it happens. If the
// network is down (home collection in a basement, lab Wi-Fi drop), it waits in this device's queue
// and is sent later, oldest first. The server recognises the id, so sending twice is harmless.
// ---------------------------------------------------------------------------------------------
export type EventBody = {
  eventId: string;
  type: string;
  deviceTime: string;
  barcode?: string;
  orderId?: string;
  testCode?: string;
  section?: string;
  last4?: string;
  reason?: string;
};
export type SendResult = { ok: boolean; queued?: boolean; message: string; duplicate?: boolean; toCollect?: string[] };

const QUEUE = "swalab-queue";
const EMPTY: EventBody[] = [];
let cache: { raw: string | null; list: EventBody[] } = { raw: null, list: EMPTY };

function readQueue(): EventBody[] {
  try {
    const raw = localStorage.getItem(QUEUE);
    if (raw !== cache.raw) cache = { raw, list: raw ? (JSON.parse(raw) as EventBody[]) : EMPTY };
    return cache.list;
  } catch {
    return EMPTY;
  }
}
function writeQueue(list: EventBody[]) {
  try {
    localStorage.setItem(QUEUE, JSON.stringify(list));
  } catch {}
  window.dispatchEvent(new Event("queue-change"));
}
function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener("queue-change", cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener("queue-change", cb);
  };
}
export function useQueue() {
  return useSyncExternalStore(subscribe, readQueue, () => EMPTY);
}

export function newEvent(e: Omit<EventBody, "eventId" | "deviceTime">): EventBody {
  return { ...e, eventId: crypto.randomUUID(), deviceTime: new Date().toISOString() };
}

// "unreachable" = keep it for later; anything else is a real answer from the server.
async function deliver(ev: EventBody): Promise<SendResult | "unreachable"> {
  let res: Response;
  try {
    res = await fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ev) });
  } catch {
    return "unreachable";
  }
  if (res.status >= 500 || res.status === 401) return "unreachable"; // server down, or signed out: retry later
  const d = await readJson(res);
  return { ok: d.ok, message: d.message, duplicate: !!d.duplicate, ...(Array.isArray(d.toCollect) ? { toCollect: d.toCollect as string[] } : {}) };
}

let flushing = false;
/** Sends queued events in order. Returns the answers for the ones that went through. */
export async function flushQueue(): Promise<{ ev: EventBody; result: SendResult }[]> {
  if (flushing) return [];
  flushing = true;
  const done: { ev: EventBody; result: SendResult }[] = [];
  try {
    for (const ev of readQueue()) {
      const r = await deliver(ev);
      if (r === "unreachable") break; // keep order: stop at the first one that can't go
      done.push({ ev, result: r });
      writeQueue(readQueue().filter((x) => x.eventId !== ev.eventId));
    }
  } finally {
    flushing = false;
  }
  return done;
}

export async function sendEvent(ev: EventBody): Promise<SendResult> {
  // Anything already waiting goes first, so the lab sees events in the order they happened.
  if (readQueue().length > 0) await flushQueue();
  if (readQueue().length === 0) {
    const r = await deliver(ev);
    if (r !== "unreachable") return r;
  }
  writeQueue([...readQueue(), ev]);
  return { ok: true, queued: true, message: "No connection: saved on this device. It will be sent automatically when the connection is back." };
}
