import { describe, expect, test } from "vitest";
import mongoose from "mongoose";
import { ctx, json, PINS, register, req, signIn } from "./helpers";

const raw = (name: string) => mongoose.connection.db!.collection(name);
const NEVER = ["phone", "phoneEnc", "phoneIdx", "contactEnc", "access", "token", "pinHash", "requestId"];
function keysDeep(x: unknown): string[] {
  if (Array.isArray(x)) return x.flatMap(keysDeep);
  if (x && typeof x === "object") return Object.entries(x).flatMap(([k, v]) => [k, ...keysDeep(v)]);
  return [];
}

describe("Jay #3 and #4 against the real database: who sees what, and what is stored", () => {
  test("the phone number and the link token are never stored in readable form", async () => {
    const desk = await signIn("D1", PINS.D1);
    const { orderId, token } = await register(desk, "9876543210");
    const doc = await raw("orders").findOne({ orderId });
    const everything = JSON.stringify(doc);
    expect(everything).not.toContain("9876543210");
    expect(everything).not.toContain("543210");
    expect(everything).not.toContain(token);
    expect(doc!.phoneHint).toBe("+91 ********10");
    const { Order } = await import("@/lib/models");
    const normal = await Order.findOne({ orderId }).lean();
    for (const k of ["phoneEnc", "access"]) expect(normal).not.toHaveProperty(k);
  });

  test("duplicate registrations are still caught, through the encrypted-phone index", async () => {
    const desk = await signIn("D1", PINS.D1);
    await register(desk, "9000000001", ["CBC"]);
    const { POST } = await import("@/app/api/orders/route");
    const res = await POST(req("/api/orders", { cookie: desk, body: { requestId: "dup-check-0001", phone: "9000000001", tests: ["CBC"], delivery: { method: "sms" } } }));
    expect(res.status).toBe(409);
  });

  test("each role's board response contains only what that role is allowed", async () => {
    const desk = await signIn("D1", PINS.D1);
    await register(desk);
    const { GET } = await import("@/app/api/orders/route");
    const views: Record<string, unknown> = {};
    for (const [id, pin] of Object.entries(PINS)) views[id] = await json(await GET(req("/api/orders", { cookie: await signIn(id, pin) })));
    for (const [id, v] of Object.entries(views)) for (const k of NEVER) expect(keysDeep(v), `${id} sees ${k}`).not.toContain(k);
    const deskKeys = keysDeep(views.D1);
    for (const k of ["history", "overdue", "machineDown", "queue", "critical", "refusedScans"]) expect(deskKeys, `desk sees ${k}`).not.toContain(k);
    expect(JSON.stringify(views.C1)).not.toContain("********"); // collector: no phone digits at all
    expect(keysDeep(views.T1)).not.toContain("phoneHint");
    expect(keysDeep(views.T1)).toContain("history");
  });

  test("the audit trail and lab internals are refused to the front desk", async () => {
    const desk = await signIn("D1", PINS.D1);
    const { orderId } = await register(desk);
    const audit = await import("@/app/api/orders/[id]/events/route");
    expect((await audit.GET(req(`/api/orders/${orderId}/events`, { cookie: desk }), ctx({ id: orderId }))).status).toBe(403);
    const lab = await import("@/app/api/lab/route");
    const d = await json(await lab.GET(req("/api/lab", { cookie: desk })));
    expect(d).toHaveProperty("summary");
    expect(d).not.toHaveProperty("lab");
    expect(JSON.stringify(d)).not.toContain("queue");
  });

  test("correcting the phone revokes every earlier link at once", async () => {
    const desk = await signIn("D1", PINS.D1);
    const { orderId, token } = await register(desk);
    const track = await import("@/app/api/track/[token]/route");
    expect((await track.GET(req(`/api/track/${token}`), ctx({ token }))).status).toBe(200);
    const phone = await import("@/app/api/orders/[id]/phone/route");
    const r = await json(await phone.POST(req(`/api/orders/${orderId}/phone`, { cookie: desk, body: { phone: "9123456789" } }), ctx({ id: orderId })));
    expect(r.ok).toBe(true);
    expect((await track.GET(req(`/api/track/${token}`), ctx({ token }))).status).toBe(410);
    const fresh = (r.notice.text as string).match(/\/track\/([A-Za-z0-9_-]+)/)![1];
    expect((await track.GET(req(`/api/track/${fresh}`), ctx({ token: fresh }))).status).toBe(200);
  });

  test("the QR lookup checks the digits on the server and hands out a NEW token that expires in 24 h", async () => {
    const desk = await signIn("D1", PINS.D1);
    const { orderId, token } = await register(desk, "9876543210");
    const find = await import("@/app/api/find/route");
    expect((await find.POST(req("/api/find", { body: { orderId, last4: "0000" } }))).status).toBe(404);
    const d = await json(await find.POST(req("/api/find", { body: { orderId, last4: "3210" } })));
    expect(d.token).toBeTruthy();
    expect(d.token).not.toBe(token);
    const doc = await raw("orders").findOne({ orderId });
    const lookup = doc!.access.find((a: { kind: string }) => a.kind === "lookup");
    expect(Math.round((lookup.exp.getTime() - lookup.createdAt.getTime()) / 3600_000)).toBe(24);
  });
});
