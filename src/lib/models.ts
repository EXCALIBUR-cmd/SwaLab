import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { STAGES } from "./stages";
if (process.env.NODE_ENV !== "production") mongoose.deleteModel(/^(Order|Counter)$/);


const HistorySchema = new Schema(
  { stage: { type: String, enum: STAGES, required: true }, at: { type: Date, required: true }, note: String },
  { _id: false }
);

const TestSchema = new Schema(
  {
    code: { type: String, required: true },
    stage: { type: String, enum: STAGES, default: "registered" },
    repeat: { type: Boolean, default: false },
    recollect: { type: Boolean, default: false }, // tube was unusable; waiting for a fresh sample
    history: { type: [HistorySchema], default: [] },
  },
  { _id: false }
);

const OrderSchema = new Schema(
  {
    sampleId: { type: String, required: true, unique: true }, // printed on the barcode label
    trackingToken: { type: String, required: true, unique: true }, // secret part of the patient link
    phone: { type: String, required: true }, // MOCKED numbers only; last 4 digits verify the QR lookup
    delivery: {
      method: { type: String, enum: ["whatsapp", "sms", "email", "collect"], required: true },
      contact: { type: String, default: "" },
    },
    tests: { type: [TestSchema], required: true },
    releasedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export type OrderDoc = InferSchemaType<typeof OrderSchema>;

export const Order: Model<OrderDoc> =
  (mongoose.models.Order as Model<OrderDoc>) || mongoose.model<OrderDoc>("Order", OrderSchema);

// One counter per day ("261211" = 11 Dec 2026). MongoDB's $inc is atomic, so two
// registrations at the same moment always get different numbers.
const CounterSchema = new Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0 } });
type CounterDoc = InferSchemaType<typeof CounterSchema>;
export const Counter: Model<CounterDoc> =
  (mongoose.models.Counter as Model<CounterDoc>) || mongoose.model<CounterDoc>("Counter", CounterSchema);
