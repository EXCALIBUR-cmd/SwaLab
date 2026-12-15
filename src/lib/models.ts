import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { STAGES } from "./stages";

// During development, hot reload keeps the previously built model (with its OLD schema)
// in memory, so new fields are silently dropped. Throw the old ones away so edits apply.
if (process.env.NODE_ENV !== "production") mongoose.deleteModel(/^(Order|Counter|LabEvent|Staff|Attempt|LabNotice)$/);

const by = { reason: String, by: String, at: Date };

const HistorySchema = new Schema(
  { stage: { type: String, enum: STAGES, required: true }, at: { type: Date, required: true }, note: String, by: String },
  { _id: false }
);

const SampleSchema = new Schema(
  {
    barcode: { type: String, required: true },
    container: { type: String, enum: ["EDTA", "Serum", "Urine"], required: true },
    status: { type: String, enum: ["registered", "collected", "received", "flagged", "rejected"], default: "registered" },
    statusBeforeFlag: String,
    identityPending: { type: Boolean, default: undefined },
    replaces: String,
    replacedBy: String,
    flag: { type: by, default: undefined },
    rejection: { type: by, default: undefined },
  },
  { _id: false }
);

const TestSchema = new Schema(
  {
    code: { type: String, required: true },
    barcode: { type: String, required: true },
    stage: { type: String, enum: STAGES, default: "registered" },
    repeat: { type: Boolean, default: false },
    recollect: { type: Boolean, default: false },
    resultVersion: { type: Number, default: 0 },
    verifiedVersion: { type: Number, default: null },
    authorisedVersion: { type: Number, default: null },
    releasedVersion: { type: Number, default: null },
    critical: {
      type: { version: Number, reason: String, by: String, at: Date, calledAt: Date, calledBy: String, calledWho: String },
      default: undefined,
    },
    history: { type: [HistorySchema], default: [] },
  },
  { _id: false }
);

const OrderSchema = new Schema(
  {
    orderId: { type: String, required: true, unique: true },
    // Set by the desk screen once per form: a double click or a retried request can't make two orders.
    requestId: { type: String, unique: true, sparse: true }, // LAB-261215-0003; tubes add -A, -B ...
    trackingToken: { type: String, required: true, unique: true }, // secret part of the patient link
    revokedTokens: { type: [String], default: [], index: true }, // old links after a phone correction
    tokenExpiresAt: { type: Date, default: null }, // set when the whole order is released
    phone: { type: String, required: true }, // MOCKED numbers only
    delivery: {
      method: { type: String, enum: ["whatsapp", "sms", "email", "collect"], required: true },
      contact: { type: String, default: "" },
    },
    samples: { type: [SampleSchema], required: true },
    tests: { type: [TestSchema], required: true },
    releasedAt: { type: Date, default: null },
    promise: { type: { from: Date, to: Date, changes: Number }, default: null }, // the window the patient sees
  },
  { timestamps: true }
);

export type OrderDoc = InferSchemaType<typeof OrderSchema> & { createdAt: Date };
export const Order: Model<OrderDoc> = (mongoose.models.Order as Model<OrderDoc>) || mongoose.model<OrderDoc>("Order", OrderSchema);

// Append-only log of everything staff did, accepted or refused. The _id is the event id the
// device generated, so a retried request can never be applied twice.
const LabEventSchema = new Schema(
  {
    _id: { type: String, required: true },
    orderId: { type: String, required: true, index: true },
    type: { type: String, required: true },
    barcode: String,
    testCode: String,
    section: String,
    reason: String,
    actor: { staffId: String, name: String, role: String },
    deviceTime: Date,
    serverTime: { type: Date, required: true },
    outcome: { ok: Boolean, changed: Boolean, message: String },
  },
  { versionKey: false }
);
export type LabEventDoc = InferSchemaType<typeof LabEventSchema>;
export const LabEvent: Model<LabEventDoc> = (mongoose.models.LabEvent as Model<LabEventDoc>) || mongoose.model<LabEventDoc>("LabEvent", LabEventSchema);

// Staff accounts. "active: false" locks a person out on their very next request.
const StaffSchema = new Schema(
  {
    _id: { type: String, required: true }, // staff id, e.g. T1
    name: { type: String, required: true },
    role: { type: String, enum: ["desk", "collector", "technician", "doctor", "owner"], required: true },
    pinHash: { type: String, required: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);
export type StaffDoc = InferSchemaType<typeof StaffSchema>;
export const Staff: Model<StaffDoc> = (mongoose.models.Staff as Model<StaffDoc>) || mongoose.model<StaffDoc>("Staff", StaffSchema);

// Failed lookups per key (IP or order), for rate limiting the patient lookup page.
const AttemptSchema = new Schema({ _id: { type: String, required: true }, count: { type: Number, default: 0 }, resetAt: { type: Date, required: true } }, { versionKey: false });
type AttemptDoc = InferSchemaType<typeof AttemptSchema>;
export const Attempt: Model<AttemptDoc> = (mongoose.models.Attempt as Model<AttemptDoc>) || mongoose.model<AttemptDoc>("Attempt", AttemptSchema);

// One counter per day ("261211" = 11 Dec 2026). $inc is atomic, so IDs never repeat.
const CounterSchema = new Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0 } });
type CounterDoc = InferSchemaType<typeof CounterSchema>;
export const Counter: Model<CounterDoc> = (mongoose.models.Counter as Model<CounterDoc>) || mongoose.model<CounterDoc>("Counter", CounterSchema);

// Lab-wide notices that change estimates: an analyser down, a batch run cancelled, a closed day.
// Never deleted: ending one sets endedAt, so the history of outages stays.
const LabNoticeSchema = new Schema(
  {
    _id: { type: String, required: true },
    kind: { type: String, enum: ["down", "cancelled_run", "closed_day"], required: true },
    section: String,
    until: Date, // down: expected back
    runAt: Date, // cancelled_run: the run that won't happen
    day: String, // closed_day: "2026-12-25"
    reason: String,
    by: { staffId: String, name: String, role: String },
    endedAt: { type: Date, default: null },
    endedBy: { staffId: String, name: String, role: String },
  },
  { timestamps: true }
);
export type LabNoticeDoc = InferSchemaType<typeof LabNoticeSchema>;
export const LabNotice: Model<LabNoticeDoc> =
  (mongoose.models.LabNotice as Model<LabNoticeDoc>) || mongoose.model<LabNoticeDoc>("LabNotice", LabNoticeSchema);
