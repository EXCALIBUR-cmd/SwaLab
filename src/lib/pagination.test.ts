import { expect, test } from "vitest";
import { backoffMs } from "./jobs";
import { decodeCursor, encodeCursor } from "./pagination";

test("Jay #5: page cursors round-trip, and anything malformed is rejected (no injection into queries)", () => {
  const c = { t: "2026-12-17T04:00:00.000Z", id: "65f0c0ffee0000000000abcd" };
  expect(decodeCursor(encodeCursor(c))).toEqual(c);
  expect(decodeCursor("not-a-cursor")).toBeNull();
  expect(decodeCursor(Buffer.from(JSON.stringify(["2026-12-17T04:00:00Z", { $gt: "" }])).toString("base64url"))).toBeNull();
  expect(decodeCursor(Buffer.from(JSON.stringify(["yesterday", "65f0c0ffee0000000000abcd"])).toString("base64url"))).toBeNull();
  expect(decodeCursor(Buffer.from(JSON.stringify(["2026-12-17T04:00:00Z", "not-an-object-id"])).toString("base64url"))).toBeNull();
});

test("Jay #5: failed background jobs retry with growing delays, capped at 15 minutes", () => {
  expect([1, 2, 3, 4].map(backoffMs)).toEqual([20_000, 40_000, 80_000, 160_000]);
  expect(backoffMs(20)).toBe(15 * 60_000);
});
