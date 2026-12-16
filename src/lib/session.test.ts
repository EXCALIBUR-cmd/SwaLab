import { describe, expect, test } from "vitest";
import { deviceFor, POLICY, sameOrigin, sessionStatus, touched } from "./session";

const t = (min: number) => new Date(Date.UTC(2026, 11, 17, 4, 0) + min * 60_000);
const s = { lastSeenAt: t(0), idleExpiresAt: t(15), absoluteExpiresAt: t(12 * 60), revokedAt: null };

describe("Jay #2: sessions are decided by the server", () => {
  test("active, then idle after 15 minutes without activity (shared lab PC)", () => {
    expect(sessionStatus(s, t(14))).toBe("active");
    expect(sessionStatus(s, t(15))).toBe("idle");
  });

  test("activity extends the idle limit, but never past the absolute limit", () => {
    expect(touched(s, "shared", t(10))).toEqual(t(25));
    const late = { ...s, lastSeenAt: t(12 * 60 - 10), idleExpiresAt: t(12 * 60 - 5) };
    expect(touched(late, "shared", t(12 * 60 - 8))).toEqual(t(12 * 60));
    expect(sessionStatus({ ...s, idleExpiresAt: t(13 * 60) }, t(12 * 60))).toBe("expired");
  });

  test("a revoked session is refused immediately, whatever its times", () => {
    expect(sessionStatus({ ...s, revokedAt: t(1) }, t(2))).toBe("revoked");
  });

  test("requests within a minute don't rewrite the session (no write per request)", () => {
    expect(touched(s, "shared", t(0.5))).toBeNull();
  });

  test("device policies: lab PCs 15 min idle; personal collection phones longer; both 12 h max", () => {
    expect(deviceFor("desk")).toBe("shared");
    expect(deviceFor("doctor")).toBe("shared");
    expect(deviceFor("collector")).toBe("personal");
    expect(POLICY.shared.idleMinutes).toBe(15);
    expect(POLICY.personal.idleMinutes).toBeGreaterThan(15);
    expect(POLICY.shared.absoluteHours).toBe(12);
    expect(POLICY.personal.absoluteHours).toBe(12);
  });

  test("changes from another site are refused", () => {
    const req = (origin: string | null) =>
      new Request("https://swa-lab.vercel.app/api/events", { method: "POST", headers: origin ? { origin } : {} });
    expect(sameOrigin(req("https://swa-lab.vercel.app"))).toBe(true);
    expect(sameOrigin(req("https://evil.example"))).toBe(false);
    expect(sameOrigin(new Request("https://swa-lab.vercel.app/api/orders"))).toBe(true); // GET
  });
});
