import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { STAGES } from "./stages";

// During development, hot reload keeps the previously built model (with its OLD schema)
// in memory, so new fields are silently dropped. Throw the old ones away so edits apply.
if (process.env.NODE_ENV !== "production") mongoose.deleteModel(/^(Order|Counter|LabEvent|Staff|Attempt|LabNotice|Session|Job|LabState)$/);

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

const AccessSchema = new Schema(
  {
    h: { type: String, required: true }, // keyed hash of the token; the token itself is never stored
    kind: { type: String, enum: ["link", "lookup"], required: true }, // message link, or QR lookup (short-lived)
    createdAt: { type: Date, required: true },
    exp: { type: Date, default: null }, // lookups expire after 24 h; links when the order expires
    revokedAt: { type: Date, default: null }, // e.g. after a phone-number correction
  },
  { _id: false }
);

const OrderSchema = new Schema(
  {
    orderId: { type: String, required: true, unique: true }, // LAB-261215-0003; tubes add -EDTA, -SST ...
    // Set by the desk screen once per form: a double click or a retried request can't make two orders.
    requestId: { type: String, unique: true, sparse: true },
    // Patient phone: encrypted (AES-256-GCM), plus a keyed blind index for the duplicate check and
    // a 2-digit hint for staff screens. The full number is decrypted only on the server, only
    // when needed (identity check, QR lookup).
    phoneEnc: { type: String, required: true, select: false },
    phoneIdx: { type: String, required: true },
    phoneHint: { type: String, required: true },
    delivery: {
      method: { type: String, enum: ["whatsapp", "sms", "email", "collect"], required: true },
      contactEnc: { type: String, default: "", select: false },
    },
    access: { type: [AccessSchema], default: [], select: false },
    tokenExpiresAt: { type: Date, default: null }, // links stop working 30 days after full release
    samples: { type: [SampleSchema], required: true },
    tests: { type: [TestSchema], required: true },
    releasedAt: { type: Date, default: null },
    promise: { type: { from: Date, to: Date, changes: Number }, default: null }, // the window the patient sees
  },
  { timestamps: true }
);
// Indexes for every query the app makes (board pages, change feed, link lookup, duplicates, queues).
OrderSchema.index({ releasedAt: 1, createdAt: 1, _id: 1 });
OrderSchema.index({ releasedAt: -1, _id: -1 });
OrderSchema.index({ updatedAt: 1 });
OrderSchema.index({ "access.h": 1 });
OrderSchema.index({ phoneIdx: 1, createdAt: -1 });
OrderSchema.index({ "tests.stage": 1, createdAt: -1 });

export type OrderDoc = InferSchemaType<typeof OrderSchema> & { createdAt: Date };
export const Order: Model<OrderDoc> = (mongoose.models.Order as Model<OrderDoc>) || mongoose.model<OrderDoc>("Order", OrderSchema);

// Append-only, tamper-evident log of everything staff did, accepted or refused. The _id is the
// event id the device generated, so a retried request can never be applied twice. Each order's
// events form a hash chain (seq, prevHash, hash): editing, deleting or reordering any event
// breaks every hash after it, which verifyChain() detects. The app's code cannot update or
// delete events (the hooks below throw), and in production the database user is given insert
// and read rights only on this collection (see SECURITY.md).
const LabEventSchema = new Schema(
  {
    _id: { type: String, required: true },
    orderId: { type: String, required: true },
    seq: { type: Number, required: true },
    prevHash: { type: String, required: true },
    hash: { type: String, required: true },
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
LabEventSchema.index({ orderId: 1, seq: 1 }, { unique: true });
LabEventSchema.index({ serverTime: -1, "outcome.ok": 1 });
for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "deleteOne", "deleteMany", "findOneAndDelete", "findOneAndReplace"] as const) {
  LabEventSchema.pre(op, function () {
    throw new Error("The audit log is append-only: events cannot be changed or deleted.");
  });
}
LabEventSchema.pre("save", function () {
  if (!this.isNew) throw new Error("The audit log is append-only: events cannot be changed or deleted.");
});
export type LabEventDoc = InferSchemaType<typeof LabEventSchema>;
export const LabEvent: Model<LabEventDoc> = (mongoose.models.LabEvent as Model<LabEventDoc>) || mongoose.model<LabEventDoc>("LabEvent", LabEventSchema);

// Staff accounts. "active: false" locks a person out on their very next request.
const StaffSchema = new Schema(
  {
    _id: { type: String, required: true }, // staff id, e.g. T1
    name: { type: String, required: true },
    role: { type: String, enum: ["desk", "collector", "technician", "doctor", "owner"], required: true },
    pinHash: { type: String, required: true, select: false }, // never returned unless asked for explicitly
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);
export type StaffDoc = InferSchemaType<typeof StaffSchema>;
export const Staff: Model<StaffDoc> = (mongoose.models.Staff as Model<StaffDoc>) || mongoose.model<StaffDoc>("Staff", StaffSchema);

// Failed lookups per key (IP or order), for rate limiting the patient lookup page.
const AttemptSchema = new Schema({ _id: { type: String, required: true }, count: { type: Number, default: 0 }, resetAt: { type: Date, required: true } }, { versionKey: false });
AttemptSchema.index({ resetAt: 1 }, { expireAfterSeconds: 3600 }); // old counters clean themselves up
type AttemptDoc = InferSchemaType<typeof AttemptSchema>;
export const Attempt: Model<AttemptDoc> = (mongoose.models.Attempt as Model<AttemptDoc>) || mongoose.model<AttemptDoc>("Attempt", AttemptSchema);

// Atomic counters: order numbers per day ("261211"), and the head of each audit chain
// ("chain:<orderId>", with the last event's hash).
const CounterSchema = new Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0 }, lastHash: String });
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

// Server-side sessions. The cookie holds a random token; only its keyed hash is stored here.
// Expiry (idle and absolute) and revocation are decided by the server on every request.
const SessionSchema = new Schema(
  {
    _id: { type: String, required: true }, // keyed hash of the session token
    pid: { type: String, required: true, unique: true }, // public id, safe to show the owner
    staffId: { type: String, required: true },
    device: { type: String, enum: ["shared", "personal"], required: true },
    createdAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    idleExpiresAt: { type: Date, required: true },
    absoluteExpiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: String,
    userAgent: String,
  },
  { versionKey: false }
);
SessionSchema.index({ staffId: 1, revokedAt: 1 });
SessionSchema.index({ absoluteExpiresAt: 1 }, { expireAfterSeconds: 7 * 86_400 }); // kept a week for review, then removed
export type SessionDoc = InferSchemaType<typeof SessionSchema>;
export const Session: Model<SessionDoc> = (mongoose.models.Session as Model<SessionDoc>) || mongoose.model<SessionDoc>("Session", SessionSchema);

// Background jobs (an outbox). Work that touches many orders is queued here and done outside the
// request, by whichever server instance claims it first (a lease, so never by two at once).
const JobSchema = new Schema(
  {
    _id: { type: String, required: true },
    type: { type: String, required: true },
    key: { type: String, default: null }, // jobs with the same key while queued are merged
    status: { type: String, enum: ["queued", "running", "done", "failed"], default: "queued" },
    runAt: { type: Date, required: true },
    lockedUntil: { type: Date, default: null },
    attempts: { type: Number, default: 0 },
    lastError: String,
    result: { type: Schema.Types.Mixed, default: null },
    doneAt: Date,
  },
  { timestamps: true, versionKey: false }
);
JobSchema.index({ status: 1, runAt: 1 });
JobSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { status: "queued" } });
JobSchema.index({ doneAt: 1 }, { expireAfterSeconds: 7 * 86_400 });
export type JobDoc = InferSchemaType<typeof JobSchema>;
export const Job: Model<JobDoc> = (mongoose.models.Job as Model<JobDoc>) || mongoose.model<JobDoc>("Job", JobSchema);

// One small shared document with the lab-wide conditions every estimate needs (queues, analysers
// down, cancelled runs, closed days). Every server instance reads the same copy, so there is no
// per-server cache to go stale; background jobs keep it up to date.
const LabStateSchema = new Schema(
  {
    _id: { type: String, required: true }, // "lab"
    queue: { type: Schema.Types.Mixed, default: {} },
    down: { type: Schema.Types.Mixed, default: {} },
    cancelledRuns: { type: [String], default: [] },
    closedDays: { type: [String], default: [] },
    version: { type: Number, default: 0 },
    queueAt: Date,
  },
  { timestamps: true, versionKey: false }
);
export type LabStateDoc = InferSchemaType<typeof LabStateSchema>;
export const LabState: Model<LabStateDoc> = (mongoose.models.LabState as Model<LabStateDoc>) || mongoose.model<LabStateDoc>("LabState", LabStateSchema);
