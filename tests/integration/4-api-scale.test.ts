import { describe, expect, test } from "vitest";
import mongoose from "mongoose";
import { ctx, json, PINS, register, req, signIn } from "./helpers";

const raw = (name: string) => mongoose.connection.db!.collection(name);

describe("Jay #5 against the real database: contracts, paging, background work", () => {
  test("every request is validated: wrong types, unknown fields and oversized bodies are refused", async () => {
    const tech = await signIn("T1", PINS.T1);
    const { POST } = await import("@/app/api/events/route");
    const bad = await POST(req("/api/events", { cookie: tech, body: { eventId: "abcdefgh1", type: "receive", barcode: 42, deviceTime: "now" } }));
    expect(bad.status).toBe(400);
    expect((await json(bad)).problems.length).toBeGreaterThan(0);
    const extra = await POST(req("/api/events", { cookie: tech, body: { eventId: "abcdefgh2", type: "receive", barcode: "LAB-261217-0001-EDTA", deviceTime: new Date().toISOString(), admin: true } }));
    expect(extra.status).toBe(400);
    const huge = await POST(req("/api/events", { cookie: tech, rawBody: JSON.stringify({ x: "a".repeat(40_000) }) }));
    expect(huge.status).toBe(413);
  });

  test("the board is paged by cursor: every open order exactly once, oldest first", async () => {
    const desk = await signIn("D1", PINS.D1);
    const ids: string[] = [];
    for (let i = 0; i < 60; i++) ids.push((await register(desk, `90000${String(i).padStart(5, "0")}`, ["CBC"])).orderId);
    const { GET } = await import("@/app/api/orders/route");
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const d = await json(await GET(req(`/api/orders?view=open&limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { cookie: desk })));
      seen.push(...d.orders.map((o: { orderId: string }) => o.orderId));
      cursor = d.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual(ids);
  });

  test("incremental refresh returns only orders changed since the last one", async () => {
    const desk = await signIn("D1", PINS.D1);
    const tech = await signIn("T1", PINS.T1);
    const a = await register(desk, "9000000011", ["CBC"]);
    await register(desk, "9000000012", ["CBC"]);
    const { GET } = await import("@/app/api/orders/route");
    const first = await json(await GET(req("/api/orders", { cookie: tech })));
    await new Promise((r) => setTimeout(r, 20));
    const { POST } = await import("@/app/api/events/route");
    await POST(req("/api/events", { cookie: tech, body: { eventId: "since-check-1", type: "receive", barcode: `${a.orderId}-EDTA`, deviceTime: new Date().toISOString() } }));
    const d = await json(await GET(req(`/api/orders?since=${encodeURIComponent(first.serverTime)}`, { cookie: tech })));
    expect(d.orders.map((o: { orderId: string }) => o.orderId)).toEqual([a.orderId]);
  });

  test("an unchanged patient page costs a 304 with no body", async () => {
    const desk = await signIn("D1", PINS.D1);
    const { token } = await register(desk);
    const track = await import("@/app/api/track/[token]/route");
    const first = await track.GET(req(`/api/track/${token}`), ctx({ token }));
    const etag = first.headers.get("etag")!;
    const second = await track.GET(req(`/api/track/${token}`, { headers: { "if-none-match": etag } }), ctx({ token }));
    expect(second.status).toBe(304);
    expect(await second.text()).toBe("");
  });

  test("a lab-wide change is queued as a job, recalculated in the background, and runs exactly once", async () => {
    const desk = await signIn("D1", PINS.D1);
    const tech = await signIn("T1", PINS.T1);
    for (let i = 0; i < 5; i++) await register(desk, `91000${String(i).padStart(5, "0")}`, ["CBC"]);
    const lab = await import("@/app/api/lab/route");
    const until = new Date(Date.now() + 30 * 3600_000).toISOString(); // far enough to move every estimate, at any time of day
    const r = await json(await lab.POST(req("/api/lab", { cookie: tech, body: { action: "down", section: "Haematology", until, reason: "service visit" } })));
    expect(r.ok).toBe(true);
    expect(await raw("jobs").countDocuments({ type: "refresh_windows", status: "queued" })).toBe(1);
    const { claimNext, drainJobs } = await import("@/lib/jobs");
    await import("@/lib/labStatus");
    const [a, b] = await Promise.all([claimNext(), claimNext()]); // two servers racing for the same job
    expect([a, b].filter(Boolean)).toHaveLength(1);
    await raw("jobs").updateMany({}, { $set: { status: "queued", lockedUntil: null } });
    await drainJobs();
    const job = await raw("jobs").findOne({ type: "refresh_windows" });
    expect(job!.status).toBe("done");
    expect(job!.result.checked).toBe(5);
    expect(job!.result.moved).toBe(5); // every open CBC now waits for the repair
  });

  test("every query the board makes uses an index (no collection scans)", async () => {
    const desk = await signIn("D1", PINS.D1);
    await register(desk);
    const { Order } = await import("@/lib/models");
    const plans = [
      await Order.find({ releasedAt: null }).sort({ createdAt: 1, _id: 1 }).limit(51).explain("queryPlanner"),
      await Order.find({ updatedAt: { $gt: new Date(0) } }).sort({ updatedAt: 1 }).limit(201).explain("queryPlanner"),
      await Order.find({ "access.h": "x" }).explain("queryPlanner"),
    ];
    for (const p of plans) expect(JSON.stringify(p)).not.toContain('"COLLSCAN"');
  });
});
