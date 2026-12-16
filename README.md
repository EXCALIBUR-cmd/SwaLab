# SwaLab: parcel-style tracking for lab reports

**Scenario B: Diagnostic lab.** Live demo: [swa-lab.vercel.app](https://swa-lab.vercel.app/) · All patients, phone numbers and test timings are **mocked**. No messages are actually sent.

## The problem 

Patients get anxious waiting for reports and keep calling the help desk, but the desk can't answer them: nobody records where a sample is, so the delivery time it gives is a guess. Reports are slow partly because analysis takes time, and one sample often has several tests that finish at different times because some run only in fixed batches, and some get repeated. I can't make tests run faster, but I can make the wait **visible and honest**, like tracking a parcel in a shopping app.

**Primary user:** the patient, through a tracking link. The front desk opens the same page when someone calls instead of guessing.

## How it works

```mermaid
flowchart LR
  A[Front desk registers order] -->|WhatsApp/SMS with tracking link| P[Patient tracking page]
  A --> L[One barcode label per tube]
  L --> S[Scan at each step: collection with identity check, reception, machine load, results out]
  S --> V[Technician verifies or repeats]
  V --> D[Doctor approves this result version, or sends back]
  D --> R[Sent to patient, test by test]
  S -->|tube problem| F[Flag, lab decides: clear, or new tube -EDTA2]
  S --> E[Estimate from where each test really is]
  E --> P
  E --> B[Desk board: what needs a person first + full history]
  Q[QR poster in waiting room] -->|Order number + last 4 phone digits, rate limited| P
```

1. **Register:** the desk picks tests and delivery (WhatsApp, SMS, email or collect at lab). Each container type gets its own barcode (`LAB-261216-0004-EDTA`, `-SST`, `-URN`): the tube type, which lab staff recognise and which says nothing about the tests ordered. The patient instantly gets a tracking link listing the tests in plain words and a 1-hour window. Double registrations get a warning.
2. **Scan:** every action is an event with an id, the device time and the signed-in person. Collection asks the patient for the last 4 digits of their phone; a tube that reaches the lab without that check is held until it is done. Scans work offline and sync later; sending one twice changes nothing. Missed scans are filled in and named on the board.
3. **Sign-offs:** technician verifies, doctor approves, desk or doctor sends. Approving, sending and correcting need the person's PIN again. Each sign-off is tied to the result version it saw; a corrected result needs new sign-offs. A **critical** result goes to the top in red and can't be sent until someone logs who was phoned. Each test is sent as soon as it is approved (a lab setting can require the full report).
4. **Problem tubes:** anyone can flag a tube; only lab staff can declare it unusable. A new tube label (`-EDTA2`) replaces it and the old one is kept in the history.
5. **Estimate:** per test, from its real stage, batch run times, the queue at each analyser, staff hours and the doctor's hours. Lab-wide problems (analyser down, batch run cancelled, lab closed for a festival) are reported once on the **Lab status** page and move every affected estimate at once. The patient sees a 1-hour window that only moves when the estimate leaves it, and no time at all while a new sample is needed.
6. **Desk board:** what needs a person first (call patient, tube on hold or flagged, stuck, awaiting approval, ready to send), search by order, tube or last 4 digits, and a full history of every action, including refused ones.

**Security and privacy** ([SECURITY.md](SECURITY.md)): staff sign in with ID + PIN (salted, peppered, asynchronous scrypt). Sessions live on the server: lab PCs sign out after 15 idle minutes, and the owner can end any session. Every request is validated and permission-checked, and each role sees only the fields its job needs. Patient contact details are encrypted, and tracking links are stored only as hashes. The audit log is append-only and hash-chained. The owner can switch an account off and it stops working immediately. The patient page shows progress only: no results, phone numbers, barcodes or staff names. The QR lookup and staff sign-in allow 5 wrong tries per 15 minutes. A corrected phone number revokes the old link; links expire 30 days after release.

**Failure points:** [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md) goes through 43 of them (duplicates, out-of-order and offline events, two people at once, wrong patient, unauthorised release, corrected results, staff leaving, second location and more), and says for each whether it is built, partly built or planned.

## What I chose not to solve, and why

- **Making tests faster or automating doctor review:** out of my control; a wrong report is worse than a late one.
- **Billing reconciliation, registration while the lab is offline, a doctor rota, the second location:** designed in SYSTEM_DESIGN.md, not built.
- **Real WhatsApp/SMS sending and real staff accounts:** mocked; a real version would use an SMS gateway or the WhatsApp Business API, and personal credentials.

## Assumptions

- Staff hours 7 AM to 9 PM, Sunday 7 AM to 1 PM; the doctor 9 AM to 7 PM, Sunday 9 AM to 12 PM; machines can run overnight. Holidays are set by the owner on the Lab status page.
- Analyser speeds (tubes per hour) are made up (`src/lib/catalog.ts`).
- Test timings, batch times and step durations are made up (`src/lib/catalog.ts`); a real lab would supply them.
- Labels are already printed; each station is a scanner where the work already happens, so no extra staff.
- One tube per container type; tests that share a container share a tube.
- The second location opening in three months is a collection centre in the same city that sends samples to the main lab.

## How to run

Live: [swa-lab.vercel.app](https://swa-lab.vercel.app/). Sign in with a demo account (listed on the sign-in screen; all mocked):

| Staff ID | Role | PIN |
|---|---|---|
| D1 | Front desk | 1111 |
| C1 | Home collection | 2222 |
| T1 | Technician | 3333 |
| R1 | Doctor | 4444 |
| O1 | Owner | 5555 |

Happy path: **D1** registers an order → open the tracking link → **C1** or **T1** scans each tube at collection (enter the last 4 phone digits), reception, then the section's "loaded" and "results out" → **T1** verifies in Review & release → **R1** approves and sends.

Try the failure cases: scan a tube twice; scan at "results out" before reception; enter wrong last 4 digits at collection; as **C1**, flag a tube and try to declare it unusable; as **D1**, try to approve; send a result, then correct it as **T1**; turn Wi-Fi off on the scan station, scan, turn it back on; correct the phone number and open the old link; enter wrong digits 6 times on the QR lookup page; as **O1**, switch off T1 while T1 is signed in elsewhere; scan a tube at Lab reception without collecting it first (it is held), then confirm it at Collection; as **T1**, report the Haematology analyser down on Lab status and watch the patient's window move once; as **T1**, mark a result critical, then try to send it as **D1** (refused until the call is logged); try to approve as **R1** with a wrong PIN.

Approving, sending and correcting a result ask for the person's PIN again.

Locally:
1. `npm install`
2. `npm run secrets`, then copy the output and your `MONGODB_URI` into `.env.local` (see `.env.example`). The same three secrets go into Vercel, with different values per environment.
3. `npm run dev`

**Tests and proof** (details in [PROOF.md](PROOF.md)):
- `npm test`: 78 unit tests, no database needed.
- `npm run test:integration`: the real API against a MongoDB **test** database. Set `MONGODB_URI_TEST` to a connection string whose database name ends in `_test`; the suite refuses any other name because it deletes data.
- `npm run loadtest`: start a production build against the test database (`npm run build`, then `npm start` with `MONGODB_URI` set to the test database), then run this in a second terminal. Results go to `loadtest-results.md`.

Stack: Next.js 16, TypeScript, Tailwind, MongoDB Atlas, Vercel, zod.

AI use and where it went wrong: see [AI_LOG.md](AI_LOG.md).
