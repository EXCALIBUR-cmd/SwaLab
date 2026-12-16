import type { Role } from "./stages";

// What each role may do, as named capabilities rather than scattered role lists. The server
// checks these on every request; the screens only use them to decide what to show.
export type Capability =
  | "orders:register"
  | "orders:board" // see orders, in the shape allowed for the role (see views.ts)
  | "orders:phone"
  | "orders:audit"
  | "orders:patient_preview"
  | "lab:details" // queues, run times, analyser status
  | "lab:report" // report an analyser down / cancel a run
  | "lab:close_day"
  | "staff:manage";

export const CAPABILITIES: Record<Role, readonly Capability[]> = {
  desk: ["orders:register", "orders:board", "orders:phone", "orders:patient_preview"],
  collector: ["orders:board"],
  technician: ["orders:board", "orders:audit", "lab:details", "lab:report"],
  doctor: ["orders:board", "orders:audit", "lab:details"],
  owner: ["orders:register", "orders:board", "orders:phone", "orders:audit", "orders:patient_preview", "lab:details", "lab:report", "lab:close_day", "staff:manage"],
};

export const can = (role: Role, c: Capability) => CAPABILITIES[role].includes(c);

// Lab actions (scans and sign-offs) by role live next to the workflow rules: PERMISSIONS in
// workflow.ts, checked inside applyEvent for every event.
