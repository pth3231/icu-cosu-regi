# Milestone 2 plan: Interactive timetable

Spec: `docs/specs/2-timetable.md`. Each task is one issue and one PR into `develop`, tests first, in this order. The milestone tracker issue lists them.

| # | Task | Done when |
|---|---|---|
| 1 | **Time model and catalog format.** `schedule.ts` (days, normal periods, Super 4, 5 and 7 on Mon, Wed, Thu, Fri, lunch), types, catalog validator, sample `2026A.json` (about 30 courses). | The validator accepts the sample and rejects bad files. |
| 2 | **Plan rules.** `parseSlot` (time ranges, super periods), `clashes` by overlap, `canAdd`, `totalCredits`, `validatePlan`. Pure functions, no browser or Worker imports. | Unit tests cover clash by overlap (a super period against its neighbours), duplicate, no-time, ELA credits, limits. |
| 3 | **Plans in the database and API.** Migration 0004 (`plans`, `plan_courses`, up to 3 plans per user and term), `GET /api/plans`, `PUT/DELETE /api/plans/:term/:slot`, assets binding for the catalog. | Worker tests: save, load, replace, limits, ownership, invalid plan, signed out. |
| 4 | **Timetable page and course list.** `/timetable` (public, no sign-in needed), catalog fetch and cache, search and filters, course cards, phone Courses/Timetable switch. | Searching and filtering work with no network call after the first load. |
| 5 | **Grid, add and remove, clashes.** Weekly grid placed by time (super blocks drawn taller), tap to add, remove from the detail sheet, clash message, credits total. | Browser test: add, refuse a clash with the message, remove. |
| 6 | **Slot-first mode.** Tap a cell to filter the list, chip to clear. | Browser test on both viewports. |
| 7 | **Drag and drop.** SortableJS: drag a card onto the grid, drag a block to the trash, highlight valid and clashing slots, long-press on touch, keyboard and tap stay the main path. | Browser test on laptop. Tap path still passes on phone. |
| 8 | **Term tabs, plans, draft and sync.** Term tabs, Plan 1 to 3 chips with rename and clear, `localStorage` draft for guests and students, Save and auto-save for signed-in students, upload of a guest draft at sign-in, merge rule, offline retry badge. | Browser test: a guest builds a plan, refresh keeps it, sign-in uploads it, offline then online saves. |
| 9 | **Polish and verify.** Impeccable pass on the page, Lighthouse and tap target checks, empty and error states, docs. | Lighthouse accessibility 100, no console messages, full e2e green. |
| 10 | **Release and live check.** Release PR with `Closes` lines (owner's go), manual check on the live site. | Owner signs off. |

## Order and dependencies

1 then 2 then 3 can be built in that order. 4 needs 1. 5 needs 2 and 4. 6 needs 5. 7 needs 5. 8 needs 3 and 5. 9 and 10 come last.

## Process for every task

Issue with acceptance criteria, branch from `develop`, failing test first, lint, typecheck, unit and browser tests and build with no warnings, tick the criteria, PR with `Refs #N`. Nothing goes to `main` without the owner's explicit request.
