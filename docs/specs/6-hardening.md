# Milestone 6: optimization and hardening (plan)

Status: proposed.

## Goal

The app does the same things with less: fewer requests, fewer database writes, less code and less memory. It stays usable on registration day, and it holds up against someone who tries to break it.

Features do not change, except for the design work in phase 4 and where a measured UX problem or a security finding needs it.

## Out of scope

- New features beyond phase 4, and paid services.
- Load or attack tests against production, previews, Google, Cloudflare or ICU systems. All attacks run on a local copy with made-up accounts.
- Rewrites with no measured gain. An optimization that does not move a number below is not merged.

## Baseline (measured 2026-12-23, local)

| What | Now | Finding |
|---|---|---|
| Rows written to save an 8-course plan again | 25 | Every save deletes and reinserts all its courses |
| Rows written while building one 8-course plan, autosaved after each add | about 109 | The daily limit of about 100,000 rows is reached by roughly 900 students. **The tightest limit found so far** |
| The same save with the course ids in one row | 1 | Measured with a trial table |
| Script on the timetable page (gzip) | 45.2 KB | 29.8 KB of it is never used: `htmx` (16.8 KB) has no `hx-` attribute anywhere, and `app.js` (12.9 KB) only serves `data-sortable`, which no page has |
| Reading and checking the catalog on save | 3.2 ms cold, under 1 ms warm | Fine against the 10 ms limit. Leave it alone |
| Search over 465 courses | 0.3 ms | Fine. Drawing the cards has not been measured |
| Catalog file | 184 KB, 21 KB gzip | Cache headers are the platform default; none are set by us |
| `npm audit` | 0 vulnerabilities | Keep it there |

Not measured yet: browser memory, Worker CPU time on the real platform.

**Page timing (measured 2026-12-28, local, #228).** Chromium at 375 x 812, 4 times slower CPU, 562 ms delay per request, 1.5 Mbit/s down and 0.7 up. Largest contentful paint of the timetable, middle of 5 visits (a guest and a signed-in student are within 0.2 s of each other):

| Visit | Before | After |
|---|---|---|
| First | 2.8 s | 2.2 s |
| Second | 2.4 s | 1.2 s |

**Script (measured 2026-12-28).** 20.6 KB gzip. Milestones 4 and 5 added 4.5 KB, commit by commit, so the target is 22.5 KB.

## Security leads (from reading the code, to be confirmed by an attack)

| Lead | Why it matters |
|---|---|
| No Content-Security-Policy or other security headers are set in code | CONVENTION.md requires a strict policy. Without it, one injection bug is enough to act as the student, and the site can be framed |
| Sign-out only deletes the cookie. The session itself stays valid for up to 30 days | A copied cookie keeps working after sign-out, and there is no way to end it |
| Query strings are kept in the logs (`redact_query_string` is false), including the OAuth `code` and `state` | Sign-in values should not be in logs. PKCE limits the damage |
| No rate limit on any route | One script can use up the daily request or write limit, which takes saving down for everyone |
| Form bodies are read without a size limit on `/professor/request` | Wasted CPU and memory for each request |
| Session and sign-in cookies share one signing key and have no name bound into the signature | One cookie could be offered as the other. The shape check stops it today; it should not be the only defence |
| Page views trust the role in the cookie | A demoted user keeps seeing the old navigation. Routes that matter reload the user |

Already good: no SQL is built from text, page output is escaped, the browser code does not use `innerHTML`, the session cookie is `HttpOnly`, and Google access tokens are never stored.

## How a flood is survived

Request floods cannot be fully blocked on a free plan: refusing a request in the Worker still uses one. So the design goal is that **planning keeps working when the Worker is out of quota**.

1. The timetable page becomes a static file. Static files do not use the Worker's daily quota.
2. The page makes one call for everything personal: who is signed in, saved plans and the current period times. Today the page itself and the plans are separate requests.
3. If that call fails, the page uses the browser's copy of the plans and the last known period times, says so, and saves later.
4. Rate limits stop one account or address from using up the writes that everyone shares.

**Accepted:** a rating page reads one row for each rating of the course, so a very popular course uses the daily reads faster than any other page. The outcome is the one planned for above, and it takes a signed-in account. If courses get hundreds of ratings, store the totals instead.

This changes one choice in the milestone 4 spec, which puts period times inside the page the Worker renders. Milestone 4 should read them through one function, so only that function changes here.

## Targets

Results measured 2026-12-29 on the code of `develop` after #273, on a local copy. "Slow phone" is the profile under Baseline.

| What | Target | Result |
|---|---|---|
| Rows written per plan save | 1 to 2, down from 25 | Met: 2 for a new plan, 1 for a changed one, 0 when nothing changed |
| Worker requests for a guest who plans and never signs in | at most 1 | Met: 1 |
| Worker requests for a signed-in student building one plan | at most 5 | Met: 5, for changes up to 5 minutes apart in one visit (#227). Slower changes, or leaving and coming back, cost more |
| Script on the timetable page | at most 18 KB gzip, plus what milestones 4 and 5 add | Met: 20.75 KB of 22.5 KB |
| Script on every other page | 0 KB unless the page needs it | Met: 0 KB |
| Interaction to next paint, slow phone profile | under 200 ms | Met: 96 ms for the slowest of 11 kinds of tap and typing, 10 visits |
| Largest contentful paint, slow phone profile | under 2.5 s | Met: 2.2 s on a first visit, 1.3 s on a second |
| Memory after 200 term, plan and search changes | back within 10% of a warmed-up page after garbage collection | Met: 4 to 5% (7% with the script used for #230). See below |
| Lighthouse accessibility | 100 on every page | Met: 100 on every page a guest, student, professor and admin can open, phone and laptop. Open dialogs and refused forms were not scored |
| Confirmed security findings still open | 0 high or medium; low ones have an issue | Met: 0 high or medium. All attacks and one new round were run on the code of `develop` after #273, and what they found is fixed in #275. What is left is low and waits for the owner in #277 |

**Memory.** The page counts as warmed up once every kind of change has been made once: 36 changes, for 3 terms, 2 plans and 4 searches. With only 24, first use of the rest is counted as growth and the result is 11%. The number of event listeners stays at 86.

## Phase 1: measure and attack

Nothing is fixed in this phase. It produces the list that phases 2 to 4 work through.

**Measure.** One script reports asset sizes, rows read and written per action, and requests per student journey. The size and row limits become tests, so a later change cannot quietly undo them. Page timing and memory are measured by hand in a real browser and recorded here.

**Attack.** Each attacker gets a local copy of the app, two student accounts, a professor and an admin, and one goal. A finding counts only with a script that reproduces it.

| Attacker | Tries to |
|---|---|
| Session and tokens | Steal, forge, replay or swap cookies; use a session after sign-out, demotion or deletion; break the OAuth `state`, `nonce` and PKCE checks; find tokens in logs, URLs, errors or caches |
| Access and accounts | Read or change another student's plans and records; reach admin routes; use a page left open after an account switch; reach the development sign-in |
| Injection | SQL, HTML and script through every input: names, notes, records, admin-edited data, the URL, browser storage, and a poisoned catalog file; also `.ics` and print output |
| Exhaustion | Use up requests, writes, CPU, memory and storage with the fewest requests; oversized and deeply nested bodies; slow regular expressions; saves racing each other |
| Supply chain and CI | Leak a secret from a pull request; get code through the catalog auto-merge; abuse workflow permissions, preview builds or a dependency |

A second reviewer who did not find an issue tries to disprove it. What survives becomes an issue with a severity.

The repository is public. An exploitable finding is not described in a public issue before its fix is live: the issue says only which area is being hardened.

## Phase 2: security fixes

Each fix starts with a failing test taken from the attack script. Expected from the leads above, and changed by what phase 1 finds:

1. **Security headers.** Strict policy with no inline script, no framing, no referrer to other sites. Applied to static files too.
2. **Sessions that can be ended.** A session version on the user row, checked where the user is already loaded, so it costs no extra read. Sign-out ends every session of that account. A `__Host-` cookie name, a separate signature per cookie purpose, and a shorter life with renewal. Everyone signs in once more after the release.
3. **Limits.** Rate limits on sign-in and on every write, and one body size limit for the whole app.
   Result (#225):
   - One account can save or delete plans and records 30 times a minute. The page sends a refused plan again by itself, and a refused record form comes back as typed. The professor request and ratings keep their own limits in the database, and admin routes have none.
   - No request body over 64 KB is read, on any route. Smaller limits of a route still apply.
   - A page that cannot save asks less and less often, so a database outage does not use up the day's requests.
   - A started sign-in can be finished for 10 minutes. There is no limit per address on sign-in: a whole campus can share one address, and a limit high enough for it would not protect the daily quota.
   - Keeping the timetable open when the daily requests run out is phase 3, item 3 (#227).
4. **Logs.** Query strings redacted.

## Phase 3: speed, memory and simpler code

In order of measured gain:

1. **One row per plan.** Course ids move into the plan row. Record terms get the same change.

   Result (#224): a changed plan or term writes 1 row, a new plan 2, an unchanged one none. Building an 8-course plan writes 9 rows, down from 109. Opening the records page with one term of 8 courses reads 4 rows, down from 52.

   Migrations run before the new code is live, so `0009_one_row.sql` fills the new columns and puts views with the old names, `plan_courses` and `records`, over them. The released code keeps reading and writing through the views until the deploy, and after a rollback. The old tables stay for one release as `plan_courses_old` and `records_old`. **The release after that drops both tables and both views** (their triggers go with them), and `tests/helpers/previous-release/` (#236). It must not reach `main` together with 0009: the code still serving would lose its tables.

   While the views exist, a full database export cannot be imported again. Export with `--no-schema` and restore in the order given in [Backup and restore](../ideas/3-auth-and-deployment.md#backup-and-restore).
2. **Remove what is unused:** `htmx.org`, `sortablejs`, `@types/sortablejs`, `app.js` and their build steps. `hono` is then the only runtime dependency.
3. **Static timetable page and one personal call,** as described above.

   Result (#227): `GET /api/me` is the only call of a visit. A guest makes 1 request, a signed-in student at most 5 while building an 8-course plan: the call and 4 saves, sent after a pause that grows from 5 to 320 seconds. Looking at other tabs in between does not add any. Changes over 320 seconds apart, or leaving the page and coming back, do. Details: [2-timetable.md](2-timetable.md).
4. **Fewer saves.** Send a plan when the student pauses or leaves the page, not one second after each change. The browser copy already protects the draft.

   Result (#227, #228): the pause grows from 5 to 320 seconds, see 3. No change is lost when a request fails, the page is left or restored, another tab saves, or storage is blocked: [2-timetable.md](2-timetable.md), "State and saving".
5. **Caching.** Hashed names and long caching for scripts and styles. Catalog files are shown from cache while a newer copy is fetched.

   Result (#228): scripts and styles are kept for a year, course lists for a day. The first course list is fetched while the Worker still answers.
6. **Split `src/client/timetable.ts`** (1,270 lines) into list, grid, plans, terms and drag modules. Behavior stays the same and the current tests must pass unchanged.
7. **Drawing and memory.** Measure first. Reuse cards instead of rebuilding the list on each key press, and look for listeners and catalogs that are never released.

   Result (#230): the script is the modules listed in [2-timetable.md](2-timetable.md), "As built". A course that stays in the results keeps its card. Only the course lists of the last two terms shown are held, and answered conflicts leave no listeners behind. An older term is read again from the browser's copy, which the browser then checks with one static file request. The script is 20,746 bytes compressed, 4 under its limit.

   JavaScript heap in Chromium (laptop size, local server, after garbage collection), 3 terms with 2 plans each, changes being equal parts term, plan and search:

   | | Before | After |
   |---|---|---|
   | Page just opened | 1.90 MB | 1.92 MB |
   | Start: each kind of change made a few times | 3.08 MB | 2.92 MB |
   | After 200 changes | 3.25 MB (+6%) | 3.13 MB (+7%) |
   | After 1,600 changes | 3.45 MB (+12%) | 3.32 MB (+14%) |

   Event listeners stay at 86 and no detached elements are left, before and after. The heap levels off after about 800 changes: what still grows is compiled code and the browser's own records. The 10% target is measured against the warmed-up page. After 200 changes the heap is 7% above the warmed-up page and about 62% above the page just opened, because code is compiled as features are first used. The old script already met the target (6%), so meeting it does not come from this change.

## Phase 4: UI and UX

A critique of every page on phone and laptop, for a student, a professor and the admin, covering first use, errors, empty states, slow or lost connections, keyboard and screen reader. Findings are ranked by how much they slow a student down. The top ones are fixed; the rest get issues.

The owner asked for three changes. They come after the critique, in this order, so the home page and profile use the new look:

1. **Icons and general design (#181).** One icon set drawn for this app and one written set of rules for colour, type, spacing and components, used on every page. A little livelier, for college students, while the warm cream and brown feel stays and nothing slows a decision during registration. No web font and no icon library.
2. **Home page (#180).** It shows the timetable, says when the course list was last updated, and promises only what is live. No invented numbers or quotes. One obvious way back to the plan for a returning student.
3. **No footer (#179).** Its information moves to the profile page, which gets a link in the laptop header. Signed-out visitors cannot open the profile, so the privacy link also stays next to the sign-in button on the home page.

Result of the critique (#257): course codes wrap instead of being cut off on a phone, messages and the course count reach screen readers, a laptop keyboard can skip the course list, and a refused save puts focus on what went wrong. The other findings are #258 (stalled connection), #259 (courses with no set time), #260 (records saved offline), #261 (narrow Super strip), #262 (the term in December, the owner decides) and #263 (smaller ones).

## Phase 5: prove it

1. Run every attack again, plus one new round with fresh attackers on the final code.
2. Simulate registration hour locally with 4,000 students and compare requests and rows with the free limits.
3. Fill in a "Result" column in the Targets table.
4. Run the full browser suite once.

The attack scripts and limits stay in the repository. Later milestones, ratings above all, must pass them before they are done.

### Registration hour (measured 2026-12-29, local)

`npm run measure:hour` plays the hour against the real app on a local server and stops if any request is refused. Two cases, both with 4,000 students:

| Used in the hour | Free per day | Each student comes back 2 times | 5 times |
|---|---|---|---|
| Worker requests | 100,000 | 59,492 (59%) | 94,758 (95%) |
| Database rows read | 5,000,000 | 213,458 (4%) | 389,781 (8%) |
| Database rows written | 100,000 | 47,492 (47%) | 70,756 (71%) |

**Both cases fit, but the second leaves only 5% of the requests for the rest of the day.** Worker requests run out first. Each return costs about 3 requests per student, so a sixth return by everyone goes over. After that the timetable still opens and plans stay in the browser (#227), but signing in and saving fail until the reset.

The limits are from Cloudflare's documentation, read on 2026-12-29: [Workers](https://developers.cloudflare.com/workers/platform/limits/), [D1](https://developers.cloudflare.com/d1/platform/pricing/). They are shared by everything in the Cloudflare account and start again at 00:00 UTC, 09:00 in Japan. [Static files](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) are free and not counted.

Assumptions, none of them checked against real students:

- All 4,000 are new and arrive in the first 10 minutes. Each opens the home page, signs in, and builds one 8-course plan with 10 to 90 seconds between courses.
- Each return is 1 to 7 minutes after the last visit and swaps one course.
- Half of the time a student looks at another tab after a change, which saves at once for the first 3 saves of a visit. Leaving the page saves too.
- Nobody uses records, ratings or a second device, and no request fails and is sent again.

Not measured: response times, because the hour is played faster than real time, and CPU time on the real platform. The busiest second had 89 requests.

## Who does what

| Work | Model |
|---|---|
| Attacks, reviews, tests, phase 2, migrations | Opus 5.6, high |
| UX critique and design choices | Sonnet, high |
| Phase 3 code that is not sensitive, written to an exact spec | Haiku, medium |
| Docs and issue text | Haiku, low |

## Needs the owner

- **Release.** The gains reach students only after a release to `main`. Session changes sign everyone out once.
- **Cloudflare dashboard.** Which domain the app uses, and what happens to requests when the quota runs out. Firewall rules may need a custom domain. To be checked in the dashboard, not assumed.

## Risks

- **Moving plans to one row touches students' saved data.** The migration is tested on a copy, and the old table stays for one release.
- **A strict policy can break pages silently.** The browser suite fails on any policy error in the console.
- **Free-tier limits here come from project docs written from memory.** They are checked against current Cloudflare documentation in phase 1.
