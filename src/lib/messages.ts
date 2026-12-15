import { formatWindow } from "./time";

// MOCKED: nothing is actually sent. These are the texts a WhatsApp/SMS gateway would deliver.
// Test names (in plain words) let families sharing one phone number tell messages apart,
// without putting a patient's name in the message.
// WhatsApp gets a short, scannable layout; SMS stays compact because long SMS split into parts.
export function registrationMessage(p: {
  channel: "WhatsApp" | "SMS";
  orderId: string;
  testNames: string[];
  slowNote: string; // e.g. "Urine infection test (culture) takes about 2 days." or ""
  link: string;
  window: { from: string; to: string };
}) {
  if (p.channel === "SMS") {
    return `SwaLab: ${p.orderId} registered (${p.testNames.join(", ")}). Report expected ${formatWindow(p.window)}. Track: ${p.link}`;
  }
  return [
    `*SwaLab: sample registered*`,
    ``,
    `Order: ${p.orderId}`,
    `Tests: ${p.testNames.join(", ")}`,
    `Report expected: *${formatWindow(p.window)}*`,
    ...(p.slowNote ? [p.slowNote] : []),
    ``,
    `Track progress anytime:`,
    p.link,
    ``,
    `Lost this message? Scan the QR at the lab and enter your order number and the last 4 digits of this number.`,
  ].join("\n");
}

/** Sent when a phone number is corrected: the old link stops working at once. */
export function correctedLinkMessage(orderId: string, link: string) {
  return `SwaLab: the contact number for ${orderId} was corrected. Your tracking link: ${link} (any earlier link no longer works).`;
}
