import { afterAll, beforeEach } from "vitest";
import mongoose from "mongoose";

// SAFETY: these tests delete data. They only run against a database whose name ends in "_test",
// given in MONGODB_URI_TEST, never MONGODB_URI. Anything else stops the run before connecting.
const uri = process.env.MONGODB_URI_TEST ?? "";
const dbName = (() => {
  try {
    return new URL(uri.replace(/^mongodb(\+srv)?:/, "http:")).pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
if (!uri || !/_test$/.test(dbName)) {
  throw new Error(`Set MONGODB_URI_TEST to a database whose name ends in "_test" (got "${dbName || "nothing"}"). Refusing to run against any other database.`);
}
process.env.MONGODB_URI = uri;
process.env.PIN_PEPPER = "integration-pepper-integration-pepper-0123456789";
process.env.DATA_KEY = Buffer.alloc(32, 9).toString("base64");
process.env.CRON_SECRET = "integration-cron-secret-integration-cron-secret";
process.env.SWALAB_BACKGROUND = "manual";

beforeEach(async () => {
  const { connectDB } = await import("@/lib/db");
  await connectDB();
  // Raw driver: the app's own models refuse to delete audit events (by design).
  const db = mongoose.connection.db!;
  for (const c of await db.listCollections().toArray()) await db.collection(c.name).deleteMany({});
  const models = await import("@/lib/models");
  for (const m of [models.Order, models.LabEvent, models.Session, models.Job, models.Attempt, models.Staff, models.Counter]) await m.syncIndexes();
});

afterAll(async () => {
  await mongoose.disconnect();
});
