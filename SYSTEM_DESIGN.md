# SwaLab: system design and failure points

Version 2 (16 Dec 2026). After the first review I went back over the design looking for places where it breaks: things done twice, done out of order, done by the wrong person, done offline, or done on the wrong tube. This document lists 43 of them: 28 in how the lab works, and 15 in how the system behaves when it runs for real (load, time, attacks, infrastructure, law), what the system does in each case, and whether that is **built**, **partly built** or **planned**.

## Version 3: after the engineering review

The SwaVid engineering review pointed out production-readiness gaps in authentication, sessions, authorization, data protection and API scalability. All of them are fixed; [PROOF.md](PROOF.md) maps each point to the change and to the unit, integration or load test that proves it, and [SECURITY.md](SECURITY.md) describes the threat model, secrets and the one manual Atlas step. In short:

- PINs: random salt, tuned async scrypt, secret pepper, rate limits.
- Sessions: opaque tokens, server-side idle and absolute expiry, per-device policies, revocation.
- Least privilege: capabilities, and a separate response shape for each role.
- Data: encrypted contact details, hashed link tokens, hidden PIN hashes, and a hash-chained audit log the app can't edit.
- API: strict schemas, cursor pagination, incremental refresh and ETags, a background job queue, shared lab state, indexes and a load test.

## What changed from version 1

| Version 1 | Version 2 | Why |
|---|---|---|
| One barcode per order | One barcode per **tube** (`LAB-261216-0004-EDTA`, `-SST`, `-URN`) | A thyroid + blood count + urine order is three physical containers. A bad urine pot must not block the blood tests |
| A rejected sample reset the test | Rejected tube keeps its history; a **new barcode** (`-EDTA2`) replaces it | The record of what went wrong is evidence; overwriting it loses it |
| `checking → done → released` | `result ready → verified → authorised → released`, per test | "Technician checked it", "doctor approved it" and "patient has it" are different facts, done by different people |
| Report released when every test was done | Each test can be sent **as soon as it is approved** (lab setting can switch this off) | A blood count shouldn't wait two days for a urine culture |
| Scans changed the order directly | Every action is an **event** with an id, a device time and a person, applied in a database transaction and stored in an append-only log | Retries, offline sync, two people at once and "who did this?" all need it |
| No login | Staff sign in with ID + PIN; the **server** checks the role on every action | The screen hiding a button is not security |
| A single report time that could jump around | A **1-hour window** that only moves when the estimate leaves it | A time that changes on every refresh is worse than no time |
| QR lookup: sample ID + last 4 digits | Same, plus **rate limiting**, links that can be **revoked** and that **expire** 30 days after release | Last 4 digits are only 10,000 guesses |

## How it fits together

```mermaid
flowchart LR
  subgraph Devices
    D[Desk: register, correct phone]
    S[Scan stations and collection phones<br/>offline queue on the device]
    R[Review: verify, approve, send]
  end
  D -->|POST /api/orders| API
  S -->|POST /api/events<br/>eventId + deviceTime| API
  R -->|POST /api/events| API
  API{{Server: sign-in check,<br/>role check}} --> W[applyEvent<br/>pure state machine]
  W -->|one transaction| O[(orders)]
  W -->|same transaction| E[(events log<br/>append-only)]
  O --> P[Patient tracking page<br/>stable 1-hour window]
  O --> B[Desk board]
  E --> H[History / audit view]
```

**One rule engine.** All workflow rules live in one pure function, `applyEvent(order, event)` in `src/lib/workflow.ts`. It takes the current order and one event and returns the new order plus an answer (done / refused / nothing to do). It has no database or network code, so every rule is unit-tested directly (`workflow.test.ts`, 19 tests). The API route only does: who is this, have we seen this event before, load, apply, save, log.

**Lab-wide conditions.** Some problems affect many orders at once: an analyser down, a batch run cancelled, the lab closed for a festival, a long queue. These are stored once (Lab status page) and every estimate takes them into account. When one is reported, every open order's patient window is recalculated **once, at that moment**, and the reply says how many patients' times moved (in a real lab, each would get one update message; mocked here).

**Per-test states:**

```mermaid
stateDiagram-v2
  [*] --> registered
  registered --> collected: collect (identity check)
  collected --> in_lab: receive
  in_lab --> testing: load on machine
  testing --> result_ready: results out (version +1)
  result_ready --> verified: technician verifies
  result_ready --> in_lab: repeat test
  verified --> authorised: doctor approves this version
  verified --> result_ready: doctor sends back
  authorised --> released: send to patient
  verified --> result_ready: correct result (new version)
  authorised --> result_ready: correct result (new version)
  released --> result_ready: correct result (new version)
```

Tubes have their own state: `registered → collected → received`, or `flagged` (waiting for a decision) or `rejected` (replaced by a new tube).

## The 43 failure points

Status: **Built** = in the code and tested; **Partly** = the main case is handled, a gap is noted; **Planned** = designed here, not built.

### A. Samples and tubes

| # | What can go wrong | What the system does | Status |
|---|---|---|---|
| 1 | One slow test (a 48-hour culture) holds back results that are ready | Each test is approved and sent on its own; the patient sees "2 of 3 results sent". Labs that prefer one complete report switch `LAB_POLICY.partialRelease` off, and sending is refused until every test is approved | Built (test 1) |
| 2 | An order needs several containers (EDTA tube, serum tube, urine pot) | Registration creates one barcode per container type, ending in the tube code (`-EDTA`, `-SST`, `-URN`) so staff can tell the tube at a glance. The code names the container, never the test, so a label someone sees in the waiting room says nothing about what was ordered; each test is linked to its tube; scanning a tube moves only that tube's tests; the desk prints one label per tube. After each collection scan the agent is told which of the patient's tubes are still to collect, and the board shows tubes "not collected yet" | Built (tests 2, 2) |
| 3 | A tube is unusable and has to be taken again | The tube is marked rejected (with reason and who), never deleted. A replacement tube `-EDTA2` is created and linked both ways (`replaces` / `replacedBy`). Only tests not yet verified move to it; results already checked are kept. The old label is refused from then on. The replacement must be collected (with the identity check) before the lab can use it. The patient sees "we need a fresh sample" and no time | Built (tests 3, 3) |
| 4 | The same tube is scanned twice, scanned at a station it already passed, scanned too early, or a wrong code is typed | Second scan: "already recorded", nothing changes. Earlier station: never moves a test backwards. Later station (someone forgot to scan): skipped steps are filled in, marked "scan missed" and named on the board. Unknown code: refused with a clear message, and the refusal is logged | Built (tests 4, 4, 4) |
| 5 | Two people act on the same order at the same moment (two stations, or desk and doctor) | Read, rule check, save and log run in one MongoDB transaction. If two overlap, MongoDB detects the clash and one transaction retries on the fresh data, so neither change is lost | Built. Tested by hand on Atlas: two different scans on the same order fired at the same instant were both kept |
| 6 | A request times out and the device sends it again, so it arrives twice | The device creates the event id (`crypto.randomUUID()`) before sending. The server stores events under that id; a second copy gets the first answer back and changes nothing | Built. Tested by hand on Atlas: the same scan fired 5 times at once was applied once; the other 4 were answered as repeats |

### B. Estimates

| # | What can go wrong | What the system does | Status |
|---|---|---|---|
| 7 | A machine is overloaded or breaks down | **Queue:** the system counts tubes waiting at each analyser and, from its tubes-per-hour, turns that into a wait (30 tubes at 40 an hour = 45 minutes, not the usual 30). **Breakdown:** a technician reports "Haematology analyser down until 1 PM" on the Lab status page. Its tests wait for that time (tests already running are assumed to run again), are shown as "analyser down" rather than "stuck", and patients see why. When the repair time passes without an update, the page asks for a new time | Built (tests 7, 7) |
| 8 | A sample misses a batch cut-off, or a batch run is cancelled | Missing a cut-off: the estimate moves to the next run (thyroid 2 PM → 8 PM → next morning). Cancelled run: a technician picks it from the list of upcoming runs and gives a reason; every test waiting for it moves to the next run. It can be switched back on | Built (eta tests 2, 3, test 8) |
| 9 | The time shown to the patient jumps back and forth on every refresh | The patient sees a 1-hour window (rounded up to the half hour) that is stored and only changes when the new estimate falls outside it (later than its end, or more than an hour earlier). Each change is counted; the page says "later than we first said". While a tube waits for a new sample or a decision, no window is shown at all | Built (test 9) |

### C. Home collection and transport

| # | What can go wrong | What the system does | Status |
|---|---|---|---|
| 10 | The collection agent's phone is offline, or its clock is wrong | Scans wait in a queue on the device with their own time and are sent in order when the connection returns (every 20 s and on reconnect; a banner shows how many are waiting). The server keeps the device time unless it is more than 5 minutes in the future or before the order existed; then it uses its own time and notes it in the history | Built (test 10). Each queued scan remembers who recorded it and is only sent under that person's sign-in, so a shared phone can't put scans under the wrong name (the server refuses a mismatch too). Queue is per device and per browser: if the phone is lost before syncing, those scans are lost (planned: a "not synced" warning at end of shift) |
| 11 | Offline events arrive in the wrong order ("received" before "collected") | Each event is applied with its own time. The lab's scan first fills in "collected" as missed; when the agent's collection arrives later, it replaces that with the real time and person (and the identity check is done). A late event never moves a test backwards | Built (test 11) |
| 12 | A tube got too warm, leaked or took too long in transit; who decides it is unusable? | Anyone handling it (collection agent, desk) can **flag** it with a reason from a list. A flagged tube cannot be received or tested. Only a technician or doctor can confirm it **unusable** (new sample) or **clear** the flag. The patient sees "the lab is checking the condition of your sample" | Built (test 12) |

### D. Medical safety

| # | What can go wrong | What the system does | Status |
|---|---|---|---|
| 13 | The doctor isn't satisfied with a verified result | The doctor can **send it back** to the technician for re-checking, without re-running the test. Re-running is a separate technician action ("repeat test") | Built (test 13) |
| 14 | A tube is put on the wrong patient | At collection, the patient says the last 4 digits of their phone; a mismatch is refused and logged. A tube that reaches the lab **without** a collection scan is accepted (it is physically there, and an offline collection may still be syncing) but **held**: it can't be loaded or tested until someone confirms the patient's digits (the late offline scan, or a technician asking or calling the patient). The board lists held tubes first and the patient sees "the lab is making a quick check" with no time | Built (tests 14, 14) |
| 15 | Someone approves or sends a result they are not allowed to | The server checks the signed-in person's role on every event, whatever the screen shows: only a technician verifies, only a doctor approves, only desk or doctor send. Sending is refused unless the doctor approved the **current** result version | Built (tests 15, 15) |
| 16 | A result is corrected after it was verified, approved or even sent | Correcting needs a reason and creates a new result version. Earlier verification and approval stop counting; it must be checked and approved again. If it was already sent, the order is no longer "complete", the patient page says a corrected result is coming, and the history shows what changed and why | Built (test 16) |
| 17 | Someone presses Send twice | Sending the same version again does nothing ("already sent") | Built (test 17) |
| 26 | A result is dangerously abnormal ("critical", e.g. potassium 7.1) and waiting in the normal queue could harm the patient | A technician or doctor marks it critical with the value. It jumps to the top of the board and the review screen in red. The report **can't be sent** until someone logs who was phoned (e.g. "Dr. Mehta, referring doctor; read back"), by whom and when. The patient page never shows it | Built (tests 26, 26) |
| 43 | Two people act on the same result with different views of it: the doctor approves v1 on screen while the technician has corrected it to v2; or a repeat is requested on a result that has since been re-run | Every decision on a result carries the version that was on screen. If the result has changed since, the decision is refused ("you saw v1, it is now v2"), nothing changes, and the refusal is logged. Event ids stop **duplicate** processing; transactions stop **lost updates**; this stops **conflicting decisions** | Built (tests 43, 43) |

### E. Access and privacy

| # | What can go wrong | What the system does | Status |
|---|---|---|---|
| 18 | Someone guesses the QR lookup (order numbers run in sequence, last 4 digits are 10,000 options) | 5 wrong tries per 15 minutes per device and per order number, then "too many tries". The error never says which part was wrong. Counts are stored in the database so they hold across servers. Staff sign-in is limited the same way. **Trade-off:** limiting by staff ID means someone could lock a colleague out for 15 minutes on purpose; the owner can see it in the logs | Built (not unit tested: needs a database) |
| 19 | The phone number was typed wrong, so a stranger got the tracking link | The desk corrects the number: a new link is sent, and the old link answers "this link is no longer valid" from that moment | Built |
| 20 | A staff member leaves | The owner switches the account off. The sign-in cookie only holds the staff ID; the server re-reads the account on every request, so it stops working on the very next click. Past actions stay under their name | Built |
| 27 | Someone uses a doctor's open session on a shared lab PC to approve or send results in the doctor's name | Approving, sending and correcting a result need the person's **PIN again** at that moment; wrong PINs count toward the same 15-minute lock as sign-in and are logged (the PIN itself never is). These sign-offs need a live connection and are never saved offline. Shared lab PCs sign out after 15 minutes without activity (scanning counts as activity); collection phones are personal and often offline, so they stay signed in | Built (tests 27 ×3; the server-side PIN check is tested by hand) |
| 21 | "Who released this?" / "Why did this change?" | Every event, accepted **or refused**, is logged with who, which tube or test, the device time, the server time and the answer. Events are never edited or deleted. The board's "History" button shows the log; events synced late are marked | Built |
| — | Tracking links live forever | A link stops working 30 days after the whole order is released (`LAB_POLICY.linkDaysAfterRelease`) | Built |

### F. Operations

| # | What can go wrong | What the system does | Status |
|---|---|---|---|
| 22 | Billing and testing disagree (a test is added or cancelled at billing but not in the lab, or the other way round) | **Planned.** Billing is the source of truth for what was ordered. An "order changed" event from billing adds or cancels tests (a cancelled test is kept, marked cancelled, never deleted); a daily check lists orders where billed tests and lab tests differ | Planned |
| 23 | The second location opens | **Planned.** A site code in the order number with its own daily counter (`NORTH-261216-0003`), a per-site transport time in the estimate, a "received at main lab" step for samples sent between sites, and a site filter on the board. Events already carry the station, so the log shows where each step happened | Planned |
| 24 | The lab's own internet goes down | Scan stations queue on the device like home collection (case 10), so scanning continues. **Gap:** registration and review need the server. Planned: a "lab offline" mode where the desk keeps writing paper labels from a pre-printed range and enters them later | Partly |
| 25 | Work happens overnight, on Sundays, on a holiday, or when the doctor isn't in | Machines may run overnight. Checking and sending happen in staff hours (7 AM–9 PM, Sunday 7 AM–1 PM); doctor approval only in the pathologist's hours (9 AM–7 PM, Sunday 9 AM–12 PM). The owner can close the lab for a day (e.g. Diwali) and nothing staff-run is planned that day. Nothing is "stuck" just because nobody is on duty. **Planned:** a per-day doctor rota instead of fixed hours | Built (eta tests 5–8, 10–11, tests 25, 25) |

### G. Running it for real: scale, time, attacks, infrastructure

These came from reviewing the system the way it would actually be operated: many patients polling, months of data, people trying to abuse it, and the infrastructure failing.

| # | What can go wrong | What the system does | Status |
|---|---|---|---|
| 28 | On a busy day the board showed only the newest 100 orders, so the **oldest open orders (often the stuck ones) silently disappeared** | The board loads every open order, oldest first, plus orders finished in the last 36 hours | Built (was a bug) |
| 29 | The desk double-clicks Register, or the request times out and is retried: **two orders, two messages** to the patient | The register form sends a one-time request id; the database keeps it unique. A repeat returns the order already made and says so | Built (was a bug) |
| 30 | Everyone in the waiting room shares the lab's Wi-Fi address, so **one person's typos lock every patient out** of the QR lookup | The strict limit (5 per 15 minutes) is per order number, which is what an attacker has to guess against; the per-address limit is looser (30) | Built (was a bug) |
| 31 | The tracking link is a secret in the URL: it can leak to other sites as the "referrer", be cached, or end up in search results if someone posts it | Tracking pages send no referrer, are marked "don't index" and "don't cache". All pages refuse to be shown inside another site's frame | Built (checked on a running server) |
| 32 | Hundreds of patient pages refreshing every 10 seconds overload the database, or use up the free tier's connection limit | Lab-wide conditions are cached for 15 seconds per server (cleared at once when someone changes them); each server keeps at most 5 database connections and gives up after 8 seconds instead of hanging | Built |
| 33 | An order the patient never came back for stays "open" for ever: it clutters the board and its tube counts as waiting at the analyser | Only orders from the last 3 days count toward analyser queues. **Planned:** close abandoned orders after a set time, with a reason, kept in the history | Partly |
| 34 | Sensitive tests (e.g. HIV, pregnancy) are named in the WhatsApp message and on the tracking page, which anyone holding the phone or the link can read | **Planned:** a "sensitive" setting per test; such tests appear as "Confidential test" in messages and on the tracking page (the mocked catalog has none yet) | Planned |
| 35 | Data loss: the Atlas free tier has **no automated backups** | **Planned:** a paid tier with continuous backup, or a nightly export, plus a restore drill. Unacceptable for real patient data | Planned |
| 36 | Changing the data structure on a live system (for this version I wiped the test data) | **Planned:** a schema version on each order and one-off migration scripts, run and checked before each release | Planned |
| 37 | If no session secret is set, sign-in cookies are signed with a key derived from the database address | Fixed in version 3: sessions are opaque server-side tokens (no signing secret at all), and the secrets the server does need (`PIN_PEPPER`, `DATA_KEY`) are required, with no fallback | Built |
| 38 | Patient data kept for ever (India's Digital Personal Data Protection Act expects a purpose and a retention period) | Already minimal: no names, no results, masked phone numbers on screens. **Planned:** a retention period after which phone numbers are removed from old orders, and a way to act on a deletion request | Planned |
| 39 | A critical result isn't phoned for an hour, or an analyser's repair time passes, and **nobody is looking at the board** (night shift) | Both are shown at the top of the board. **Planned:** alert the person on call by SMS or push if a critical result isn't phoned within 15 minutes | Partly |
| 40 | Scans saved offline are lost if the phone is lost, or the browser clears the site's storage | **Planned:** an end-of-shift warning when scans haven't synced, and the board showing tubes "collected on a device, not yet synced" | Planned |
| 41 | Times are worked out in Indian time only; a second location in another country would be wrong | Fine for one city. **Planned:** a time zone per site (with case 23) | Planned |
| 42 | A test is repeated again and again with no one noticing | Each repeat is in the history. **Planned:** after 2 repeats, the doctor is asked to look before another run | Planned |

## How I checked it

- **45 unit tests** (`npm test`): 24 on the workflow rules above, 17 on estimates (including queues, analysers down, cancelled runs, doctor hours and closed days), 3 on PIN sign-off and idle sign-out, 1 on patient privacy (the patient page never contains the phone number, tracking token, tube barcodes, staff names or internal notes).
- **Mutation checks:** I removed each rule one at a time: the role check, the identity check, the "approved version" check, the identity hold, the analyser-down wait, cancelled runs, queue length, closed days, doctor hours, the critical-result gate, the PIN list and the version check on decisions. Each removal turned at least one test red, and putting it back turned everything green.
- **By hand against MongoDB Atlas:** two scans on the same order fired at the same instant from the browser console (both kept), and one scan fired 5 times at once (applied once, 4 answered as repeats). Rate limits and revoked links are covered by the manual checks in the README ("Try the failure cases"). Automated API tests against a throwaway database are the next step.

## What I would build next, in order

1. Adding or cancelling a test after registration, kept in the history (a patient adds a test at the counter).
2. Report delivery failures: a bounced WhatsApp or email marked "not delivered", resent or switched to another method.
3. "Lab offline" mode for registration with pre-printed labels (case 24).
4. Billing as the source of truth for the order (case 22).
5. A per-day doctor rota instead of fixed doctor hours (case 25).
6. Automated API tests against a throwaway database for cases 5, 6, 18 and 27.
7. Second location (case 23).
