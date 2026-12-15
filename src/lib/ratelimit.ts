import { Attempt } from "./models";

// Counts FAILED tries per key (an IP, an order number, a staff ID) in a 15-minute window.
// Stored in the database so it holds across serverless instances.
export const LIMIT = 5;
const WINDOW_MS = 15 * 60_000;

/** Records one failure; returns true if the key is now over the limit. */
export async function recordFailure(key: string): Promise<boolean> {
  const now = new Date();
  const fresh = new Date(now.getTime() + WINDOW_MS);
  const a = await Attempt.findOneAndUpdate(
    { _id: key },
    [
      {
        $set: {
          count: { $cond: [{ $lt: [{ $ifNull: ["$resetAt", now] }, now] }, 1, { $add: [{ $ifNull: ["$count", 0] }, 1] }] },
          resetAt: { $cond: [{ $lt: [{ $ifNull: ["$resetAt", now] }, now] }, fresh, { $ifNull: ["$resetAt", fresh] }] },
        },
      },
    ],
    { upsert: true, returnDocument: "after", updatePipeline: true }
  ).lean();
  return (a?.count ?? 0) > LIMIT;
}

/** True while the key has used up its tries in the current window. */
export async function isBlocked(key: string): Promise<boolean> {
  const a = await Attempt.findById(key).lean();
  return !!a && a.resetAt.getTime() > Date.now() && a.count >= LIMIT;
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}
