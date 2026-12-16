// Cursor pagination: the cursor is the (time, id) of the last item on the page, so paging stays
// correct while new orders arrive, and every page is one indexed range query (no skip/offset).
export type Cursor = { t: string; id: string };

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify([c.t, c.id])).toString("base64url");
}

export function decodeCursor(s: string | undefined): Cursor | null {
  if (!s) return null;
  try {
    const [t, id] = JSON.parse(Buffer.from(s, "base64url").toString());
    if (typeof t !== "string" || Number.isNaN(Date.parse(t)) || typeof id !== "string" || !/^[0-9a-f]{24}$/.test(id)) return null;
    return { t, id };
  } catch {
    return null;
  }
}
