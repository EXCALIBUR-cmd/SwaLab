import type { Container } from "./catalog";

// A test's life, in order. The first three steps follow its tube; the rest are per test.
// "Result ready", "verified", "authorised" and "released" are deliberately separate states:
// a finished machine run is not a checked result, a checked result is not a doctor-approved
// one, and an approved one is not yet in the patient's hands.
export const STAGES = [
  "registered",
  "collected",
  "in_lab",
  "testing",
  "result_ready",
  "verified",
  "authorised",
  "released",
] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  registered: "Registered",
  collected: "Sample collected",
  in_lab: "Reached the lab",
  testing: "Being tested",
  result_ready: "Result out, checking",
  verified: "Checked, awaiting doctor",
  authorised: "Approved by doctor",
  released: "Sent to patient",
};

export function stageIndex(s: Stage): number {
  return STAGES.indexOf(s);
}

export type Role = "desk" | "collector" | "technician" | "doctor" | "owner";
export type Actor = { staffId: string; name: string; role: Role };

export type HistoryEntry = { stage: Stage; at: string; note?: string; by?: string };

export type SampleStatus = "registered" | "collected" | "received" | "flagged" | "rejected";

// One physical container with its own barcode. A replacement tube is a NEW sample that
// points back at the one it replaces; the old record is never edited away.
export type SampleState = {
  barcode: string; // e.g. LAB-261215-0003-EDTA, replacement LAB-261215-0003-EDTA2
  container: Container;
  status: SampleStatus;
  statusBeforeFlag?: SampleStatus;
  identityPending?: boolean; // reached the lab without a collection scan: whose sample it is was never checked
  replaces?: string;
  replacedBy?: string;
  flag?: { reason: string; by: string; at: string };
  rejection?: { reason: string; by: string; at: string };
};

export type TestState = {
  code: string;
  barcode: string; // the tube this test currently runs on
  stage: Stage;
  repeat: boolean; // a technician asked for a repeat run
  recollect: boolean; // waiting for a fresh sample
  resultVersion: number; // 0 until the first result; +1 for every new or corrected result
  verifiedVersion: number | null; // which result version the technician checked
  authorisedVersion: number | null; // which result version the doctor approved
  releasedVersion: number | null; // which result version was sent to the patient
  // A dangerously abnormal ("critical") result: must be phoned through before the report is sent.
  critical?: { version: number; reason: string; by: string; at: string; calledAt?: string; calledBy?: string; calledWho?: string };
  history: HistoryEntry[];
};

export type DeliveryMethod = "whatsapp" | "sms" | "email" | "collect";

export type OrderState = {
  orderId: string; // LAB-261215-0003
  createdAt: string;
  releasedAt: string | null; // set when every test has been released
  samples: SampleState[];
  tests: TestState[];
};

// What the server works with after reading an order. Contact details stay encrypted in the
// database and never appear here; staff see at most a 2-digit phone hint.
export type OrderDTO = OrderState & {
  phoneHint: string;
  delivery: { method: DeliveryMethod };
  promise: { from: string; to: string; changes: number } | null;
};

// Which scan should have recorded this stage. Used to say WHICH scan was missed.
export function scanPointFor(stage: Stage, section: string): string {
  switch (stage) {
    case "collected":
      return "Collection";
    case "in_lab":
      return "Lab reception";
    case "testing":
      return `${section} loading`;
    case "result_ready":
      return `${section} results out`;
    default:
      return STAGE_LABEL[stage];
  }
}
