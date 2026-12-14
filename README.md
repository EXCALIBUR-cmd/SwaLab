# SwaLab: parcel-style tracking for lab reports

**Scenario B: Diagnostic lab.** Live demo: [swa-lab.vercel.app](https://swa-lab.vercel.app/) · All patients, phone numbers and test timings are **mocked**. No messages are actually sent.

## The problem 

Patients get anxious waiting for reports and keep calling the help desk, but the desk can't answer them: nobody records where a sample is, so the delivery time it gives is a guess. Reports are slow partly because analysis takes time, and one sample often has several tests that finish at different times because some run only in fixed batches, and some get repeated. I can't make tests run faster, but I can make the wait **visible and honest**, like tracking a parcel in a shopping app.

**Primary user:** the patient, through a tracking link. The front desk opens the same page when someone calls instead of guessing.

## How it works

```mermaid
flowchart LR
  A[Front desk registers sample] -->|WhatsApp/SMS with tracking link| P[Patient tracking page]
  A --> L[Barcode label on tube]
  L --> S[Scan at each step: collection, reception, machine load, results out]
  S --> C{Technician check}
  C -->|Result OK| R[Release desk, after doctor sign-off]
  C -->|Repeat test| S
  C -->|Tube unusable| N[Patient asked for a new sample]
  S --> E[Estimate recalculated from where each test really is]
  E --> P
  E --> B[Desk board: stuck samples, missed scans, ready to release]
  Q[QR poster in waiting room] -->|Sample ID + last 4 phone digits| P
```

1. **Register:** the desk picks tests and delivery (WhatsApp, SMS, email or collect at lab). The patient instantly gets a tracking link listing the tests in plain words. Double registrations get a warning.
2. **Scan:** whoever already does each step scans the tube; one scan moves only the matching tests. Missed scans are filled in and named on the board; an unusable tube is blocked until a fresh sample is taken.
3. **Estimate:** per test, from its real stage, batch run times and staff hours. The report time is the slowest test plus release. Never a time in the past; no time at all while waiting for a new sample. The patient sees a parcel-style timeline with the time of each step, and an honest "running a little behind" note when a test is stuck.
4. **Release:** a deliberate human step, refused until every test is done.
5. **Desk board:** open samples with "stuck" (and where), "ready to release" and "call patient" flags.

**Privacy:** the patient page shows progress only, never results or phone numbers. Delivery is set only at the desk, not from the public link. The QR lookup also needs the last 4 phone digits, because sample IDs run in order.

## What I chose not to solve, and why

- **Staff login and roles:** essential (only the doctor should release), but a half-built login would look like security without being it.
- **Making tests faster or automating doctor review:** out of my control; a wrong report is worse than a late one.
- **Offline scanning for home collection, machine breakdowns, holidays, editing or cancelling orders:** real, but each is its own feature.
- **Real WhatsApp/SMS sending:** mocked; a real version would use an SMS gateway or the WhatsApp Business API.

## Assumptions

- Staff hours 7 AM to 9 PM, Sunday 7 AM to 1 PM; machines can run overnight. Festival closures not modelled.
- Test timings, batch times and step durations are made up (`src/lib/catalog.ts`); a real lab would supply them.
- Labels are already printed; each station is a scanner where the work already happens, so no extra staff.
- One order = one sample moving together through collection and reception.
- The second location opening in three months is a collection centre in the same city that sends samples to the main lab.

## How to run

Live: [swa-lab.vercel.app](https://swa-lab.vercel.app/). Try **Register → open the tracking link → Scan station**, scanning the sample ID at each station in order.
Locally: `npm install`, put `MONGODB_URI=<Atlas connection string>` in `.env.local`, `npm run dev`. `npm test` runs 13 unit tests (estimate rules, patient privacy). Stack: Next.js 16, TypeScript, Tailwind, MongoDB Atlas free tier, Vercel.

## With five more hours

1. Staff login with roles; release limited to the doctor.
2. API tests against a test database for the safety rules (currently tested by hand).
3. Rate limiting on the QR lookup, and tracking links that expire after release.
4. Home-collection source at registration (longer transport time) and offline scan queueing.
5. Editing or cancelling an order, and resending the link after correcting a wrong phone number.

- **Second location:** not built, but the design leaves room for it: a site code in the sample ID with its own daily counter (e.g. `NORTH-261214-0003`), a per-site travel time in the estimate, and a site filter on the desk board.

AI use and where it went wrong: see [AI_LOG.md](AI_LOG.md).
