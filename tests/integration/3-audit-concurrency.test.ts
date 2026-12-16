import { describe, expect, test } from "vitest";
import mongoose from "mongoose";
import { ctx, event, eventId, json, PINS, register, req, signIn } from "./helpers";

const raw = (name: string) => mongoose.connection.db!.collection(name);

describe("Jay #4 against the real database: the audit log is append-only and tamper-evident", () => {
  test("events form a verified chain, including refused ones", async () => {
    const desk = await signIn("D1", PINS.D1);
    const tech = await signIn("T1", PINS.T1);
    const { orderId } = await register(desk, "9876543210", ["CBC"]);
    await event(tech, { type: "collect", barcode: `${orderId}-EDTA`, last4: "0000" }); // refused: wrong patient
    await event(tech, { type: "collect", barcode: `${orderId}-EDTA`, last4: "3210" });
    await event(tech, { type: "receive", barcode: `${orderId}-EDTA` });
    const audit = await import("@/app/api/orders/[id]/events/route");
    const d = await json(await audit.GET(req(`/api/orders/${orderId}/events`, { cookie: tech }), ctx({ id: orderId })));
    expect(d.chain).toEqual({ ok: true, count: 4 }); // register + 3 scans
    expect(d.events.map((e: { seq: number }) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(d.events[1].outcome.ok).toBe(false);
  });

  test("the app's code cannot change or delete an event", async () => {
    const desk = await signIn("D1", PINS.D1);
    await register(desk);
    const { LabEvent } = await import("@/lib/models");
    await expect(LabEvent.updateOne({}, { $set: { reason: "x" } })).rejects.toThrow(/append-only/);
    await expect(LabEvent.deleteMany({})).rejects.toThrow(/append-only/);
    const one = await LabEvent.findOne({});
    one!.reason = "edited";
    await expect(one!.save()).rejects.toThrow(/append-only/);
  });

  test("an edit made directly in the database (bypassing the app) is detected", async () => {
    const desk = await signIn("D1", PINS.D1);
    const tech = await signIn("T1", PINS.T1);
    const { orderId } = await register(desk, "9876543210", ["CBC"]);
    await event(tech, { type: "collect", barcode: `${orderId}-EDTA`, last4: "3210" });
    await event(tech, { type: "receive", barcode: `${orderId}-EDTA` });
    await raw("labevents").updateOne({ orderId, seq: 2 }, { $set: { "actor.name": "Someone else" } });
    const audit = await import("@/app/api/orders/[id]/events/route");
    const d = await json(await audit.GET(req(`/api/orders/${orderId}/events`, { cookie: tech }), ctx({ id: orderId })));
    expect(d.chain).toMatchObject({ ok: false, brokenAt: 2 });
  });

  test("many actions on one order at the same instant: none lost, chain stays gapless", async () => {
    const desk = await signIn("D1", PINS.D1);
    const tech = await signIn("T1", PINS.T1);
    const { orderId } = await register(desk, "9876543210", ["CBC", "TSH", "URINE_CS"]);
    for (const t of ["EDTA", "SST", "URN"]) await event(tech, { type: "collect", barcode: `${orderId}-${t}`, last4: "3210" });
    const results = await Promise.all([
      event(tech, { type: "receive", barcode: `${orderId}-EDTA` }),
      event(tech, { type: "receive", barcode: `${orderId}-SST` }),
      event(tech, { type: "receive", barcode: `${orderId}-URN` }),
      event(tech, { type: "flag", barcode: `${orderId}-URN`, reason: "Leaked" }),
      event(desk, { type: "flag", barcode: `${orderId}-SST`, reason: "Haemolysed" }),
    ]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    const doc = await raw("orders").findOne({ orderId });
    expect(doc!.samples.every((s: { status: string }) => s.status === "received" || s.status === "flagged")).toBe(true);
    const audit = await import("@/app/api/orders/[id]/events/route");
    const d = await json(await audit.GET(req(`/api/orders/${orderId}/events`, { cookie: tech }), ctx({ id: orderId })));
    expect(d.chain).toEqual({ ok: true, count: 1 + 3 + 5 });
  });

  test("the same event sent 5 times at once is applied once", async () => {
    const desk = await signIn("D1", PINS.D1);
    const tech = await signIn("T1", PINS.T1);
    const { orderId } = await register(desk, "9876543210", ["CBC"]);
    await event(tech, { type: "collect", barcode: `${orderId}-EDTA`, last4: "3210" });
    const id = eventId();
    const body = { eventId: id, type: "receive", barcode: `${orderId}-EDTA`, deviceTime: new Date().toISOString() };
    const results = await Promise.all(Array.from({ length: 5 }, () => event(tech, body)));
    expect(results.filter((r) => r.d.changed).length).toBe(1);
    expect(await raw("labevents").countDocuments({ _id: id as never })).toBe(1);
  });

  test("approving needs the right PIN; a wrong PIN is logged, never the PIN itself", async () => {
    const desk = await signIn("D1", PINS.D1);
    const doctor = await signIn("R1", PINS.R1);
    const { orderId } = await register(desk, "9876543210", ["CBC"]);
    const r = await event(doctor, { type: "authorise", orderId, testCode: "CBC", basedOnVersion: 0, pin: "9999" });
    expect(r.status).toBe(403);
    const logged = await raw("labevents").find({ orderId, reason: "PIN check failed" }).toArray();
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toContain("9999");
  });
});
