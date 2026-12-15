import mongoose from "mongoose";

// Reuse one connection across hot reloads in dev and across requests on Vercel.
const g = globalThis as unknown as { _mongo?: Promise<typeof mongoose> };

export function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is missing. Add it to .env.local");
  if (!g._mongo) {
    // Small pool: on Vercel every warm function instance keeps its own pool, and the Atlas free
    // tier allows 500 connections in total. Fail fast instead of hanging if Atlas is unreachable.
    g._mongo = mongoose.connect(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000 }).catch((err) => {
      g._mongo = undefined; // forget a failed attempt so the next request retries
      throw err;
    });
  }
  return g._mongo;
}
