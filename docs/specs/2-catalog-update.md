# Milestone 2, lead feature: automated catalog update (design)

Status: proposed. Part of milestone 2 (`docs/specs/2-timetable.md`). The owner named this the most important feature of the milestone, so it is built first and with the most care.

## Intent

The timetable is only as good as its data. Students must see the real course offering of ICUMap, kept current without anyone copying it by hand, and a bad scrape must never reach them. A wrong catalog sends students to courses that do not exist, which is worse than a stale one.

## What the real pages look like (checked on the live site)

- ICUMap sits behind ICU's single sign-on (SAML). A script can complete it with the login id and password alone: fetch the sign-in page, post the form, follow the redirects, and the identity provider posts a signed response back to ICUMap. No one-time password was asked for in a test from a home connection. Whether one is asked from GitHub's servers is not yet known (task 2 finds out).
- Course offerings (`ehb/SearchCO.aspx`) is an ASP.NET form. One request for a whole academic year with all terms and the page size set to ALL returns every course in one page, about 1,300 rows and 8 MB, most of it hidden form state. Terms are `1 Spring`, `2 Autumn`, `3 Winter`.
- Each row has labelled fields: registration number, term, year, course number, language, section, English and Japanese title, schedule, room, comment, enrollment limit, mode of instruction, instructors, credits.
- Schedule text looks like `3/M,5/TU,3/W,3/F` (period then day). A leading `*` marks a super period (`*4/W`, `*5/F`). Some rows use parentheses around lab blocks (`4/M,(5/M,6/M,7/M)`); they are regular slots (confirmed by the owner). Period 8 appears on graduate courses. About 5 percent of rows have no schedule at all. Language is `J`, `E`, `O` or empty. Credits of ELA courses are shown in parentheses.
- The change list (`ehb/COChangeHistory.aspx`) is a table of recent changes: date, registration number, course number, title, changed item (for example STAFF or CANCEL), before, after. Its header shows the logged-in person's id and name, which must never be stored.

## Goals

- A scheduled job refreshes the catalog on its own, once a week, and can be run on demand.
- Every update is checked before it can be published, and every update shows what changed.
- A failed or suspicious run changes nothing live and tells the owner.
- The owner's login is never stored in the repo, a log, an artifact or a document.
- Students never wait on the scrape: the catalog stays a static file.

## Non-goals

- Syllabus pages, enrollment numbers, rooms beyond a text field, grades or anything personal.
- Showing or storing who made a change. The change list is read for course data only.
- Real-time updates. Data can be up to a week old. In registration weeks the owner can run it on demand or raise the frequency.

## Anti-goals (a failure even if it works)

- Publishing a catalog that was not validated.
- Guessing. A slot notation, term or field the parser does not know fails the run. It is never skipped quietly or turned into a best guess.
- Any trace of the login id, password, name or session in git history, logs, artifacts or PRs.
- Hammering ICUMap or locking the owner's account.

## Pipeline

```
schedule or manual run
  -> sign in (SAML) with the stored login          fail: stop, no retry, alert
  -> fetch course offerings for each open year       one request per year
  -> parse rows into the catalog format              unknown notation: fail
  -> validate against the format                     any invalid row: fail
  -> compare with the last good catalog (diff)       safety gates below
  -> write public/catalog/<term>.json
  -> open a pull request with the diff report        owner (or auto-merge) merges
  -> sign out
```

A run that finds no difference opens nothing.

## Safety gates

All of these must pass, or the run fails and nothing is published.

1. Format: the whole file passes the catalog validator. One bad row fails the run. A course id is 1 to 10 digits, a text has at most 500 characters and a list at most 50 entries. A row of another academic year than the page it is on also fails the run.
2. Not empty: each term already in the catalog still has courses. A run fetches only the current and next academic year, so from April the terms of past years are not fetched: their files stay unchanged and listed, and do not count as missing. A term that has not started yet and is gone from the page makes the run `needs review` instead. A `needs review` run with nothing to write opens no PR, so the job fails to tell the owner.
3. Size: the new course count of a term is at least 70 percent of the last good count. For a term that has not started yet, fewer makes the run `needs review` instead of failing it.
4. Churn: more than 40 percent of courses changed, or more than 25 removed, makes the run `needs review`. It is published only as a PR that is never auto-merged and says so at the top.
5. Unique ids (part of the format check): no duplicate course ids inside a term.
6. Known notation only (part of the format check): every slot is `[*]period/day`, with periods 1 to 8 and a super period only on Monday, Wednesday, Thursday or Friday, or the course has no slot. Parentheses must be balanced; the slots inside are regular slots.
7. No personal data: a check refuses any output containing a student id, an email address, or the words `Login ID` (in any letter case) or `Name：` from the page header. A course comment may use these words: there only `Login ID` with a colon and a value, or both together, count. Its message names the course, never the match, and the report of such a run lists no courses or changes. An email address in a course comment is replaced with `(address on ICUMap)` before the check.
8. Times kept: more than 10 courses of a term that had times and now have none makes the run `needs review`.

The thresholds are constants in one file with tests, so they are easy to review and change.

## Diff report

Every update PR shows counts and a list of added, removed and changed courses, with before and after for each changed field (time, instructor, title, language, credits). When the change list page is also read, each entry there is matched to a diff entry, and any change the change list reports that the diff does not show (or the other way round) is flagged. The report also shows the gate results.

## Keeping the login secret

- The owner stores the login as two secrets (`ICU_USER`, `ICU_PASS`) in a GitHub Actions environment named `catalog`, typed by the owner in the GitHub settings. Nobody else, human or agent, receives or types them.
- The workflow runs only on `schedule` and `workflow_dispatch` on the default branch. Never on `pull_request`, so forks and pull requests cannot reach the secrets. The environment is limited to that branch.
- The workflow has two jobs. `scrape` holds the login and never the repository token. `publish` runs on a fresh machine, holds the token and never the login, and takes only files named like `2026A.json`, `index.json`, `majors.json` and the report. The major import, started by hand, has the same two jobs.
- Neither job, nor the login check, installs packages: the scripts under `scripts/catalog/` run with plain Node. So they and what they import use `.ts` in import paths, only types that can be stripped, and no npm package.
- The workflow token is read-only.
- Code reads the login from environment variables, never logs a request body, cookie or form, and never enables shell tracing.
- Test fixtures are saved copies of the real pages with every personal item removed, plus a test that fails if a fixture or any output contains a login id, a name or a session value.
- A login failure stops the run at once. No retries, so the account cannot be locked by the job.
- If the owner ever types the password into a chat or terminal transcript, they change it.

## Publishing

The catalog is a static file in the repo, so the existing deploy serves it for free and students cost the Worker nothing.

- The job pushes a branch `data/catalog-<date>` and opens a pull request. It never pushes to `main` or `develop` directly and never force-pushes.
- Required checks (`check`, `criteria`) do not run on a pull request opened with the default workflow token. The job therefore uses a fine-grained token limited to this repository (contents and pull requests only), stored in the same environment. Alternative: a GitHub App. This is the owner's decision (open question 1).
- Where it merges: a data PR into `develop` reaches students only with the next release. To reach students daily it has to go into `main`, which needs the owner's explicit permission for the job (open question 2). Decided 2026-12-22: the job runs weekly, opens its PR into `main` and enables auto-merge for runs with verdict `publish` (never `needs review`). This is the only exception to the rule against merging into `main`. Required checks still apply and there is no direct push. It needs the repository setting Allow auto-merge.

## Setup by the owner (once)

All of these are typed by the owner in the GitHub settings. Nobody else handles the values.

1. Environment `catalog` (Settings, Environments). Restrict its deployment branches to `main`.
2. Environment secrets `ICU_USER` and `ICU_PASS`: the ICU login.
3. Environment secret `CATALOG_BOT_TOKEN`: a fine-grained token for this repository only, with Contents and Pull requests set to read and write. Pull requests opened with it start the required checks.
4. Run "Catalog login check" by hand. Then run "Catalog update" by hand with the dry run left on and read the report in the run summary.
5. When the report looks right, run it once with the dry run off, review and merge the pull request.
6. Repository variable (Settings, Secrets and variables, Actions, Variables) `CATALOG_ENABLED` set to `true` turns the weekly schedule on. It must be a repository variable, not an environment one, because GitHub checks the job's `if` before it loads the environment. Pull requests always go to `main`.

The workflows must exist on `main` to be started by hand or by the schedule, so the first run needs a release.

## Alerts

A failed run fails the workflow, which emails the owner through GitHub. The failure message names the gate and gives counts and never the data. A successful run with changes is the PR itself.

## Politeness

One run a week, off peak (early morning Japan time), about 3 requests per run (sign-in, one search per open year, optional change list). The client sends an honest user agent. Registration weeks may use a higher frequency set by the owner, not more than hourly.

## Testing

- Parser and validator: unit tests on trimmed, anonymized copies of real pages, covering every slot notation seen, rows with no schedule, empty language, credits in parentheses, Japanese titles, a changed layout (must fail) and an empty page (must fail).
- Gates and diff: unit tests for every gate at its boundary, and for the diff report text.
- Sign-in client: tests against a fake identity provider that mimics the redirect and auto-posted form flow, including a wrong password (stop, no retry) and a one-time-password page (stop with a clear message).
- Secrets: the test described above, plus a workflow lint that no `pull_request` trigger and no `echo` of a secret exist.
- Live check: the owner runs the job manually once, with a dry-run option that validates and prints the report but opens no PR.

## Left to the builder

- File layout under `scripts/catalog/` and `src/catalog/`. The code is TypeScript with the repo's test runner, a small cookie jar and form reader, and no scraping framework.
- The exact wording of the report.
- The anonymization script for fixtures.

## Open questions for the owner

1. Token for pull requests: a fine-grained personal token limited to this repository (simple, recommended), or a GitHub App (cleaner, more setup)?
2. May the job open data PRs into `main` (recommended), or should they go into `develop` and wait for releases?
