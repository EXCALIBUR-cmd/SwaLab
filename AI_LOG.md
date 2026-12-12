# AI log

Where AI helped, where it was wrong or weak, and what I did about it.
AI used: Claude (planning, code drafts, debugging help). I made the product decisions, ran every test myself in the browser, and reviewed each change before keeping it.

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
- **Staff login and roles:** I raised it. I chose not to build it in this time box and documented it, because a half-built login would look like security without being security.
- **Polling instead of WebSockets:** I chose the simpler option on purpose; a 10-second refresh is enough here.

## Testing

- I chose which behaviours to test (following Matt Pocock's `tdd` skill: test only at agreed public seams). 13 unit tests cover the estimate rules (batch runs, staff hours, short Sunday, weekend cultures, delays, "stuck") and patient-page privacy.
- Expected times are worked out by hand from the mocked timings, not recomputed with the code's formulas, so a test can disagree with the code.
- The code existed before these tests, so they are regression tests, not test-first. To check they can actually fail, I broke the code on purpose six ways (e.g. treating Sunday like a weekday, ignoring staff hours, leaking the tracking token). Each break turned at least one test red.
- API safety rules (release blocked, unusable tube blocked, QR lookup) were tested by hand in the browser; API tests against a test database would be next.

## UI improvements after testing

- Patient page: parcel-style timeline with the time of each step; a step filled in after a missed scan shows no time, because we don't know when it really happened.
- Clearer labels: "Result checked by" on each test and "Full report sent to you by" at the top (I had been confused by two different times myself).
- Honest "running a little behind" note on the patient page when a test is stuck.
- Desk board: urgent samples first (new sample needed, stuck, ready to release), and search by sample ID or last 4 phone digits for when a patient calls.
- Scan station: a beep for OK and a double low beep for refused, since gloved staff often aren't looking at the screen; the check desk explains why there's nothing to check.
