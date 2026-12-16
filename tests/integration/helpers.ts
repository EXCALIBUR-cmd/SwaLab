// Calls the real Next.js route handlers in-process, with real cookies and a real database.
export const ORIGIN = "http://localhost:3000";

type Opts = { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string>; rawBody?: string };
export function req(path: string, o: Opts = {}) {
  const headers: Record<string, string> = { origin: ORIGIN, "content-type": "application/json", ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.headers ?? {}) };
  const body = o.rawBody ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
  if (body !== undefined) headers["content-length"] = String(Buffer.byteLength(body));
  return new Request(ORIGIN + path, { method: o.method ?? (body !== undefined ? "POST" : "GET"), headers, body });
}

export const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) }) as never;

export async function json(res: Response) {
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export async function signIn(staffId: string, pin: string) {
  const { POST } = await import("@/app/api/auth/login/route");
  const res = await POST(req("/api/auth/login", { body: { staffId, pin } }));
  if (res.status !== 200) throw new Error(`sign-in failed for ${staffId}: ${res.status}`);
  return res.headers.get("set-cookie")!.split(";")[0];
}

export const PINS = { D1: "1111", C1: "2222", T1: "3333", R1: "4444", O1: "5555" } as const;

let n = 0;
export const eventId = () => `it-${Date.now().toString(36)}-${(n++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export async function register(deskCookie: string, phone = "9876543210", tests = ["CBC", "TSH"]) {
  const { POST } = await import("@/app/api/orders/route");
  const res = await POST(req("/api/orders", { cookie: deskCookie, body: { requestId: eventId(), phone, tests, delivery: { method: "whatsapp" }, confirmDuplicate: true } }));
  const d = await json(res);
  if (res.status !== 200) throw new Error(`register failed: ${res.status} ${JSON.stringify(d)}`);
  return { orderId: d.order.orderId as string, token: (d.link as string).split("/track/")[1], data: d };
}

export async function event(cookie: string, body: Record<string, unknown>) {
  const { POST } = await import("@/app/api/events/route");
  const res = await POST(req("/api/events", { cookie, body: { eventId: eventId(), deviceTime: new Date().toISOString(), ...body } }));
  return { status: res.status, d: await json(res) };
}
