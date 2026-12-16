import { createHash } from "node:crypto";
import { route } from "@/lib/api";
import { tokenHash } from "@/lib/crypto";
import { connectDB } from "@/lib/db";
import { stableWindow } from "@/lib/eta";
import { loadLab } from "@/lib/labStatus";
import { Order } from "@/lib/models";
import { toDTO, toState } from "@/lib/serialize";
import { patientView, reportEta } from "@/lib/views";

const gone = (error: string, why: "revoked" | "expired") => Response.json({ error, gone: why }, { status: 410, headers: { "Cache-Control": "no-store" } });

// Patient tracking data, reached only with a secret link token. Only a keyed hash of each token
// is stored, so the database alone can't produce working links.
// - Links revoked after a phone correction answer 410 "no longer valid".
// - QR-lookup tokens expire after 24 hours; all links expire 30 days after full release.
// - The 1-hour window is stored, so every viewer sees the same promise.
// - Responses carry an ETag: a page that polls and gets "nothing changed" (304) costs almost nothing.
export const GET = route(async function track(req: Request, ctx: RouteContext<"/api/track/[token]">) {
  const { token } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return Response.json({ error: "We couldn't find this order." }, { status: 404 });
  await connectDB();
  const h = tokenHash(token);
  const doc = await Order.findOne({ "access.h": h }).select("+access");
  if (!doc) return Response.json({ error: "We couldn't find this order." }, { status: 404 });
  const now = new Date();
  const grant = doc.access.find((a) => a.h === h)!;
  if (grant.revokedAt) return gone("This link is no longer valid. The lab has sent a new link to the registered number.", "revoked");
  if ((grant.exp && grant.exp < now) || (doc.tokenExpiresAt && doc.tokenExpiresAt < now)) return gone("This link has expired. Please contact the lab for a copy of your report.", "expired");

  const lab = await loadLab();
  if (!doc.releasedAt) {
    const eta = reportEta(toState(doc.toObject()), now, lab);
    const prev = doc.promise?.from ? { from: doc.promise.from.toISOString(), to: doc.promise.to!.toISOString(), changes: doc.promise.changes ?? 0 } : null;
    const next = eta ? stableWindow(prev, eta) : null;
    if (next ? !prev || next.from !== prev.from : !!prev) {
      // Only the promise changes; written with a targeted update so it can't overwrite lab work.
      await Order.updateOne({ _id: doc._id }, { $set: { promise: next ? { from: new Date(next.from), to: new Date(next.to), changes: next.changes } : null } });
      doc.promise = next ? { from: new Date(next.from), to: new Date(next.to), changes: next.changes } : null;
    }
  }
  const payload = JSON.stringify({ order: patientView(toDTO(doc.toObject()), now, lab) });
  const etag = `"${createHash("sha1").update(payload).digest("base64url")}"`;
  const headers = { ETag: etag, "Cache-Control": "private, no-cache" };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(payload, { headers: { ...headers, "Content-Type": "application/json" } });
});
