import { scryptSync, timingSafeEqual } from "node:crypto";

export function hashPin(staffId: string, pin: string): string {
  return scryptSync(pin, `swalab:${staffId}`, 32).toString("hex");
}

export function pinMatches(staffId: string, pin: string, pinHash: string): boolean {
  const a = Buffer.from(hashPin(staffId, pin), "hex");
  const b = Buffer.from(pinHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// Sign-offs that change what a patient receives need the person's PIN again at that moment, so
// an open session on a shared lab PC can't be used to approve or send in someone else's name.
export const PIN_ACTIONS = ["authorise", "release", "amend"] as const;
export const needsPin = (type: string) => (PIN_ACTIONS as readonly string[]).includes(type);
