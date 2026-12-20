# Milestone 2: Interactive timetable (design)

Status: proposed, waiting for the owner's approval. Scope source: `docs/ideas/1-overview-ideas.md`, priority 2.

## Intent

A student builds a weekly plan for a term in minutes, on a phone or a laptop, without clashes. It must stay usable during registration peaks, so the work happens in the browser and the Worker is only used to save.

## Goals

- Two ways in: pick courses from a list and they appear on the grid, or pick a grid slot and see the courses that fit it.
- A course that clashes with the plan is refused automatically, and the student is told what it clashes with.
- Several plans per term (for example "Plan A", "Plan B"), saved to the account.
- A draft survives a refresh, a closed tab and a bad connection.
- Smooth on a phone: tap to add, optional drag.

## Non-goals

- The scraper (milestone 5 and later). The catalog here is a hand-made sample in the real format.
- Graduation rules, term records, ratings, discussion.
- Registering the student in ICU's real system. This app plans only.
- Credit limits or prerequisite checks. Credits are shown, not enforced.
- Sharing plans with other people ("Everyone's timetable" from ICUrriculum is not in this milestone).

## Anti-goals (a failure even if it works)

- Any server call per tap, search or drag. A student session must stay at about 5 requests.
- A heavy client framework.
- Losing a draft silently.

## Approaches considered

| | Idea | Result |
|---|---|---|
| **A (chosen)** | A small browser module owns the plans, grid, collision checks and drag. Catalog is one static file. The Worker is used on Save only and re-checks. | About 1 request per save. Works with the server down. More client code to test. |
| B | HTMX fragments from the Worker for every action. | 100+ requests per student session. Breaks the free limit in the first busy hour. |
| C | Full client-side single-page app with a framework. | Heavy on phones, against the minimal-stack rule. |

## Time model

Days: Monday to Saturday, codes `M TU W TH F SA`.

Periods (from the ICUrriculum screenshot, to be confirmed against ICU's published schedule):

| Period | Time |
|---|---|
| 1 | 08:45 to 10:00 |
| 2 | 10:10 to 11:25 |
| 3 | 11:35 to 12:50 |
| lunch | 12:50 to 14:00 (not bookable) |
| 4 | 14:00 to 15:15 |
| 5 | 15:25 to 16:40 |
| 6 | 16:50 to 18:05 |
| 7 | 18:15 to 19:30 |

A slot is `(day, period)`. Two courses clash when they share a slot. The schedule lives in one constant (`src/timetable/schedule.ts`), so a change is one edit.

## Catalog format

One file per term: `public/catalog/<term>.json`, for example `2026A.json`. Static, cacheable, fetched once per visit.

```json
{
  "term": "2026A",
  "season": "Autumn",
  "updated": "2026-12-01",
  "courses": [
    {
      "id": "GEX001-1",
      "code": "GEX001",
      "title": "X: Introduction to Christianity",
      "lang": "J",
      "credits": 3,
      "instructors": ["NAGAYAMA, Michi"],
      "slots": ["3/M", "3/W", "3/F"],
      "ela": false
    }
  ]
}
```

- `id` is stable and unique per class section: `code` plus a section number. Ratings in milestone 6 attach to code plus instructor.
- `lang` is `J`, `E` or `J&E`.
- `slots` use the ICUMap style `period/day`. A leading `*` (as in `*4/M`) is parsed as the same slot and the course is marked `tentative`. See open questions.
- `ela: true` courses (English for Liberal Arts) carry no credits in the total, as in ICUrriculum.
- A course with no slots (intensive, TBA) is listed but cannot be placed. It shows "no fixed time".
- Validation: a test checks the sample file against this format. The same validator will check the scraper's output later.

The sample is about 30 courses covering all days, all periods, 2 and 3 slot courses, `J`, `E` and `J&E`, an ELA course and a TBA course.

## Rules (pure code, shared by browser and Worker)

Lives in `src/timetable/` with no browser or Worker imports, so one set of unit tests covers both sides.

- `parseSlot("3/M")` returns `{ period: 3, day: "M" }` or an error.
- `clashes(plan, course)` returns the plan courses that share a slot with `course`.
- `canAdd(plan, course)` fails with `duplicate`, `clash` or `no_time`.
- `totalCredits(plan)` skips ELA courses.
- `validatePlan(courseIds, catalog)` is what the Worker runs on Save: unknown id, duplicate, clash, no time, more than 20 courses.

## Screens

**Laptop (two columns).** Left: course search with filters (term is the tab, language, code or major, instructor text). Right: plan tabs, the weekly grid, total credits, Save. Matches the ICUrriculum layout the owner likes.

**Phone (one view at a time).** A two-way switch at the top: **Courses** and **Timetable**. Tapping a course card adds it and shows a short confirmation; the Timetable view shows the grid with course blocks. Tabs for plans scroll sideways. The grid shows period numbers and day letters, a block shows the code (full title in a detail sheet on tap).

**Slot-first mode.** Tapping an empty cell sets a "slot filter": the list shows only courses that meet that slot and do not clash. A chip "Mon 3rd period ×" clears it. On a phone the tap switches to the Courses view with the chip set.

**Course detail.** Tapping a placed block opens a sheet: title, instructors, slots, credits, Remove.

**Clash feedback.** A refused add says which course it clashes with ("Clashes with GEX039 on Wednesday, period 4"). The conflicting block pulses once.

**Drag and drop.** Laptop: drag a course card onto the grid to add it (valid slots highlight, clashing ones turn red). Drag a placed block off the grid onto the trash to remove it. Placed blocks do not move, because a course's times are fixed. Touch: long-press to drag; tapping always works as the plain way.

**Accessibility.** Everything draggable also works with the keyboard and with a plain tap or click (Add and Remove buttons). The grid is a real table with headers. Add, remove and refusals are announced in a polite live region. Blocks keep 4.5 to 1 contrast. Respect `prefers-reduced-motion`.

## State and saving

- **Browser:** one key `icu:timetable:v1` in `localStorage` holds, per term, the list of plans `{ id, name, courseIds, savedAt, dirty }` and the active plan. The page reads it on load and writes on every change.
- **Server:** tables `plans(id, user_id, term, name, updated_at)` and `plan_courses(plan_id, course_id)`.
- **Save** (button, or automatically 5 seconds after the last change while signed in and online): `PUT /api/plans/:id` with `{ term, name, courseIds }`. The Worker loads the catalog from its static assets binding (free, no extra request), runs `validatePlan`, and replaces the plan's rows in one D1 batch.
- **Load:** `GET /api/plans?term=2026A` once per page visit.
- **Merge rule:** per plan, the newest `updated_at` wins; if the local copy has `dirty: true` it is sent first. If the server copy is newer than a dirty local copy, the student chooses (keep mine or use saved).
- **Offline or limit hit:** Save fails quietly, the plan stays `dirty`, a badge says "Not saved yet", and it retries when the connection returns and on the next visit.
- **Limits:** at most 5 plans per term per user, 20 courses per plan, a plan name of at most 40 characters. The Worker enforces them and answers 422 with a reason.
- **Delete plan:** `DELETE /api/plans/:id`, owner only.
- **Security:** all `/api/plans` routes use `requireUser` (reads the database) and check the plan belongs to the user (403 otherwise, 404 if missing). Plan names are escaped on render. CSRF stays on. A JSON body is limited in size.

## Free-tier cost

About 1 load and 1 to 3 saves per student per day, 2 D1 reads and 1 batch of writes per save (one plan row plus up to 20 course rows). The catalog file is a static asset, so browsing is free.

## Testing

- Unit: slot parsing, clash and add rules, credits, `validatePlan`, catalog validator against the sample.
- Worker (vitest on local D1): save, load, replace, limits, ownership, unknown course, clash, signed-out.
- Browser (Playwright, laptop and phone): add by tap, clash refusal with message, slot-first filter, drag add and remove on laptop, plan tabs, refresh keeps the draft, offline save shows "Not saved yet" then saves when back online, no horizontal scroll at 375px, tap targets of at least 44px.
- Lighthouse accessibility 100 on the page.

## Left to the builder

- Exact visual design (use the Impeccable workflow, building on the existing tokens). Colours for course blocks by category, not by hue alone.
- The wording of messages.
- File layout inside `src/timetable/` and `src/client/`.

## Open questions for the owner

1. Is the period table above exactly right for 2026? (Taken from the screenshot.)
2. What does the `*` in slots like `*4/M` mean in ICUMap (provisional, intensive, alternate weeks)? Default: same slot, shown with a small "tentative" tag.
3. Do you want 5 plans per term as the limit?
4. Should the timetable page require sign-in? Default: yes, the same as the rest of the app, so saves always work.
