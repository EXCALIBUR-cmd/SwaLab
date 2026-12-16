import type { QueryFilter } from "mongoose";
import { Order, type OrderDoc } from "./models";
import { decodeCursor, encodeCursor } from "./pagination";
import type { Audience } from "./views";

// Board queries: always bounded (limit), always on an index, always paged by cursor.
export type BoardPage = { docs: OrderDoc[]; nextCursor: string | null };

export async function boardPage(opts: { view: "open" | "recent"; limit: number; cursor?: string; audience: Audience; now: Date }): Promise<BoardPage> {
  const c = decodeCursor(opts.cursor);
  const filter: QueryFilter<OrderDoc> = {};
  let sort: Record<string, 1 | -1>;
  if (opts.view === "open") {
    filter.releasedAt = null;
    if (opts.audience === "collection") filter["samples.status"] = "registered"; // collectors: only tubes still to collect
    if (c) filter.$or = [{ createdAt: { $gt: new Date(c.t) } }, { createdAt: new Date(c.t), _id: { $gt: c.id } }];
    sort = { createdAt: 1, _id: 1 }; // oldest first: the longest-waiting orders are never pushed off the list
  } else {
    filter.releasedAt = { $gte: new Date(opts.now.getTime() - 36 * 3600_000), ...(c ? { $lte: new Date(c.t) } : {}) };
    if (c) filter.$or = [{ releasedAt: { $lt: new Date(c.t) } }, { releasedAt: new Date(c.t), _id: { $lt: c.id } }];
    sort = { releasedAt: -1, _id: -1 };
  }
  const docs = (await Order.find(filter).sort(sort).limit(opts.limit + 1).lean()) as OrderDoc[];
  const more = docs.length > opts.limit;
  const page = docs.slice(0, opts.limit);
  const last = page[page.length - 1] as (OrderDoc & { _id: { toString(): string } }) | undefined;
  const t = last ? (opts.view === "open" ? last.createdAt : last.releasedAt) : null;
  return { docs: page, nextCursor: more && last && t ? encodeCursor({ t: new Date(t).toISOString(), id: String(last._id) }) : null };
}

/** Orders changed after `since` (for incremental refresh): at most `limit`; `complete` false means reload. */
export async function changedSince(since: Date, limit: number, audience: Audience) {
  const filter: QueryFilter<OrderDoc> = { updatedAt: { $gt: since } };
  if (audience === "collection") filter["samples.status"] = "registered";
  const docs = (await Order.find(filter).sort({ updatedAt: 1 }).limit(limit + 1).lean()) as OrderDoc[];
  return { docs: docs.slice(0, limit), complete: docs.length <= limit };
}
