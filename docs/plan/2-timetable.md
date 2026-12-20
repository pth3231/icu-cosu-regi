# Milestone 2 plan: Automated catalog update and interactive timetable

Specs: `docs/specs/2-catalog-update.md` (lead feature) and `docs/specs/2-timetable.md`. Each task is one issue and one PR into `develop`, tests first, in this order. The milestone tracker issue lists them.

## Part A: automated catalog update (first, most careful)

| # | Task | Done when |
|---|---|---|
| 1 | **Time model, catalog format and validator.** `schedule.ts` (days, normal periods, Super 4, 5 and 7 on Mon, Wed, Thu, Fri, lunch), catalog types, one validator, sample `2026A.json` (about 30 courses) in the real shape. | The validator accepts the sample and rejects bad files (unknown slot, super period on Tuesday, duplicate id, missing field). |
| 2 | **Sign-in client and login check.** TypeScript client for the SAML sign-in, run only through a manual workflow with a dry-run that reports success or failure and nothing else. Owner stores the login as environment secrets. | Tests against a fake identity provider (wrong password stops with no retry, one-time-password page stops with a clear message). Owner runs the check from GitHub and sees it pass or fail. |
| 3 | **Parser and normalizer.** Course offerings page to catalog courses, using anonymized fixtures made from real pages. | Fixtures cover every slot notation seen, no schedule, empty language, uncounted credits, a changed layout and an empty page (both fail). A test fails if a fixture holds a login id or name. |
| 4 | **Safety gates and diff report.** Pure functions: the seven gates, the diff of added, removed and changed, the report text. | Every gate tested at its boundary. A suspicious catalog is rejected, a normal one passes, the report is readable. |
| 5 | **Scheduled update workflow.** Daily schedule and manual run, dry-run option, branch and pull request with the report, failure alert, no pull request trigger, least permissions. | Owner runs it manually (dry run, then live), sees the report and a pull request, and a forced bad input fails with nothing published. |
| 6 | **Change list cross-check.** Parse the change list page and match it against the diff. | A change the diff misses (or the reverse) is flagged in the report. |

## Part B: interactive timetable

| # | Task | Done when |
|---|---|---|
| 7 | **Plan rules.** `parseSlot` (time ranges, super periods), `clashes` by overlap, `canAdd`, `totalCredits`, `validatePlan`. Pure functions, no browser or Worker imports. | Unit tests cover clash by overlap (a super period against its neighbours), duplicate, no-time, uncounted credits, limits. |
| 8 | **Plans in the database and API.** Migration 0004 (`plans`, `plan_courses`, up to 3 plans per user and term), `GET /api/plans`, `PUT/DELETE /api/plans/:term/:slot`, assets binding for the catalog. | Worker tests: save, load, replace, limits, ownership, invalid plan, signed out, and the same saves work for a student, an admin and a professor account. |
| 9 | **Timetable page and course list.** `/timetable` (public), catalog fetch and cache, search and filters, course cards, phone Courses/Timetable switch. | Searching and filtering work with no network call after the first load. |
| 10 | **Grid, add and remove, clashes.** Weekly grid placed by time (super blocks drawn taller), tap to add, remove from the detail sheet, clash message, credits total. | Browser test: add, refuse a clash with the message, remove. |
| 11 | **Slot-first mode.** Tap a cell to filter the list, chip to clear. | Browser test on both viewports. |
| 12 | **Drag and drop.** SortableJS: drag a card onto the grid, drag a block to the trash, highlight valid and clashing slots, long-press on touch, keyboard and tap stay the main path. | Browser test on laptop. Tap path still passes on phone. |
| 13 | **Term tabs, plans, draft and sync.** Term tabs, Plan 1 to 3 chips with rename and clear, `localStorage` draft, Save and auto-save for signed-in students, upload of a guest draft at sign-in, merge rule, offline retry badge. | Browser test: a guest builds a plan, refresh keeps it, sign-in uploads it, offline then online saves. |
| 14 | **Polish and verify.** Impeccable pass on the page, Lighthouse and tap target checks, empty and error states, docs. | Lighthouse accessibility 100, no console messages, full e2e green. |
| 15 | **Release and live check.** Release PR with `Closes` lines (owner's go), manual check on the live site. | Owner signs off. |

## Order and dependencies

Part A comes first: 1, then 2 (it removes the biggest risk early), then 3, 4, 5, 6. Task 7 needs 1. 8 needs 7. 9 needs 1 and can start after 3 gives real data. 10 needs 7 and 9. 11 and 12 need 10. 13 needs 8 and 10. 14 and 15 come last.

## Owner actions

- Task 2: add `ICU_USER` and `ICU_PASS` as secrets of a GitHub Actions environment named `catalog`, typed by the owner in the GitHub settings. Nobody else handles them.
- Task 5: the setup steps in `docs/specs/2-catalog-update.md` (token for pull requests, the repository variable `CATALOG_ENABLED`, `CATALOG_TARGET_BRANCH`) and the decision on where data pull requests go.

## Process for every task

Issue with acceptance criteria, branch from `develop`, failing test first, lint, typecheck, unit and browser tests and build with no warnings, tick the criteria, PR with `Refs #N`. Nothing goes to `main` without the owner's explicit request. No credentials, names or student ids in any file, log, issue or PR.
