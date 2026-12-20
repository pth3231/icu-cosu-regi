# Milestone 2: Interactive timetable (design)

Status: proposed, waiting for the owner's approval. Scope source: `docs/ideas/1-overview-ideas.md`, priority 2.

## Intent

A student builds a weekly plan for a term in minutes, on a phone or a laptop, without clashes. It must stay usable during registration peaks, so the work happens in the browser and the Worker is only used to save.

## Goals

- Two ways in: pick courses from a list and they appear on the grid, or pick a grid slot and see the courses that fit it.
- A course that clashes with the plan is refused automatically, and the student is told what it clashes with.
- One plan per term (Autumn, Winter or Spring plus the year, such as 2026 Autumn). Tabs switch between terms. A signed-in student's plans are saved to the account.
- Usable without signing in. A guest's plan stays on their device. Signing in adds saving across devices.
- A draft survives a refresh, a closed tab and a bad connection.
- Smooth on a phone: tap to add, optional drag.

## Non-goals

- The scraper (milestone 5 and later). The catalog here is a hand-made sample in the real format.
- Graduation rules, term records, ratings, discussion.
- Registering the student in ICU's real system. This app plans only.
- Credit limits or prerequisite checks. Credits are shown, not enforced.
- Ratings and feedback (they need sign-in and come in milestone 6).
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

Every slot is a **time range**, not just a period number. Two courses clash when their ranges overlap on the same day. This matters for **super periods**: a super period is a longer class block (about 1.5 times a normal period) that overlaps the normal periods next to it, so a plain "same period number" check would miss real clashes.

Normal periods (from the ICUrriculum screenshot, confirmed by the owner for 2026):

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

Super periods (written `*4/M` in ICUMap, "Super 4", "Super 5", "Super 7"): each has its own start and end time, taken from ICU's official timetable. They are data in one table (`src/timetable/schedule.ts`), so fixing a time is one edit. The exact times are an open question below: ICU's pages I found disagree (75 or 65 minute normal periods, 105 minute super periods), so I will not guess them.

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
- `slots` use the ICUMap style `period/day`. A leading `*` (as in `*4/M`) means a super period. The catalog keeps that text as is; the code turns it into a time range through the schedule table.
- `ela: true` courses (English for Liberal Arts) carry no credits in the total, as in ICUrriculum.
- A course with no slots (intensive, TBA) is listed but cannot be placed. It shows "no fixed time".
- Validation: a test checks the sample file against this format. The same validator will check the scraper's output later.

The sample is about 30 courses covering all days, all periods, 2 and 3 slot courses, `J`, `E` and `J&E`, an ELA course and a TBA course.

## Rules (pure code, shared by browser and Worker)

Lives in `src/timetable/` with no browser or Worker imports, so one set of unit tests covers both sides.

- `parseSlot("3/M")` or `parseSlot("*4/M")` returns `{ day, start, end, super }` in minutes, or an error.
- `clashes(plan, course)` returns the plan courses with a slot whose time range overlaps one of `course`'s slots on the same day.
- `canAdd(plan, course)` fails with `duplicate`, `clash` or `no_time`.
- `totalCredits(plan)` skips ELA courses.
- `validatePlan(courseIds, catalog)` is what the Worker runs on Save: unknown id, duplicate, clash, no time, more than 20 courses.

## Screens

**Laptop (two columns).** Left: course search with filters (term is the tab, language, code or major, instructor text). Right: term tabs (for example 2026 Autumn, 2026 Winter, 2026 Spring), the weekly grid, total credits, Save. Matches the ICUrriculum layout the owner likes.

**Phone (one view at a time).** A two-way switch at the top: **Courses** and **Timetable**. Tapping a course card adds it and shows a short confirmation; the Timetable view shows the grid with course blocks. Term tabs scroll sideways. The grid shows period numbers and day letters, a block shows the code (full title in a detail sheet on tap).

**Slot-first mode.** Tapping an empty cell sets a "slot filter": the list shows only courses that meet that slot and do not clash. A chip "Mon 3rd period ×" clears it. On a phone the tap switches to the Courses view with the chip set.

**Course detail.** Tapping a placed block opens a sheet: title, instructors, slots, credits, Remove.

**Clash feedback.** A refused add says which course it clashes with ("Clashes with GEX039 on Wednesday, 14:00 to 15:15"). The conflicting block pulses once.

**Drag and drop.** Laptop: drag a course card onto the grid to add it (valid slots highlight, clashing ones turn red). Drag a placed block off the grid onto the trash to remove it. Placed blocks do not move, because a course's times are fixed. Touch: long-press to drag; tapping always works as the plain way.

**Accessibility.** Everything draggable also works with the keyboard and with a plain tap or click (Add and Remove buttons). The grid is a real table with headers. Add, remove and refusals are announced in a polite live region. Blocks keep 4.5 to 1 contrast. Respect `prefers-reduced-motion`.

## State and saving

One plan per term. The term id is the year plus a letter: `2026A` Autumn, `2026W` Winter, `2026S` Spring.

- **Who can use it:** everyone. The timetable page, the catalog and all the rules work without signing in. Only saving to an account needs sign-in. A guest sees a quiet note: "Sign in to keep this plan on all your devices."
- **Browser:** one key `icu:timetable:v1` in `localStorage` holds, per term, `{ courseIds, savedAt, dirty }`. The page reads it on load and writes on every change. A guest's plan lives only here, so it is lost if they clear the site data, and the page says so.
- **Server:** tables `plans(user_id, term, updated_at, PRIMARY KEY (user_id, term))` and `plan_courses(user_id, term, course_id)`.
- **Save** (signed-in only; button, or automatically 5 seconds after the last change while online): `PUT /api/plans/:term` with `{ courseIds }`. The Worker loads the catalog from its static assets binding (free, no extra request), runs `validatePlan`, and replaces the term's rows in one D1 batch.
- **Load:** `GET /api/plans` once per page visit for a signed-in student, returning every term.
- **Signing in with a guest draft:** if the account has no saved plan for that term, the draft is uploaded. If it does, the student chooses (keep mine or use saved), per term.
- **Merge rule (signed in):** the newest `updated_at` wins. A `dirty` local copy is sent first. If the server copy is newer than a dirty local copy, the student chooses.
- **Offline or limit hit:** Save fails quietly, the plan stays `dirty`, a badge says "Not saved yet", and it retries when the connection returns and on the next visit.
- **Limits:** at most 20 courses per plan. Terms must exist in the catalog list. The Worker enforces them and answers 422 with a reason.
- **Delete:** `DELETE /api/plans/:term` clears the term's saved plan.
- **Security:** `/api/plans` routes need `requireUser` (reads the database). A user only ever touches their own rows, because the user id comes from the session, never the request. CSRF stays on. JSON bodies are size-limited.
- **Ratings and feedback** (milestone 6) always require sign-in. A guest who tries is sent to sign in.

## Free-tier cost

Guests cost nothing after the page and catalog load. A signed-in student: about 1 load and 1 to 3 saves per day, 1 D1 read at load and 1 batch of writes per save (one plan row plus up to 20 course rows). The catalog file is a static asset, so browsing is free.

## Testing

- Unit: slot parsing, clash and add rules, credits, `validatePlan`, catalog validator against the sample.
- Worker (vitest on local D1): save, load, replace, limits, only own rows, unknown course, clash, signed-out refused.
- Browser (Playwright, laptop and phone): add by tap, clash refusal with message, slot-first filter, drag add and remove on laptop, term tabs, a guest can build a plan with no sign-in, refresh keeps the draft, offline save shows "Not saved yet" then saves when back online, no horizontal scroll at 375px, tap targets of at least 44px.
- Lighthouse accessibility 100 on the page.

## Left to the builder

- Exact visual design (use the Impeccable workflow, building on the existing tokens). Colours for course blocks by category, not by hue alone.
- The wording of messages.
- File layout inside `src/timetable/` and `src/client/`.

## Answered by the owner

- Period times for normal periods: correct.
- `*` means a super period, about 1.5 times a normal period.
- One plan per term, chosen by term tabs.
- Most features work without sign-in. Ratings and feedback need it.

## Open questions for the owner

1. What are the exact start and end times of Super 4, Super 5 and Super 7 for 2026, and on which days do they run? The official ICU timetable image has them. Until then the sample catalog uses clearly marked placeholder times.
2. Should the Spring term appear in the tabs before its catalog exists? Default: only terms that have a catalog file get a tab.
