import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { MissingSecretError } from "./secrets";

export const MAX_BODY_BYTES = 16 * 1024;

// Wraps every API handler: oversized bodies are refused before parsing, and a crash still
// returns JSON with a readable reason instead of an empty 500 the page can't parse. Internal
// error details are logged on the server, never sent to the browser.
export function route<A extends [Request, ...unknown[]]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      const len = Number(args[0].headers.get("content-length") ?? 0);
      if (len > MAX_BODY_BYTES) return Response.json({ ok: false, message: "Request too large." }, { status: 413 });
      return await handler(...args);
    } catch (err) {
      unstable_rethrow(err); // let Next.js's own control-flow signals (e.g. "this route is dynamic") through
      console.error(err);
      if (err instanceof MissingSecretError) return Response.json({ ok: false, message: "The server is not configured yet (missing secrets)." }, { status: 503 });
      const reason = err instanceof Error ? err.message : String(err);
      const message = /mongo|querySrv|ECONN|auth/i.test(reason)
        ? "Can't reach the database right now. Please try again in a moment."
        : "Something went wrong on the server. Please try again.";
      return Response.json({ ok: false, error: message, message }, { status: 500 });
    }
  };
}

/** Reads and validates a JSON body against a schema. Returns the data, or a 400 listing what's wrong. */
export async function body<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T> | Response> {
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return Response.json({ ok: false, message: "Request too large." }, { status: 413 });
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    return Response.json({ ok: false, message: "The request is not valid JSON." }, { status: 400 });
  }
  return check(schema, raw);
}

/** Validates query-string parameters the same way. */
export function query<T extends z.ZodType>(req: Request, schema: T): z.infer<T> | Response {
  return check(schema, Object.fromEntries(new URL(req.url).searchParams));
}

function check<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> | Response {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`);
  return Response.json({ ok: false, message: `Invalid request. ${problems.join("; ")}`, error: problems[0], problems }, { status: 400 });
}

export const isResponse = (x: unknown): x is Response => x instanceof Response;
