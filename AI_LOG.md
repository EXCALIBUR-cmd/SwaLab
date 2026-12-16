# AI log

Where AI helped, where it was wrong or weak, and what I did about it.
AI used: Claude (planning, code drafts, debugging help) and, in the second round, ChatGPT (an independent review of the design). I made the product decisions, ran every test myself in the browser, and reviewed each change before keeping it.

## Where AI was wrong or weak

| # | What AI produced | What was wrong | How it was caught | What I did |
|---|---|---|---|---|
| 1 | First full code draft | Used a Google font the build couldn't download, broke a Next.js 16 rendering rule on the tracking page (`useParams` outside `Suspense`), two React effects failed lint, and borders rendered black in Tailwind v4 | Build and lint, before I ran it | Fixed before use: system font, `Suspense` wrapper, effects rewritten, default border colour set |
| 2 | API routes and fetch calls | No error handling. A wrong database string showed "Unexpected end of JSON input" instead of the real reason, and a failed connection was remembered until a restart | My own setup mistake in `.env.local` exposed it | Every API route now returns a readable JSON error; pages read replies safely; a failed connection is retried |
| 3 | Example text in the scan box and the patient lookup page | Showed a realistic sample ID (`LAB-1211-0001`). AI thought this was only confusing. I saw it as a privacy issue: IDs run in order, so a real-format example teaches people how to guess other IDs | My testing | Replaced with neutral text ("Scan or type sample ID", "Sample ID from your SMS") |
| 4 | Report estimate | Ignored lab opening hours, so it promised reports at 11 PM when nobody is there to release them | Flagged as a known gap when the code was handed over; confirmed in my test (thyroid showed 11 PM) | Checks, doctor review and release only happen in staff hours (7 AM to 9 PM). I also asked for a shorter Sunday (7 AM to 1 PM) |
| 5 | Sample ID generation | Two bugs: two registrations in the same second could get the same ID, and IDs had no year, so the same date next year would collide | Edge-case review I asked for | Year added to the ID (`LAB-261211-0001`), and an atomic database counter so IDs can never repeat |
| 6 | Scan rules | Refused any out-of-order scan. If reception forgot to scan, the technician holding the tube was blocked | Edge-case review | A later scan fills in the skipped steps and marks them "scan missed"; the desk board shows where scans get missed |
| 7 | "Unusable sample" safety check | I deliberately scanned an unusable tube forward and it still passed. AI's first guess (field missing from the model) was wrong: the file was correct. The real cause was the dev server reusing the old, cached model, which silently dropped the new field | My deliberate failure test | Restarted the server, then added a line so development always reloads the model. Lesson: a safety rule that depends on a saved flag must be tested by trying to break it |
| 8 | Registration message | One long paragraph, the link overflowed the preview, and a 2-day test gave a "Monday" estimate with no explanation | My review of the preview | Separate WhatsApp and SMS layouts; tests that take a day or more get a one-line explanation |
| 9 | Missed-scan marker on the desk board | Showed only a count ("3 missed scans"), which says that something went wrong but not where | My testing | The tag and the station message now name the skipped scan points (e.g. "missed: Lab reception, Haematology loading"), so the owner knows which step to follow up |

## Decisions I made (and where I changed AI's suggestion)

- **The core idea** (parcel-style tracking for lab reports) was mine. AI helped me sharpen the problem: the desk can't answer patients because nobody records where each test is.
- **Patients choose report delivery** (WhatsApp, SMS, email or collect) at registration. AI pointed out that letting it be changed from the public link would let anyone redirect a report, so it can only be set at the desk.
- **Automatic link plus a QR poster** were my ideas. AI pointed out sample IDs are guessable, so the QR lookup also asks for the last 4 digits of the phone number.
- **Families sharing one number and double registrations** were my questions. Result: test names in the message (no patient names) and a duplicate warning the desk confirms.
- **Holidays:** I raised them. I chose to build the shorter Sunday and document festival closures instead of building them.
- **Staff login and roles:** I raised it. In the first round I chose not to build it, because a half-built login would look like security without being security. In the second round I built it properly: checked on the server for every action, with accounts that can be switched off.
- **Polling instead of WebSockets:** I chose the simpler option on purpose; a 10-second refresh is enough here.

## Testing

- (Round 1) I chose which behaviours to test (following Matt Pocock's `tdd` skill: test only at agreed public seams). 13 unit tests cover the estimate rules (batch runs, staff hours, short Sunday, weekend cultures, delays, "stuck") and patient-page privacy.
- Expected times are worked out by hand from the mocked timings, not recomputed with the code's formulas, so a test can disagree with the code.
- The code existed before these tests, so they are regression tests, not test-first. To check they can actually fail, I broke the code on purpose six ways (e.g. treating Sunday like a weekday, ignoring staff hours, leaking the tracking token). Each break turned at least one test red.
- API safety rules (release blocked, unusable tube blocked, QR lookup) were tested by hand in the browser; API tests against a test database would be next.

## UI improvements after testing

- Patient page: parcel-style timeline with the time of each step; a step filled in after a missed scan shows no time, because we don't know when it really happened.
- Clearer labels: "Result checked by" on each test and "Full report sent to you by" at the top (I had been confused by two different times myself).
- Honest "running a little behind" note on the patient page when a test is stuck.
- Desk board: urgent samples first (new sample needed, stuck, ready to release), and search by sample ID or last 4 phone digits for when a patient calls.
- Scan station: a beep for OK and a double low beep for refused, since gloved staff often aren't looking at the screen; the check desk explains why there's nothing to check.

## Second round: after the review

The review said the approach was fine but missed edge cases. I asked ChatGPT for an independent list of failure points in my design, to get a view that wasn't from the tool that helped write it. It came back with 25. I went through them with Claude and decided what to build and what to document.

**Accepted and built:** one barcode per tube; a new barcode when a sample is taken again (never overwrite history); separate verified / approved / sent states per test; approval tied to the result version; duplicate-safe events with ids created on the device; an append-only history of every action; offline scan queue with device times and a check for wrong clocks; out-of-order sync; staff sign-in with roles checked on the server; account switch-off; rate limiting on the QR lookup; revocable and expiring links; a stable time window instead of a single time.

**Accepted and documented, not built at first:** machine queue and breakdown modelling, cancelled batch runs, billing reconciliation, second location, a "lab offline" mode for registration, festival closures and doctor rota.

**Then built, after I asked to finish the partly-built cases:** queue length per analyser, analyser down with an expected repair time, cancelled batch runs, holiday closures, doctor hours separate from staff hours, and a hold on tubes that reach the lab without the collection identity check. A lab-wide change recalculates every affected patient's window once, at that moment. Billing, the second location, offline registration and a per-day doctor rota stay documented.

**Then, when I asked for everything that could still go wrong:** a further review found an audit-trail bug in the offline queue (row 17 below) and four gaps not covered anywhere. I chose to build the two that protect patients and accounts: critical results that must be phoned through before the report is sent, and PIN re-entry for approving, sending and correcting, with auto sign-out on shared lab PCs. Adding or cancelling a test after registration and handling a report that failed to deliver are documented as next steps. I accept that no system has zero edge cases; the goal was to fix the ones that hurt patients and be clear about the rest.

**A final review "as a senior system design engineer":** looking at load, time, attacks and infrastructure rather than lab steps. It found three real bugs (rows 18-20) and gaps that only show when the system runs for real: tracking links leaking through referrers or search engines, database load from polling, abandoned orders, backups, migrations, data retention and out-of-hours alerts. The bugs and the cheap fixes (security headers, caching, connection limits) are built; the rest are in SYSTEM_DESIGN.md section G with a plan.

**My decisions on the open questions:**
- Partial reports: send each test when it is approved (a lab setting can switch this off). A blood count shouldn't wait for a 2-day culture.
- Unusable samples: the collection agent can only flag; the lab confirms. The agent can see a warm tube, but only the lab can judge whether the result would be affected.
- Times shown to patients: a 1-hour window that only moves when the estimate leaves it.
- Scope: six core changes built and tested, everything else documented with a status.
- Tube labels: Claude's first version ended each tube barcode in a letter (`-A`, `-B`). I changed it to the tube type (`-EDTA`, `-SST`, `-URN`), which technicians recognise instantly. It names the container, not the tests, so labels still reveal nothing about what a patient was tested for.

**Where AI was wrong or weak this round:**

| # | What AI produced | What was wrong | How it was caught | What I did |
|---|---|---|---|---|
| 10 | The round 1 design (my plan, drafted with Claude) | Treated an order as one sample, one barcode, one "done" state. Fine for a demo, wrong for a lab | Reviewer feedback, then the ChatGPT review | Rebuilt around tubes, events and separate sign-offs (SYSTEM_DESIGN.md) |
| 11 | Offline collection sync | If the lab scanned a tube before the agent's offline collection arrived, the collection was ignored as "already collected", so the real time and the identity check were lost and the order stayed "identity not confirmed" | Writing the failure-point table and checking each claim against the code | The late collection now replaces the "scan missed" entry with the real time and person; a test checks it |
| 12 | Patient page | Showed a time per test as well as the overall window. The per-test times were not stabilised, so they would have reintroduced the jumping times the window was meant to fix | Review of the patient view | Per-test times removed; the patient sees one stable window plus each test's status |
| 13 | API error wrapper | Caught Next.js's own internal signal during the build and logged it as an error | Build output | The wrapper now passes Next.js's internal signals through (`unstable_rethrow`) |
| 14 | Rate-limit counter | Used a database update style that the installed Mongoose version rejects unless explicitly allowed | Checking the library before testing | Added the required option; moved the limiter into one shared file used by both the QR lookup and staff sign-in |
| 15 | Collection station | Added a second box (patient's phone digits) to the scan form. A browser only submits a form on Enter when it has a single box or a submit button, so pressing Enter did nothing | My testing | Added a "Record scan" button, so Enter works and phones without a scanner have something to tap |
| 16 | Collection with several tubes | Each tube is collected with its own scan, but after scanning the blood tube nothing said the urine pot was still outstanding, so it was easy to leave it uncollected | My testing (an order with a blood count and a urine culture) | The collection scan now lists the patient's tubes still to collect and keeps their phone digits for the next tube; the board shows "not collected yet" |
| 17 | Offline scan queue | Queued scans were sent under whoever was signed in when the connection came back. On a shared phone, the collector's scans could be recorded under the next person's name, making the audit trail wrong | A later review of what could still break | Each queued scan now carries who recorded it; it is only sent under that person's sign-in, and the server refuses a mismatch |
| 18 | Desk board query | Showed only the newest 100 orders, so on a busy day old open orders (often the stuck ones) would silently drop off the board | A review "as a senior system design engineer" that I asked for | Open orders are always all shown, oldest first, plus recently finished ones |
| 19 | Registration | A double click or a retried request could create two orders and send the patient two messages; the duplicate warning didn't cover two requests at the same instant | Same review | The form sends a one-time request id that the database keeps unique; a repeat returns the existing order |
| 20 | QR lookup rate limit | Limited per IP address, but a whole waiting room shares the lab's Wi-Fi address, so one person's typos would lock everyone out | Same review | Strict limit per order number, looser limit per address |
| 21 | Doctor approval and other decisions | Event ids stopped duplicate requests and transactions stopped lost updates, but a decision was checked against the result as it is now, not as the person saw it: a doctor with v1 on screen could approve a v2 they never saw | Preparing to defend the design against a "two technicians, a timeout and a retry" question | Each decision now carries the result version on screen; if the result has changed, it is refused and nothing changes |

**Testing this round:** 45 unit tests (24 new ones on the workflow rules, 5 on lab-wide conditions and 3 on PIN sign-off, numbered to match SYSTEM_DESIGN.md). I removed each rule one at a time (role check, identity check, approved-version check, identity hold, analyser-down wait, cancelled runs, queue length, closed days, doctor hours, critical-result gate, PIN list, version check on decisions) to make sure the tests notice; each removal turned at least one test red. When doctor hours were added, five existing report-time tests failed as expected; the new expected times were worked out by hand before running the code, and all matched. For the database-level rules I fired requests from the browser console at the same instant: two different scans on one order were both kept, and one scan sent 5 times at once was applied once (4 answered as repeats). Writing that test also exposed a gap Claude then fixed: two identical copies arriving at the very same moment could have returned an error instead of "already recorded". Rate limits and revoked links are checked by hand using the steps in the README.

## Third round: the engineering review

SwaVid decided not to move forward. Their engineering team gave specific feedback on production readiness: PIN hashing, sessions, least privilege, data protection and API scalability. I asked for that feedback, and it was accurate.

**Where the gaps came from.** Several came straight from code Claude wrote that I accepted without questioning:
- PIN hashing with a salt derived from the staff ID, default parameters and synchronous scrypt;
- a session secret that fell back to a value derived from the database string;
- an inactivity timeout that only the browser enforced;
- one shared order view for every role.

Claude treated these as demo shortcuts and didn't flag them as shortcuts. Some of the others (polling, per-server caching, recalculating inside requests) were prototype trade-offs that SYSTEM_DESIGN.md listed as "planned", and documenting a gap didn't count as fixing it.

**What I did about it.** I asked for every point to be fixed, and for proof, not just code. [PROOF.md](PROOF.md) maps each point to the change and the test. I also set a standing rule: no predictable values anywhere security depends on them, no silent shortcuts, and a security pass before code is handed over.

| # | What AI produced | What was wrong | How it was caught | What changed |
|---|---|---|---|---|
| 22 | PIN hashing | Predictable salt, default parameters, synchronous (blocks the server), no protection if the database leaked | Engineering review | Random salt, tuned async scrypt, secret pepper, startup refuses without it; tests prove each |
| 23 | Sessions | Signed cookie with fixed expiry; idle sign-out only in the browser; collection phones exempt; secret fallback | Engineering review | Server-side sessions with idle and absolute expiry per device, revocation, required secrets; background refreshes don't count as activity |
| 24 | One view for all roles | The desk saw analyser queues and estimate internals | Engineering review | A separate response shape per role, built from allowed fields only; tests check the exact fields |
| 25 | Staff screens | Showed the last 4 phone digits, which are the identity check itself | Found while fixing 24 | Staff see 2 digits, collectors none |
| 26 | Database | Contact details and link tokens stored as plain fields; PIN hashes returned by default; "append-only" log not enforced | Engineering review | Encrypted fields with a search index, hashed tokens, hidden PIN hashes, hash-chained log the app can't edit |
| 27 | API | Full polling, unbounded queries, bulk recalculation inside requests, per-server cache, little validation | Engineering review | Strict schemas, cursor paging, incremental refresh and ETags, a background job queue, shared lab state, indexes, load test |

**Testing:** 78 unit tests, plus an integration suite that calls the real API against a MongoDB test database, plus a load test. The integration and load tests need a database, so they run on my machine against Atlas, not in the AI environment.
