import { unstable_rethrow } from "next/navigation";

// Wraps every API handler so a crash (e.g. the database is unreachable) still returns
// JSON with a readable reason, instead of an empty 500 the page can't parse.
export function route<A extends unknown[]>(handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (err) {
      unstable_rethrow(err); // let Next.js's own control-flow signals (e.g. "this route is dynamic") through
      console.error(err);
      const reason = err instanceof Error ? err.message : String(err);
      const message = /mongo|querySrv|ECONN|auth/i.test(reason)
        ? "Can't reach the database right now. Please try again in a moment."
        : "Something went wrong on the server. Please try again.";
      return Response.json({ ok: false, error: message, message }, { status: 500 });
    }
  };
}
