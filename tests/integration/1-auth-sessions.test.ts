import { describe, expect, test } from "vitest";
import mongoose from "mongoose";
import { ctx, eventId, json, PINS, req, signIn } from "./helpers";

const raw = (name: string) => mongoose.connection.db!.collection(name);

describe("Jay #1 and #2 against the real database: PINs and sessions", () => {
  test("PIN hashes are salted, peppered scrypt, and never returned by default queries", async () => {
    await signIn("T1", PINS.T1); // seeds demo staff
    const { Staff } = await import("@/lib/models");
    const normal = await Staff.findById("T1").lean();
    expect(normal).not.toHaveProperty("pinHash");
    const rows = await raw("staffs").find({}).toArray();
    const hashes = rows.map((r) => r.pinHash as string);
    expect(hashes.every((h) => h.startsWith("scrypt$v1$15$8$1$"))).toBe(true);
    expect(new Set(hashes.map((h) => h.split("$")[5])).size).toBe(rows.length); // every salt different
  });

  test("the cookie is an opaque token; only its keyed hash is stored, with server-side expiry", async () => {
    const { POST } = await import("@/app/api/auth/login/route");
    const res = await POST(req("/api/auth/login", { body: { staffId: "D1", pin: PINS.D1 } }));
    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    const token = setCookie.split(";")[0].split("=")[1];
    const sessions = await raw("sessions").find({}).toArray();
    expect(sessions).toHaveLength(1);
    expect(JSON.stringify(sessions)).not.toContain(token);
    expect(sessions[0].device).toBe("shared");
    expect(sessions[0].idleExpiresAt.getTime() - sessions[0].createdAt.getTime()).toBe(15 * 60_000);
  });

  test("wrong PINs are refused, and the 6th wrong try is locked out", async () => {
    const { POST } = await import("@/app/api/auth/login/route");
    await signIn("D1", PINS.D1);
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await POST(req("/api/auth/login", { body: { staffId: "R1", pin: "0000" } }))).status);
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);
    expect((await POST(req("/api/auth/login", { body: { staffId: "R1", pin: PINS.R1 } }))).status).toBe(429); // locked even with the right PIN
  });

  test("the server ends an idle session: after 15 idle minutes the same cookie gets 401", async () => {
    const cookie = await signIn("D1", PINS.D1);
    const { GET } = await import("@/app/api/auth/me/route");
    expect((await GET(req("/api/auth/me", { cookie }))).status).toBe(200);
    await raw("sessions").updateMany({}, { $set: { idleExpiresAt: new Date(Date.now() - 1000) } });
    expect((await GET(req("/api/auth/me", { cookie }))).status).toBe(401);
  });

  test("automatic refreshes don't count as activity; real requests do", async () => {
    const cookie = await signIn("T1", PINS.T1);
    const old = new Date(Date.now() - 5 * 60_000);
    await raw("sessions").updateMany({}, { $set: { lastSeenAt: old, idleExpiresAt: new Date(old.getTime() + 15 * 60_000) } });
    const before = (await raw("sessions").findOne({}))!.idleExpiresAt.getTime();
    const { GET } = await import("@/app/api/orders/route");
    await GET(req("/api/orders", { cookie, headers: { "x-background": "1" } }));
    expect((await raw("sessions").findOne({}))!.idleExpiresAt.getTime()).toBe(before);
    await GET(req("/api/orders", { cookie }));
    expect((await raw("sessions").findOne({}))!.idleExpiresAt.getTime()).toBeGreaterThan(before);
  });

  test("signing out ends the session on the server: the old cookie stops working", async () => {
    const cookie = await signIn("D1", PINS.D1);
    const { POST } = await import("@/app/api/auth/logout/route");
    await POST(req("/api/auth/logout", { cookie, body: {} }));
    const { GET } = await import("@/app/api/auth/me/route");
    expect((await GET(req("/api/auth/me", { cookie }))).status).toBe(401);
  });

  test("the owner can end one device's session, or switch an account off (all sessions end)", async () => {
    const owner = await signIn("O1", PINS.O1);
    const t1a = await signIn("T1", PINS.T1);
    const t1b = await signIn("T1", PINS.T1);
    const staff = await import("@/app/api/staff/route");
    const list = await json(await staff.GET(req("/api/staff", { cookie: owner })));
    const sessions = list.staff.find((s: { staffId: string }) => s.staffId === "T1").sessions;
    expect(sessions).toHaveLength(2);
    expect(JSON.stringify(list)).not.toMatch(/"_id"|tokenHash/);
    await staff.POST(req("/api/staff", { cookie: owner, body: { action: "revoke_session", pid: sessions[0].pid } }));
    const { GET } = await import("@/app/api/auth/me/route");
    const alive = [(await GET(req("/api/auth/me", { cookie: t1a }))).status, (await GET(req("/api/auth/me", { cookie: t1b }))).status].sort();
    expect(alive).toEqual([200, 401]);
    await staff.POST(req("/api/staff", { cookie: owner, body: { action: "set_active", staffId: "T1", active: false } }));
    expect((await GET(req("/api/auth/me", { cookie: t1a }))).status).toBe(401);
    expect((await GET(req("/api/auth/me", { cookie: t1b }))).status).toBe(401);
    expect(await raw("sessions").countDocuments({ staffId: "T1", revokedAt: null })).toBe(0);
  });

  test("a change requested from another website is refused", async () => {
    const cookie = await signIn("T1", PINS.T1);
    const { POST } = await import("@/app/api/events/route");
    const res = await POST(req("/api/events", { cookie, headers: { origin: "https://evil.example" }, body: { eventId: eventId(), type: "receive", barcode: "LAB-261217-0001-EDTA", deviceTime: new Date().toISOString() } }));
    expect(res.status).toBe(403);
    void ctx;
  });
});
