import type { Section } from "./catalog";

/**
 * What is happening in the lab right now, beyond a single order. Estimates take it into account,
 * so one switch (e.g. "Haematology analyser down until 1 PM") moves every affected estimate.
 */
export type LabConditions = {
  queue: Partial<Record<Section, number>>; // tubes received and not yet loaded, per section
  down: Partial<Record<Section, { until: string; reason: string }>>; // analyser out of action, expected back at `until`
  cancelledRuns: string[]; // "<Section>@<ISO time of the run>"
  closedDays: string[]; // "2026-12-25": lab closed all day (festival or holiday)
};

export const NORMAL_LAB: LabConditions = { queue: {}, down: {}, cancelledRuns: [], closedDays: [] };

export const runKey = (section: Section, at: Date) => `${section}@${at.toISOString()}`;
