// MOCKED DATA: a small test menu with made-up but realistic timings.
// Not taken from any real lab. Times are in minutes; batch times are lab-local (IST).

export type Section = "Haematology" | "Biochemistry" | "Hormones" | "Microbiology";

// The physical container a test needs. Tests that share a container type share one tube,
// so a health package of blood + urine gets one barcode per container, not one per order.
export type Container = "EDTA" | "Serum" | "Urine";
// Short code printed at the end of each tube's barcode. Lab staff recognise it at a glance (which
// tube, which bench); it says nothing about which tests were ordered, so the label leaks nothing.
export const CONTAINER_CODE: Record<Container, string> = { EDTA: "EDTA", Serum: "SST", Urine: "URN" };

export const CONTAINER_LABEL: Record<Container, string> = {
  EDTA: "EDTA tube (purple cap)",
  Serum: "Serum tube (yellow cap)",
  Urine: "Urine container",
};

export type CatalogTest = {
  code: string;
  name: string; // shown to staff
  patientName: string; // plain words shown to patients
  section: Section;
  container: Container;
  mode: "continuous" | "batch";
  runMinutes: number; // time on the analyser / incubation
  batchTimes?: string[]; // "HH:MM" lab-local, only for batch tests
  doctorReview: boolean; // needs a doctor to look before release
};

export const CATALOG: CatalogTest[] = [
  { code: "CBC", name: "Complete Blood Count (CBC)", patientName: "Blood count", section: "Haematology", container: "EDTA", mode: "continuous", runMinutes: 60, doctorReview: false },
  { code: "LIPID", name: "Lipid Profile", patientName: "Cholesterol (lipid) test", section: "Biochemistry", container: "Serum", mode: "continuous", runMinutes: 120, doctorReview: false },
  { code: "TSH", name: "Thyroid Profile (T3, T4, TSH)", patientName: "Thyroid test", section: "Hormones", container: "Serum", mode: "batch", runMinutes: 120, batchTimes: ["14:00", "20:00"], doctorReview: false },
  { code: "HBA1C", name: "HbA1c", patientName: "3-month sugar (HbA1c)", section: "Biochemistry", container: "EDTA", mode: "batch", runMinutes: 90, batchTimes: ["11:00"], doctorReview: false },
  { code: "URINE_CS", name: "Urine Culture & Sensitivity", patientName: "Urine infection test (culture)", section: "Microbiology", container: "Urine", mode: "continuous", runMinutes: 48 * 60, doctorReview: true },
];

export const SECTIONS: Section[] = ["Haematology", "Biochemistry", "Hormones", "Microbiology"];

export function getTest(code: string): CatalogTest {
  const t = CATALOG.find((c) => c.code === code);
  if (!t) throw new Error(`Unknown test ${code}`);
  return t;
}

// Lab policy. Partial release: a finished, authorised test can be sent before the rest of the order.
export const LAB_POLICY = { partialRelease: true, linkDaysAfterRelease: 30 };

// Fixed assumptions used by the estimate (also mocked, documented in the README).
export const ASSUME = {
  collectMinutes: 15, // registered -> sample taken at the counter
  toLabMinutes: 45, // collected -> received at the lab bench
  queueMinutes: 30, // received -> loaded on a continuous analyser
  checkMinutes: 30, // result out -> technician check done
  authoriseMinutes: 30, // routine doctor sign-off of a verified result
  doctorMinutes: 60, // longer review for tests flagged doctorReview (e.g. cultures)
  releaseMinutes: 30, // all checks done -> report released
  hours: { weekday: ["07:00", "21:00"], sunday: ["07:00", "13:00"] } as const,
  // The pathologist is in for fewer hours than the rest of the staff; approvals wait for them.
  doctorHours: { weekday: ["09:00", "19:00"], sunday: ["09:00", "12:00"] } as const,
};

// How many tubes per hour each continuous section's analyser gets through (mocked). Used to turn
// "how many tubes are waiting" into a queue time; batch sections run everything at set times.
export const SECTION_CAPACITY_PER_HOUR: Record<Section, number> = { Haematology: 40, Biochemistry: 30, Hormones: 0, Microbiology: 20 };

/** Reasons a tube can be flagged or declared unusable (the picker on the problem-tube station). */
export const TUBE_PROBLEMS = ["Clotted", "Haemolysed", "Leaked", "Wrong tube type", "Too warm or too late in transit", "Not enough sample", "Label damaged"];
