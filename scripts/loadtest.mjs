// Load test against a running SwaLab (production build) and a TEST database.
//
//   npm run build && MONGODB_URI=<..._test database> npm start      (terminal 1)
//   npm run loadtest                                               (terminal 2)
//   BASE=http://localhost:3000 ORDERS=40 SECONDS=20 CONNECTIONS=20 npm run loadtest
//
// It signs in as the demo desk and technician, registers ORDERS orders, then measures the three
// paths that carry the real traffic:
//   1. patients polling their tracking page (with ETag, as the page does),
//   2. staff boards refreshing (background refresh, as the board does),
//   3. technicians scanning tubes (full transaction + audit chain on every request).
// Results are printed and written to loadtest-results.md.

import autocannon from "autocannon";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3000";
const ORDERS = Number(process.env.ORDERS ?? 40);
const SECONDS = Number(process.env.SECONDS ?? 20);
const CONNECTIONS = Number(process.env.CONNECTIONS ?? 20);
const headers = { "content-type": "application/json", origin: BASE };

async function signIn(staffId, pin) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers, body: JSON.stringify({ staffId, pin }) });
  if (!r.ok) throw new Error(`sign-in ${staffId}: ${r.status} ${await r.text()}`);
  return r.headers.get("set-cookie").split(";")[0];
}

const desk = await signIn("D1", "1111");
const tech = await signIn("T1", "3333");

console.log(`Registering ${ORDERS} orders…`);
const tokens = [];
const barcodes = [];
for (let i = 0; i < ORDERS; i++) {
  const phone = `98${String(Date.now() % 1e4).padStart(4, "0")}${String(i).padStart(4, "0")}`;
  const r = await fetch(`${BASE}/api/orders`, {
    method: "POST",
    headers: { ...headers, cookie: desk },
    body: JSON.stringify({ requestId: randomUUID(), phone, tests: ["CBC", "TSH"], delivery: { method: "whatsapp" }, confirmDuplicate: true }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(`register: ${r.status} ${JSON.stringify(d)}`);
  tokens.push(d.link.split("/track/")[1]);
  barcodes.push(`${d.order.orderId}-EDTA`, `${d.order.orderId}-SST`);
}

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const etags = new Map();

function run(title, opts) {
  return new Promise((resolve, reject) => {
    const inst = autocannon({ url: BASE, connections: CONNECTIONS, duration: SECONDS, ...opts }, (err, res) => (err ? reject(err) : resolve({ title, res })));
    autocannon.track(inst, { renderProgressBar: false, renderResultsTable: false });
  });
}

const results = [];
results.push(
  await run("Patient tracking page (polling with ETag)", {
    requests: [
      {
        setupRequest: (req, context) => {
          const t = pick(tokens);
          context.token = t;
          const etag = etags.get(t);
          return { ...req, method: "GET", path: `/api/track/${t}`, headers: etag ? { "if-none-match": etag } : {} };
        },
        onResponse: (status, body, context, headers) => {
          const etag = headers?.etag ?? headers?.ETag;
          if (etag && context?.token) etags.set(context.token, etag);
        },
      },
    ],
  })
);
results.push(
  await run("Staff board refresh (technician, background)", {
    requests: [{ method: "GET", path: `/api/orders?view=open&limit=50`, headers: { cookie: tech, "x-background": "1" } }],
  })
);
results.push(
  await run("Tube scans (transaction + audit chain each)", {
    requests: [
      {
        method: "POST",
        path: "/api/events",
        setupRequest: (req) => ({
          ...req,
          headers: { ...headers, cookie: tech },
          body: JSON.stringify({ eventId: randomUUID(), type: "receive", barcode: pick(barcodes), deviceTime: new Date().toISOString() }),
        }),
      },
    ],
  })
);

const rows = results.map(({ title, res }) => ({
  title,
  rps: Math.round(res.requests.average),
  p50: res.latency.p50,
  p97_5: res.latency.p97_5,
  p99: res.latency.p99,
  errors: res.errors + res.timeouts,
  non2xx: res.non2xx,
  total: res.requests.total,
}));
const table = [
  `# SwaLab load test`,
  ``,
  `${new Date().toISOString()} · ${BASE} · ${CONNECTIONS} concurrent connections · ${SECONDS} s per scenario · ${ORDERS} orders`,
  ``,
  `| Scenario | Requests/s | p50 ms | p97.5 ms | p99 ms | Requests | Errors | Non-2xx |`,
  `|---|---|---|---|---|---|---|---|`,
  ...rows.map((r) => `| ${r.title} | ${r.rps} | ${r.p50} | ${r.p97_5} | ${r.p99} | ${r.total} | ${r.errors} | ${r.non2xx} |`),
  ``,
  `Non-2xx on the tracking page are 304 Not Modified (the ETag working), which is expected.`,
].join("\n");
console.log("\n" + table);
writeFileSync("loadtest-results.md", table + "\n");
