import { formatIST } from "./time";
import type { DeliveryMethod } from "./stages";

// MOCKED: nothing is actually sent. These are the texts a WhatsApp/SMS gateway would deliver.
// Test names (in plain words) let families sharing one phone number tell messages apart,
// without putting a patient's name in the message.
// WhatsApp gets a short, scannable layout; SMS stays compact because long SMS split into parts.
export function registrationMessage(p: {
  channel: "WhatsApp" | "SMS";
  sampleId: string;
  testNames: string[];
  slowNote: string; // e.g. "Urine infection test (culture) takes about 2 days." or ""
  link: string;
  eta: string;
}) {
  if (p.channel === "SMS") {
    return `SwaLab: ${p.sampleId} registered (${p.testNames.join(", ")}). Report by ${formatIST(p.eta)}. Track: ${p.link}`;
  }
  return [
    `*SwaLab: sample registered*`,
    ``,
    `Sample ID: ${p.sampleId}`,
    `Tests: ${p.testNames.join(", ")}`,
    `Report expected: *${formatIST(p.eta)}*`,
    ...(p.slowNote ? [p.slowNote] : []),
    ``,
    `Track progress anytime:`,
    p.link,
    ``,
    `Lost this message? Scan the QR at the lab and enter your sample ID and the last 4 digits of this number.`,
  ].join("\n");
}

export function releaseMessage(method: DeliveryMethod, contactMasked: string, sampleId: string) {
  switch (method) {
    case "whatsapp":
      return `Your report for ${sampleId} has been sent on WhatsApp to ${contactMasked}.`;
    case "sms":
      return `Your report for ${sampleId} is ready. A download link has been sent by SMS to ${contactMasked}.`;
    case "email":
      return `Your report for ${sampleId} has been sent to ${contactMasked}.`;
    case "collect":
      return `Your report for ${sampleId} is ready. Please collect it at the lab counter (8 AM to 8 PM) with your sample ID.`;
  }
}
