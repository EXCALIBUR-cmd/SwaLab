import { Attempt } from "./models";

// Counts FAILED tries per key (an IP, an order number, a staff ID) in a 15-minute window.
// Stored in the database so it holds across serverless instances.
export const LIMIT = 5;
const WINDOW_MS = 15 * 60_000;

/** Records one failure; returns true if the key is now over the limit. */
export async function recordFailure(key: string, limit = LIMIT): Promise<boolean> {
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
  return (a?.count ?? 0) > limit;
}

/** True while the key has used up its tries in the current window. */
export async function isBlocked(key: string, limit = LIMIT): Promise<boolean> {
  const a = await Attempt.findById(key).lean();
  return !!a && a.resetAt.getTime() > Date.now() && a.count >= limit;
}

// Everyone in the waiting room is on the lab's Wi-Fi, so they share one IP address. A strict
// per-IP limit would let one person's typos lock out every patient there. So the tight limit is
// per order number (what an attacker must guess against), and the per-IP limit is looser.
export const PER_IP_LIMIT = 30;

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}
