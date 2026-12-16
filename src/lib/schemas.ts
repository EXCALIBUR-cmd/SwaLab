import { z } from "zod";
import { CATALOG, SECTIONS } from "./catalog";
import { TUBE_PROBLEMS } from "./catalog";

// The API contract: every request body and query string is checked against one of these before
// any handler logic runs. Unknown fields are rejected (strict), sizes are bounded.

const id = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "must be 8-64 letters, digits, - or _");
const code = z.string().trim().toUpperCase().regex(/^LAB-\d{6}-\d{4}(-[A-Z]+\d*)?$/, "must be an order number or tube barcode");
const isoTime = z.string().datetime({ offset: true }).or(z.string().datetime());
const testCode = z.enum(CATALOG.map((t) => t.code) as [string, ...string[]]);
const section = z.enum(SECTIONS as unknown as [string, ...string[]]);
const reason = z.string().trim().min(1).max(200);
const phone10 = z.string().transform((s) => s.replace(/\D/g, "")).pipe(z.string().length(10, "must be a 10-digit mobile number"));

export const LoginBody = z.strictObject({ staffId: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,8}$/), pin: z.string().regex(/^\d{4,8}$/) });

export const RegisterBody = z.strictObject({
  requestId: id,
  phone: phone10,
  tests: z.array(testCode).min(1).max(CATALOG.length).transform((t) => [...new Set(t)]),
  delivery: z.discriminatedUnion("method", [
    z.strictObject({ method: z.literal("whatsapp"), contact: z.string().optional() }),
    z.strictObject({ method: z.literal("sms"), contact: z.string().optional() }),
    z.strictObject({ method: z.literal("collect"), contact: z.string().optional() }),
    z.strictObject({ method: z.literal("email"), contact: z.string().trim().email("enter a valid email").max(120) }),
  ]),
  confirmDuplicate: z.boolean().optional(),
});

const eventBase = { eventId: id, staffId: z.string().max(8).optional(), deviceTime: isoTime };
const tubeEvent = (type: string) => z.strictObject({ ...eventBase, type: z.literal(type), barcode: code });
const testEvent = (type: string, extra: Record<string, z.ZodType> = {}) =>
  z.strictObject({ ...eventBase, type: z.literal(type), orderId: code, testCode, basedOnVersion: z.number().int().min(0), ...extra });

export const EventBody = z.discriminatedUnion("type", [
  z.strictObject({ ...eventBase, type: z.literal("collect"), barcode: code, last4: z.string().regex(/^\d{4}$/) }),
  tubeEvent("receive"),
  z.strictObject({ ...eventBase, type: z.literal("load"), barcode: code, section }),
  z.strictObject({ ...eventBase, type: z.literal("result_out"), barcode: code, section }),
  z.strictObject({ ...eventBase, type: z.literal("flag"), barcode: code, reason: z.enum([...TUBE_PROBLEMS] as [string, ...string[]]).or(reason) }),
  tubeEvent("clear_flag"),
  z.strictObject({ ...eventBase, type: z.literal("reject"), barcode: code, reason }),
  testEvent("verify"),
  testEvent("repeat", { reason: reason.optional() }),
  testEvent("send_back", { reason: reason.optional() }),
  testEvent("authorise", { pin: z.string().regex(/^\d{4,8}$/) }),
  testEvent("release", { pin: z.string().regex(/^\d{4,8}$/) }),
  testEvent("amend", { reason, pin: z.string().regex(/^\d{4,8}$/) }),
  testEvent("critical", { reason }),
  testEvent("critical_called", { reason }),
]);

export const PhoneBody = z.strictObject({ phone: phone10, reason: reason.optional() });
export const FindBody = z.strictObject({ orderId: z.string().trim().toUpperCase().max(32), last4: z.string().regex(/^\d{4}$/) });
export const StaffBody = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("set_active"), staffId: z.string().max(8), active: z.boolean() }),
  z.strictObject({ action: z.literal("revoke_session"), pid: z.string().max(20) }),
  z.strictObject({ action: z.literal("revoke_all"), staffId: z.string().max(8) }),
]);
export const LabBody = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("down"), section, until: isoTime, reason }),
  z.strictObject({ action: z.literal("cancel_run"), section, runAt: isoTime, reason }),
  z.strictObject({ action: z.literal("close_day"), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason }),
  z.strictObject({ action: z.literal("end"), id: z.string().max(64) }),
]);

// Lists are always paginated: at most `limit` items, and a cursor for the next page.
export const BoardQuery = z.strictObject({
  view: z.enum(["open", "recent"]).default("open"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
  since: isoTime.optional(), // only orders changed after this time (incremental refresh)
});
export const PageQuery = z.strictObject({ limit: z.coerce.number().int().min(1).max(200).default(100), cursor: z.string().max(200).optional() });
