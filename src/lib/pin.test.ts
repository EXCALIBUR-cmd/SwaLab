import { expect, test } from "vitest";
import { hashPin, needsPin, pinMatches } from "./pin";
import { idleSignOut } from "./session";

test("27. approving, sending and correcting need the PIN again; ordinary scans don't", () => {
  expect(["authorise", "release", "amend"].every(needsPin)).toBe(true);
  expect(["collect", "receive", "load", "result_out", "verify", "flag"].some(needsPin)).toBe(false);
});

test("27. a PIN only matches its own staff ID", () => {
  const doctorHash = hashPin("R1", "4444");
  expect(pinMatches("R1", "4444", doctorHash)).toBe(true);
  expect(pinMatches("R1", "4445", doctorHash)).toBe(false);
  expect(pinMatches("T1", "4444", doctorHash)).toBe(false); // same digits, different person
});

test("27. shared lab PCs sign out when idle; collection phones (often offline) don't", () => {
  expect(idleSignOut("doctor")).toBe(true);
  expect(idleSignOut("desk")).toBe(true);
  expect(idleSignOut("collector")).toBe(false);
});
