# Review feedback: what was fixed, and how each fix is proven

This answers the review of SwaLab v2 point by point. For each gap: what was wrong, what the code does now, and the test that proves it. Two kinds of proof:

- **Unit tests** (`npm test`): run anywhere, no database. 78 tests.
- **Integration tests** (`npm run test:integration`): call the real API route handlers against a real MongoDB test database (Atlas). They check what is actually stored and returned, not just the logic.
- **Load test** (`npm run loadtest`): measures the three busiest paths against a running production build. Results go to `loadtest-results.md`; the 17 Dec run is recorded below.

File references are to `src/lib/` unless stated.

## 1. Authentication

| Gap in the review | Now | Proof |
|---|---|---|
| Predictable salt derived from the staff ID | 16 random bytes per hash (`pin.ts`) | `pin.test.ts`: same PIN hashed twice gives different hashes. Integration `1-auth`: every stored salt is different |
| Default hashing parameters | scrypt N=2^15, r=8, p=1, 64-byte key, recorded in the hash so they can be raised later; old hashes upgraded at next sign-in | `pin.test.ts`: settings and salt length read back from the stored hash; old-format hash verifies once and is marked for upgrade |
| Synchronous hashing blocks the event loop | Asynchronous `crypto.scrypt` | `pin.test.ts`: a timer keeps firing while three hashes run |
| No protection against offline brute force (4-digit PINs) | A secret pepper (`PIN_PEPPER`) kept outside the database is mixed in first, so a stolen database alone can't be cracked. Sign-in: 5 wrong tries per staff ID, 30 per network address, per 15 minutes. Unknown accounts take the same time as wrong PINs | `pin.test.ts`: a stored hash fails under a different pepper; the server refuses to start without one. Integration `1-auth`: 6th wrong try locked (even with the right PIN) |

## 2. Session management

| Gap | Now | Proof |
|---|---|---|
| Signed cookie with fixed 12-hour expiry, no server-side revocation | Opaque random token in the cookie; only its keyed hash is stored (`session.ts`). Server checks idle and absolute expiry and revocation on every request | Integration `1-auth`: token absent from the database; session expires on the server after 15 idle minutes (same cookie gets 401) |
| Inactivity timeout enforced only in the browser | Enforced by the server. Automatic refreshes (`X-Background: 1`) don't count as activity, so a screen left open still signs out. The browser only notices and shows the sign-in screen | `session.test.ts`; integration `1-auth`: background refresh leaves the idle expiry unchanged, a real request extends it |
| Collection agents exempt | Device policies, all server-enforced: lab PCs 15 min idle / 12 h max; personal collection phones 4 h idle / 12 h max (often offline, and they can't make sign-offs) | `session.test.ts` (policy table) |
| No individual session invalidation | Owner sees each person's devices and can end one session or all; switching an account off ends all its sessions; signing out ends the session on the server | Integration `1-auth`: one of two devices revoked, then all; logout makes the old cookie useless |
| Secret falls back to a value derived from the database string | No fallbacks. `PIN_PEPPER` and `DATA_KEY` are required and checked at startup; the opaque session design needs no signing secret at all. Cross-site requests are refused (SameSite=Strict + Origin check) | `pin.test.ts`: startup refuses a missing or weak secret. Integration `1-auth`: POST from another origin gets 403 |

## 3. Authorization and least privilege

| Gap | Now | Proof |
|---|---|---|
| Basic RBAC, no granular permissions | Named capabilities per role (`permissions.ts`), checked on every request; lab actions checked per event type (`workflow.ts`) | `workflow.test.ts` role tests; integration `2-least-privilege`: desk refused the audit trail |
| Front desk sees queues, tubes waiting and estimation internals | Each role gets its own response shape built from an explicit list of allowed fields (`views.ts`). Desk: status, expected times, delays. Collector: tubes to collect, no phone digits. Technician and doctor: lab detail, no patient contact. Owner: both. Lab status for non-lab roles: delays only | `views.test.ts`: exact field lists per role; no staff names, clinical values or lab reasons in the desk view. Integration `2-least-privilege`: real board responses for all five roles checked |
| (Found while fixing) Staff screens showed the last 4 phone digits, which are the identity check itself | Staff see only the last 2 digits; collectors see none | `crypto.test.ts`, `views.test.ts` |

## 4. Database and data security

| Gap | Now | Proof |
|---|---|---|
| Patient contact details stored as plain fields | AES-256-GCM per field with a random IV, bound to the order id; a keyed "blind index" keeps duplicate detection working (`crypto.ts`) | `crypto.test.ts`: unreadable, tamper-detected, can't be moved to another order. Integration `2-least-privilege`: the raw stored order contains no digits of the number; duplicates still caught |
| Tracking tokens stored directly | Only keyed hashes stored. QR lookups get a new token that expires in 24 h; phone correction revokes every earlier link | Integration `2-least-privilege`: token absent from the database; old link 410 after correction; lookup grant expires in 24 h |
| PIN hashes returned by default queries | `select: false` on the field; read only by sign-in and PIN checks | Integration `1-auth`: default query has no `pinHash` |
| Audit log "append-only" only by description | (a) App code can't update or delete events (model hooks throw). (b) Each order's events form a hash chain; any edit, deletion or reordering is detected and reported in the History view. (c) In production, the database user gets insert and read rights only on `labevents` (Atlas custom role, see SECURITY.md) | `audit.test.ts`: edits, deletions and forged rehashes detected. Integration `3-audit`: model updates rejected; a direct database edit detected at the exact event; concurrent events keep a gapless chain |

## 5. API design and scalability

| Gap | Now | Proof |
|---|---|---|
| No well-defined API contracts / request validation | Every body and query string validated by a strict schema before any logic (`schemas.ts`, zod); unknown fields rejected; 16 KB body limit | Integration `4-api`: wrong types, unknown fields and oversized bodies refused (400 / 413) |
| Unbounded dashboard queries | Cursor pagination everywhere (board, history); every query on an index | `pagination.test.ts`; integration `4-api`: 60 orders over 3 pages, each exactly once; query plans contain no collection scans |
| Frequent polling | The board asks only for orders changed since its last refresh; the patient page polls every 30 s, only while visible, with an ETag (unchanged = empty 304) | Integration `4-api`: incremental refresh returns only the changed order; unchanged patient page returns 304 with no body |
| Synchronous bulk recalculations | A job queue in MongoDB (`jobs.ts`): the request records a job and returns; the job runs after the response, by whichever server claims it (atomic lease, never twice), streamed in batches of 500, retried with backoff; a daily scheduled run is the safety net | Integration `4-api`: two concurrent claims, exactly one wins; job completes and recalculates all open orders |
| Per-server caching | One shared document holds lab-wide conditions; every server reads the same copy; background jobs keep queue counts current | `labStatus.ts`; integration `4-api` |
| No load testing | `scripts/loadtest.mjs`: patient polling, board refresh and tube scans under concurrency, results written to `loadtest-results.md` | Run on 17 Dec 2026: zero errors in all three scenarios. Numbers and what limits them in "Load test results" below |

## Load test results

Run on 17 Dec 2026 (`npm run loadtest`): a production build (`npm start`, one Node process) on a Windows laptop, against a MongoDB Atlas **free cluster** used only for testing (`swalab_test`). 20 concurrent connections, 20 seconds per scenario, 40 orders registered first.

| Scenario | Requests/s | p50 ms | p97.5 ms | p99 ms | Requests | Errors | Non-2xx |
|---|---|---|---|---|---|---|---|
| Patient tracking page (polling with ETag) | 39 | 486 | 774 | 954 | 780 | 0 | 719 |
| Staff board refresh (technician, background) | 11 | 1546 | 3190 | 3212 | 220 | 0 | 0 |
| Tube scans (transaction + audit chain each) | 7 | 2614 | 5789 | 6004 | 130 | 0 | 0 |

**What it shows**

- **Correct under concurrency.** 130 tube scans from 20 connections at once, each one a MongoDB transaction that also appends to the order's audit hash chain: zero errors, zero failed requests. Scans were spread over 80 tubes on 40 orders, so two scans on the same order at the same moment were likely; when that happens they compete for the same place in its chain and the loser retries on fresh data. A scan that still failed after 3 tries would return 503, and none did. Repeat scans of a tube that was already received are answered "already received" and are still recorded in the audit log.
- **Polling is cheap.** 719 of 780 tracking-page requests were `304 Not Modified`: the page had not changed, so no body was sent.

**What limits the numbers**

Atlas free clusters allow at most **100 database operations per second** and slow the connection down above that (Atlas documentation, "Atlas Free Cluster Limits"). All three scenarios level off close to that ceiling once the number of database calls per request is counted:

| Scenario | Requests/s | Database calls per request (estimate from the code) | Approx. operations/s |
|---|---|---|---|
| Tracking page | 39 | about 2 (token lookup, order read) | about 80 |
| Board refresh | 11 | about 7 (session, page query, lab state, ...) | about 80 |
| Tube scan | 7 | about a dozen (session, duplicate check, order read and write, chain counter, audit insert, commit, job) | about 85-90 |

Three very different workloads stopping at the same operation rate points to the database tier, not the application. The latencies are mostly requests queueing behind that cap, plus the network trip from the laptop to Atlas. The per-request counts are estimates from reading the code; Atlas → cluster → Metrics → Opcounters during a run shows the actual rate.

**In context:** even capped, 7 scans per second is about 25,000 an hour; a single lab scans a few tubes a minute.

**Next steps to scale, in order:** a dedicated cluster (removes the cap); the app deployed in the same region as the database (shorter round trips); then fewer database calls per scan (for example, reading the order and the chain counter together).

## What is still not done, stated plainly

- **Database-level append-only** needs one manual step in Atlas (a custom role). The app-level guard and the hash chain work without it. Steps in SECURITY.md.
- **Polling, not push.** Vercel serverless functions can't hold long-lived connections, so updates use cheap incremental polling rather than WebSockets or server-sent events. A dedicated real-time service would be the next step at larger scale.
- **Key rotation** for `DATA_KEY` is designed for (versioned ciphertext) but has no rotation script yet.
- **No Content-Security-Policy header yet**: it needs per-request nonces for Next.js inline scripts.
- **Load test numbers** come from a laptop against Atlas's free cluster, which is capped at 100 database operations per second. They show correctness under concurrency and where the limit sits, not production capacity.
