import type { Role } from "./stages";

// Shared lab PCs sign out after this long without activity. Collection phones are personal and
// often offline (signing back in needs a connection), so they are left signed in.
// (Kept apart from pin.ts, which uses Node's crypto and must never reach the browser.)
export const IDLE_MINUTES = 15;
export const idleSignOut = (role: Role) => role !== "collector";
