# Free Stack: Cloudflare Workers + D1

Chosen $0 stack. Figures are from memory: re-check Cloudflare's current limits before relying on them.

## Stack

| Layer | Choice | Notes |
|---|---|---|
| Runtime | Cloudflare Workers | V8 isolates, autoscaling, no cold-start concern, no servers to manage |
| Framework | Hono (+ built-in JSX) | ~14 KB, server-rendered HTML. Replaces Express, which does not run reliably on Workers |
| Database | D1 (SQLite) | Use raw SQL or Kysely. No heavy ORM. `better-sqlite3` is not usable on Workers |
| Interactivity | Plain TypeScript in the browser | Collision checks and drag and drop run client-side. The server checks again on save |
| Styling | Tailwind, built with the CLI to one static CSS file | No Play CDN in production |
| Auth | Google OIDC (`arctic` or hand-rolled with Web Crypto) | Check `hd` claim and email domain server-side. Store only the email |
| Sessions | Signed cookie (HMAC) plus a key on the user row | No DB read for public pages, no extra read elsewhere |
| Scheduled jobs | GitHub Actions | Weekly catalog update from ICUMap, published through a pull request |
| Backups | D1 Time Travel + periodic export to R2 | R2 free tier is ~10 GB |
| Static files | Workers static assets | CSS, JS and the course catalog. Do not count against dynamic request limits |
| Abuse control | Rate limiting binding `WRITES`, 30 changes a minute per account | On plans and records. Ratings have a daily limit in the database. It counts per Cloudflare location and is approximate |

## Free-tier limits to design around (verify)

- ~100k Worker requests/day (dynamic requests only).
- ~100k D1 row writes/day, ~5M row reads/day, ~5 GB storage.
- Per-request CPU time is small on free (~10 ms). Keep the graduation check cheap or precomputed.
- Bundle size limit is ~3 MB compressed on free.
- At the limit, requests fail. Nothing bills.
- Observability (logs, traces, issue detection) is on in production and previews: logs at 100% sampling, traces at 10%. `redact_query_string` is true, so query strings stay out of logs. `invocation_logs` is false: those entries can hold the IP address, which the privacy page says is not stored. The free allowance is 0.5 GB a day, shared by logs and traces and kept 7 days. Past the cap, logs and traces are dropped but the app keeps running. At peak, lower `head_sampling_rate` for logs if the cap is reached. Never log emails, tokens or comment text.

## Surge design rules

- Serve the course catalog as static files. Reading it never runs the Worker.
- No polling. Add new data to a request the page already makes.
- Batch writes: save the timetable on "done", not on every drag.
- Enforce collision rejection and one-rating-per-user-per-course in the database with `db.batch()` transactions and unique indexes, not in app code.
- D1 writes go to a single primary region: set a location hint close to ICU users.
- No in-memory state across requests. Shared state lives in D1, KV or a Durable Object.

## Fallback

If the free quota is exceeded during registration week, terminate. cannot pay, unfortunately.

## Local development

`wrangler dev` with a local D1. Playwright tests run against it.
