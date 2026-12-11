// Stages a single test moves through. The first three happen to the whole sample
// (one tube is collected and carried to the lab), the rest happen per test.
export const STAGES = ["registered", "collected", "in_lab", "testing", "checking", "done"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  registered: "Registered",
  collected: "Sample collected",
  in_lab: "Reached the lab",
  testing: "Being tested",
  checking: "Being checked",
  done: "Result ready",
};

export type HistoryEntry = { stage: Stage; at: string; note?: string };

export type TestState = {
  code: string;
  stage: Stage;
  repeat: boolean; // a technician asked for a repeat run
  recollect: boolean; // the tube was unusable; the patient must give a fresh sample
  history: HistoryEntry[];
};

export type DeliveryMethod = "whatsapp" | "sms" | "email" | "collect";

export type OrderDTO = {
  sampleId: string;
  trackingToken: string;
  phoneMasked: string;
  delivery: { method: DeliveryMethod; contactMasked: string };
  createdAt: string;
  releasedAt: string | null;
  tests: TestState[];
};

export function stageIndex(s: Stage): number {
  return STAGES.indexOf(s);
}
// Which scan should have recorded this stage. Used to say WHICH scan was missed, not just how many.
export function scanPointFor(stage: Stage, section: string): string {
  switch (stage) {
    case "collected": return "Collection";
    case "in_lab": return "Lab reception";
    case "testing": return `${section} loading`;
    case "checking": return `${section} results out`;
    default: return STAGE_LABEL[stage];
  }
}