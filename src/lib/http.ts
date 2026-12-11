// Reads a JSON reply even when the server sent something else (e.g. a crash or a network
// failure page), and always returns readable `error` / `message` strings.
export type ApiReply = { ok: boolean; error: string; message: string; [key: string]: unknown };

export async function readJson(res: Response): Promise<ApiReply> {
  const fallback = "The server didn't answer properly. Please try again.";
  try {
    const d = (await res.json()) as Record<string, unknown>;
    const error = typeof d.error === "string" ? d.error : res.ok ? "" : fallback;
    const message = typeof d.message === "string" ? d.message : error;
    return { ...d, ok: typeof d.ok === "boolean" ? d.ok : res.ok, error, message };
  } catch {
    return { ok: false, error: fallback, message: fallback };
  }
}
