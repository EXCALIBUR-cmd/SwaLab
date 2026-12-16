# SwaLab security

## What is protected, and from whom

| Asset | Threat | Main controls |
|---|---|---|
| Staff accounts | Guessing PINs online; cracking a stolen database offline; someone using a colleague's open session | Rate-limited sign-in; peppered, salted async scrypt; server-side sessions with idle and absolute expiry; PIN again for approve, send and correct; owner can end any session |
| Patient contact details | Database leak; staff seeing more than they need | AES-256-GCM per field, keys outside the database; staff see at most 2 phone digits |
| Tracking links | Leaked database handing out working links; guessed links; forwarded links | 192-bit random tokens, stored only as keyed hashes; revocation on phone correction; 24 h QR-lookup tokens; expiry 30 days after release; no-referrer and no-index headers |
| Results and sign-offs | Wrong person approving; decisions on a result they didn't see; tampering afterwards | Capabilities and per-event role checks on the server; result-version check on every decision; append-only hash-chained audit log |
| Availability | Heavy recalculation or polling slowing everyone down | Background job queue, pagination, incremental refresh, ETags, small connection pool |

## Secrets (required)

Generate fresh values for **each** environment (local, preview, production) and never commit them:

```
npm run secrets
```

| Variable | Purpose |
|---|---|
| `PIN_PEPPER` | Mixed into every PIN hash; without it, stolen hashes can't be cracked |
| `DATA_KEY` | 32 random bytes; separate keys for contact encryption, the search index and token hashing are derived from it |
| `CRON_SECRET` | Lets only Vercel Cron call `/api/jobs/run` |

The server refuses to handle requests if `PIN_PEPPER` or `DATA_KEY` is missing or too short. Changing `DATA_KEY` makes existing contact details and links unreadable, so treat it as permanent for an environment (rotation needs a re-encryption script, not built yet).

## Database-level append-only for the audit log (one-time Atlas step)

The app can't modify audit events (model hooks refuse) and the hash chain detects any change made around the app. To also stop changes at the database level:

1. Atlas, then **Database Access**, then **Custom Roles**, then **Add New Custom Role**, named `swalabApp`.
2. Add actions on database `swalab` (your database name):
   - collection `labevents`: `find`, `insert`, `createIndex` only;
   - all other collections: `find`, `insert`, `update`, `remove`, `createIndex`.
3. Edit the app's database user, remove built-in roles, and give it only `swalabApp`.
4. Keep a separate admin user (not used by the app) for maintenance.

## Running the proof yourself

1. Create a test database by putting a name ending in `_test` in a copy of your Atlas connection string, e.g. `.../swalab_test?...`. The integration tests refuse to run against any other name, because they delete data.
2. `MONGODB_URI_TEST="<that string>" npm run test:integration` (PowerShell: `$env:MONGODB_URI_TEST="<...>"; npm run test:integration`).
3. Load test: run a production build against the test database, then `npm run loadtest` (see README).
