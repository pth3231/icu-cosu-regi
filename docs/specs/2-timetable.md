# Milestone 2: Interactive timetable (design)

Status: approved by the owner to start. Scope source: `docs/ideas/1-overview-ideas.md`, priority 2.

The lead feature of this milestone is the automated catalog update, specified in `docs/specs/2-catalog-update.md`. It is built first. This document covers the timetable that reads the catalog.

## Intent

A student builds a weekly plan for a term in minutes, on a phone or a laptop, without clashes. It must stay usable during registration peaks, so the work happens in the browser and the Worker is only used to save.

## Goals

- Two ways in: pick courses from a list and they appear on the grid, or pick a grid slot and see the courses that fit it.
- A course that clashes with the plan is refused automatically, and the student is told what it clashes with.
- Up to 3 plans per term (Spring, Autumn or Winter plus the year, shown as 2026S, 2026A or 2026W), to compare options. Tabs switch between terms. The page opens on the term used last, or on the current term once that one is finished; the finished term stays in the tabs with its plans. A plan keeps its slot (Plan 1, 2 or 3); its place in the plan bar is a separate order that moves change. A student adds a plan with "New plan" (shown as "+" on a phone, and "Max 3" when there are three), and moves, renames, clears or deletes the open plan from the options menu. Deleting empties only that plan's slot. A signed-in student's plans are saved to the account. The Terms button adds a term (a year from 2000 to 2100 and a season), removes the open term with its plans after a two-tap confirm, or sets the term the student enrolled in (April or September), which hides earlier terms that hold no plan.
- Anyone signed in can save plans, whatever the role. An admin is also a student (the owner's rule), so an admin builds and saves timetables exactly like a student. Saving is checked by the signed-in account only, never by a student role, so the admin and professor roles are not locked out.
- Usable without signing in. A guest's plan stays on their device. Signing in adds saving across devices.
- A draft survives a refresh, a closed tab and a bad connection.
- Smooth on a phone: tap to add, optional drag.

## Non-goals

- Scraper internals (see `docs/specs/2-catalog-update.md`). The timetable only reads the catalog files it produces. Until the first real update, a hand-made sample in the real format is used.
- Graduation rules, term records, ratings, discussion.
- Registering the student in ICU's real system. This app plans only.
- Credit limits or prerequisite checks. Credits are shown, not enforced.
- Ratings and feedback (they need sign-in and come in milestone 8).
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

The source is ICU's official "New Timetable (from Academic Year 2025)" table. Period 8 is not in that table but appears in graduate courses (for example `8/TU,8/W`). Its time is inferred from the pattern of the table (a 10 minute break and a 75 minute class after period 7), so it clashes with a super period 7 but not with period 7. Check it against the Graduate School timetable when possible.

Normal periods, every day Monday to Saturday:

| Period | Time |
|---|---|
| 1 | 08:45 to 10:00 |
| 2 | 10:10 to 11:25 |
| 3 | 11:35 to 12:50 |
| lunch | 12:50 to 14:00 (no normal class) |
| 4 | 14:00 to 15:15 |
| 5 | 15:25 to 16:40 |
| 6 | 16:50 to 18:05 |
| 7 | 18:15 to 19:30 |
| 8 | 19:40 to 20:55 (graduate evening courses; inferred, see below) |

Super periods, only on **Monday, Wednesday, Thursday and Friday** (none on Tuesday or Saturday):

| Super | Time | Overlaps normal periods |
|---|---|---|
| Super 4 | 13:20 to 15:15 | the end of lunch time and all of period 4 |
| Super 5 | 15:25 to 17:20 | all of period 5 and the start of period 6 |
| Super 7 | 18:15 to 20:10 | all of period 7 and 40 minutes after it |

They are written `*4/M`, `*5/W`, `*7/F` in ICUMap. All times live in one table (`src/timetable/schedule.ts`), so a change is one edit. The validator rejects a super period on Tuesday or Saturday. The tests include the clashes this causes, for example a Super 5 course on Monday clashes with a period 5 or period 6 course on Monday, but not with period 4.

**Grid drawing.** Because slots are time ranges, the grid places each block by its start and end time (rows are 5 minute units), so a super block is drawn taller and sits across the rows it overlaps. Rows turn over in the middle of each break, so a class sits centred in its row. Dashes inside a super class's own day cell mark its start and end, with the times printed beside the table. Saturday is always shown. Lunch is shown as a shaded band.

## Catalog format

One file per term: `public/catalog/<term>.json`, for example `2026A.json`. Static. For a day after a visit the browser shows the copy it kept and fetches a newer one for the next visit (`public/_headers`). Written only by the update job (or by hand for the sample), checked by one validator.

Term ids are the academic year plus a letter: `S` Spring, `A` Autumn, `W` Winter (ICUMap's terms 1, 2 and 3). The academic year is the year ICUMap shows, so `2026W` is the Winter term of academic year 2026.

```json
{
  "term": "2026A",
  "season": "Autumn",
  "updated": "2026-12-01",
  "courses": [
    {
      "id": "30301",
      "code": "GEX001",
      "section": "",
      "title": "X: Introduction to Christianity",
      "titleJa": "...",
      "lang": "J",
      "credits": 3,
      "creditsCounted": true,
      "creditsText": "3",
      "instructors": ["NAGAYAMA, Michi"],
      "slots": ["3/M", "3/W", "3/F"],
      "room": "",
      "mode": "Face to Face",
      "note": ""
    }
  ]
}
```

- `id` is the ICUMap registration number (`Reg.No.`), unique inside a term. Ratings in milestone 8 attach to course code plus instructor.
- `lang` is `J`, `E`, `O` or `""` (as ICUMap shows).
- `slots` use the ICUMap style `period/day`, periods 1 to 8. A leading `*` (as in `*4/W`) means a super period. The catalog keeps that text as is; the code turns it into a time range through the schedule table. Notations the code does not know fail validation. Slots written in parentheses on real pages, such as `4/M,(5/M,6/M,7/M)` on laboratory courses, are regular slots (the owner confirmed). Period 8 (graduate evening courses) is not in the official table; its time is inferred (see the time model).
- `practice` (optional) lists the slots written in parentheses. They clash like any slot; the grid draws them with a dashed edge.
- `credits` is the number and `creditsText` is the text exactly as ICUMap writes it. `creditsCounted: false` marks credits shown fully in parentheses, such as `(9)` on English for Liberal Arts courses. They do not add to the total, as in ICUrriculum. Other shapes seen in real data, all confirmed by the owner: `0` (thesis, research guidance), `1/3` (physical education: a third of a credit, so `credits` is 0.333 and totals are shown rounded to 2 decimals) and `3/(9)` (senior thesis: 3 credits a term, usually over 3 terms for 9 in total; `credits` is 3 and the text keeps the 9).
- A course with no slots (intensive, TBA, about 5 percent) is listed but cannot be placed. It shows "no fixed time".
- Validation: one validator checks the sample now and the update job's output later. Personal data never appears here.

The sample is about 30 courses covering all days, all periods, 2 and 3 slot courses, `J`, `E` and `O`, a lab block, a third-of-a-credit course, a course with uncounted credits and a course with no slot, copied in shape from real rows.

## Rules (pure code, shared by browser and Worker)

Lives in `src/timetable/` with no browser or Worker imports, so one set of unit tests covers both sides.

- `parseSlot("3/M")` or `parseSlot("*4/M")` returns `{ day, start, end, super }` in minutes, or an error.
- `clashes(plan, course)` returns the plan courses with a slot whose time range overlaps one of `course`'s slots on the same day.
- `canAdd(plan, course)` fails with `duplicate` (the same course code, whatever its section, language or time: the owner confirmed a student cannot take the same course twice in a term; different codes with the same title, such as cross-listed undergraduate and graduate versions, are different courses and are not blocked), `no_time`, `full` (20 courses) or `clash`, in that order, and names the courses involved.
- `totalCredits(plan)` adds only counted credits and rounds to 2 decimals (three PE courses of a third make 1). `formatCredits` shows thirds as fractions: `1/3`, `3 1/3`.
- `validatePlan(courseIds, catalog)` is what the Worker runs on Save: unknown id, duplicate, clash, no time, more than 20 courses.

## Screens

**Laptop (two columns).** Left: course search with filters (term is the tab, language, code or major, instructor text). Right: term tabs (shown as 2026A, 2026W and 2026S, with a Terms button after them), plan chips (one per plan, then New plan; rename, move, clear and delete in a small menu), the weekly grid, total credits, Save. Matches the ICUrriculum layout the owner likes.

**Phone (one view at a time).** A two-way switch at the top: **Courses** and **Timetable**. Tapping a course card adds it and shows a short confirmation; the Timetable view shows the grid with course blocks. Term chips scroll sideways, with a fade on an edge only when more lies past it. The plan chips sit under them, with a three-dot button that opens the options menu of the open plan: the calendar file, the registration sheet, rename, move, clear and delete. The row under the grid keeps only the course count, the credits and the save state, with Save now, "Sign in again" or a warning about unsaved account changes when needed. The grid shows period numbers and day letters, a block shows the code, on two lines where it is wider than the block, (full title in a detail sheet on tap).

**Slot-first mode.** Tapping an empty cell picks that slot (the cell is `aria-pressed="true"`, darker with an amber ring): the list shows only courses that meet that slot and do not clash, and the count says so. Tapping the picked cell again clears it. Cells that have a super time (periods 4, 5 and 7 on Monday, Wednesday, Thursday and Friday) also carry a small "Super" strip, hidden once a placed course overlaps that time: picking it lists only the super classes of that time. On a phone the strip is too narrow to tap, so it is not shown: tapping the cell switches to the Courses view with the slot picked, and a "Super classes only" button there narrows the list to the super classes of that time. The grid rings the cell while that is on. While a slot is picked, hovering or focusing a course card that is not in the plan draws its blocks on the grid with a dashed edge, without adding it. A plan change that covers the picked cell clears the pick.

**Course detail.** Tapping a placed block opens a sheet: title, instructors, slots, credits, Remove.

**Clash feedback.** A refused add says which course it clashes with ("Clashes with GEX039 on Wednesday, 14:00 to 15:15"). The conflicting block pulses once.

**Drag and drop.** Laptop: drag a course card onto the grid to add it (valid slots highlight, clashing ones turn red). Drag a placed block off the grid onto the trash to remove it. Placed blocks do not move, because a course's times are fixed. Touch: long-press to drag; tapping always works as the plain way.

**Accessibility.** Everything draggable also works with the keyboard and with a plain tap or click (Add and Remove buttons). The grid is a real table with headers. Add, remove and refusals are announced in a polite live region. Blocks keep 4.5 to 1 contrast. Respect `prefers-reduced-motion`. On a laptop a "Skip to timetable" link, shown when focused, passes the course list. The message region stays on the page while empty, so a screen reader reads out what appears in it.

## State and saving

Up to 3 plans per term, numbered 1 to 3 (the slot is the plan's identity; its place in the bar is a separate `position`), each with an optional name (at most 24 characters, default "Plan 1"). The term id is the year plus a letter: `2026A` Autumn, `2026W` Winter, `2026S` Spring.

- **Who can use it:** everyone. The timetable page, the catalog and all the rules work without signing in. Only saving to an account needs sign-in. A guest sees a quiet note: "Sign in to keep this plan on all your devices."
- **Browser:** one key `icu:timetable:v1` in `localStorage` holds, per term and plan number, `{ name, courseIds, savedAt, dirty }`, plus the active term and plan. The page reads it on load and writes on every change. A guest's plan lives only here, so it is lost if they clear the site data, and the page says so.
- **Server:** one table, `plans(user_id, term, slot, name, position, course_ids, updated_at, PRIMARY KEY (user_id, term, slot))`, with `slot` 1 to 3 and `course_ids` a JSON list in plan order. (`plan_courses` was a table of its own until migration `0009_one_row.sql`.)
- **Save** (signed-in only; button, or automatically once the student pauses while online, and at once when the page is left). The pause is 5 seconds before the first save of a visit, then 20, 80 and 320 seconds as more saves were sent, so a plan costs few requests. The browser keeps the draft meanwhile; when it cannot (storage blocked or full), the pause is 1 second. Hiding the page also skips the pause, because a phone may close a hidden page without telling it, but only until 3 saves were sent: a student who looks at another tab or app after every course must not cost a save each time. After that the change waits for the pause. If the page is closed without notice meanwhile, the draft stays in this browser and is sent on the next visit, so another device shows it later. "Sign out" and "Switch account" first send what is waiting, for at most 2 seconds. The call is `PUT /api/plans/:term/:slot` with `{ name, courseIds }`. The Worker loads the catalog from its static assets binding (free, no extra request), runs `validatePlan`, and writes that plan's row. A save that changes nothing writes nothing and answers with the stored plan.
- **Load:** `GET /api/me` once per page visit, for guests too. It answers `{ user, plans, times, today }`: `user` is `{ id, role }`, or null for a guest or an ended session; `plans` holds every term and plan of the account; `times` the period times that differ from the official table; `today` the server's date. It is never cached. If another tab stored something while the page was opening, those plans may be older already, so the page fetches them once more with `GET /api/plans`.
- **No answer from the Worker** (it is down, over its daily limit, or takes over 8 seconds): the page says so and works on the browser's own plans, the last known period times (`icu:times:v1`) and the date of the static files. The calendar export is off, because it needs current times. A signed-in student's page keeps trying `GET /api/plans`, less and less often, and then saves. That call brings no period times, so the page keeps saying they may be out of date until it is opened again.
- **API details** (all need a signed-in account of any role; plans belong to the account): `GET /api/plans` gives `{ plans: [{ term, slot, name, updatedAt, courseIds }] }`. `PUT /api/plans/:term/:slot` takes exactly `{ name, courseIds }` (name at most 24 characters with no control characters, at most 20 ids, body at most 4 KB) and answers 200 with the saved plan, 400 for a bad shape, term or slot, 404 for a term with no catalog file, 413 for a large body, 422 `{ error: "invalid_plan", errors: [{ id, reason, with }] }` for unknown id, duplicate, clash, no time or too many. A refused save changes nothing. `DELETE` answers 204 and can be repeated. The Worker reads the term's catalog file through the assets binding once per save. A save is one statement. With a `base` (the save time the page built on, `null` for a new plan; `?base=` on `DELETE`, empty for none) it writes only while that is still the stored copy and answers 409 `{ error: "stale" }` otherwise, so of two saves at once only one succeeds. Without a `base` there is no check. Over 30 saves and deletes a minute by one account the answer is 429 `{ error: "too_many" }` and nothing changes.
- **Signing in with a guest draft:** for each term and plan number where the account has nothing saved, the draft is uploaded. Where it does, the student chooses (keep mine or use saved).
- **Merge rule (signed in):** the newest `updated_at` wins. A `dirty` local copy is sent first. If the server copy is newer than a dirty local copy, the student chooses.
- **Offline or limit hit:** Save fails quietly, the plan stays `dirty`, a badge says "Not saved yet", and it retries when the connection returns and on the next visit. After a 5xx or 429 answer, or none at all while the browser is online, the page also retries by itself: after about 30 seconds, then after twice the wait each time up to 10 to 15 minutes, with a random part so that open pages do not retry together. A hidden page waits until it is shown. A change by the student does not wait for that: it is sent after the usual pause.
- **Several tabs:** a change in one tab reaches the others through the browser copy. A page that comes back with the Back button reads that copy again first, because it was not told of changes made meanwhile, and sends what is still unsent.
- **Storage blocked or full:** the page holds the only copy, so the browser asks before it closes with an unsaved change, and a change in another tab does not replace it.
- **A course the list does not have:** the kept list may be older than the plan, so the page fetches the newest list first. Only a course missing from that one is taken out as no longer offered. If it cannot be fetched, the plan stays as it is. The page also fetches the newest list when the account refuses a plan (the kept list may show a course that was dropped or moved), and when it cannot read the kept one. A plan this corrects is sent again by itself.
- **Session ended** (expired, or signed out on another device): the page keeps the draft, says "Kept on this device. Sign in again to save" and links to the sign-in. The draft is saved on the next visit after signing in, or when the student returns to the open page.
- **Shared browser:** a page left open after a sign-out, or after another account signed in, reloads before it takes another edit. If the browser refuses storage and the page holds an unsaved plan, it does not reload: it takes no edits and keeps the plan until its account is signed in again. A sign-in that starts on the timetable returns there, because only that page sends the plans kept in the browser. When the timetable is next opened with nobody signed in, the copies of signed-out accounts are removed. Unsaved plans and term lists stay, because they exist nowhere else.
- **Limits:** plan number 1 to 3 only (a fourth is refused with 422), at most 20 courses per plan, a name of at most 24 characters. Terms must exist in the catalog list. The Worker enforces them and answers 422 with a reason.
- **Retention:** schedules are kept for 7 academic years, the current one included. Older ones are obsolete: the device and the account delete them permanently, and they cannot be added or saved again. A term more than 7 years ahead is refused too, so one account holds a bounded number of plans.
- **Delete:** `DELETE /api/plans/:term/:slot` clears that saved plan. The browser deletes a plan by emptying its own slot; the other plans keep their slots and contents, and only their order changes. The order is saved as `position` (1 to 3, absent or 0 means by slot) on `PUT /api/plans/:term/:slot`.
- **Security:** `/api/plans` routes need `requireUser` (reads the database). A user only ever touches their own rows, because the user id comes from the session, never the request. CSRF stays on. JSON bodies are size-limited.
- **Ratings and feedback** (milestone 8) always require sign-in. A guest who tries is sent to sign in.

## As built

- `/timetable` is open to everyone and is in the main navigation for all roles. It reads `/catalog/index.json` (written by the catalog update) for the list of terms, then one catalog file per term. Only the lists of the last two terms shown stay in memory; an older one is read again from the browser's copy. The first file is fetched while `GET /api/me` is still being answered: the term this browser was left on, or the current one. The list of terms is never shown from an old copy.
- The page is a static file, `public/timetable.html`, so opening it does not use the Worker. `npm run build:html` makes it from `src/views/timetable.tsx`. Its script and styles are in `public/assets/`, with a hash of their content in the name, so browsers keep them for a year. The page is the same for everyone: it holds the header and tab bar of each role, and the script shows the right one.
- The parts are `src/views/timetable.tsx` (markup) and `src/client/` (behaviour): `timetable.ts` starts the page, `list.ts` is the course list, `grid.ts` the grid, `plan-ui.ts` the plan bar and its dialogs, `terms.ts` the terms, `drag.ts` dragging, `export.ts` the calendar file and registration sheet; `plans.ts` does storage and saving. The rules stay in `src/timetable/` (`grid.ts`, `filter.ts`, `store.ts`, `terms.ts`), covered by unit tests.
- The major filter is a script of its own, `src/client/majors.ts`. The page loads it, and then `/catalog/majors.json`, only when `index.json` names a date for the majors. Until then there is no control and no request. A major keeps the courses whose code is listed for it; with several picked, a course needs one of them. A missing or broken file shows "The major filter is unavailable." and changes nothing else.
- Open questions 1 and 2 were answered as follows: terms with a catalog file, and those the student adds or enrolls in, get a chip (a term with no course list shows its empty plans but takes no courses), and super blocks carry a "Super" tag.
- Saving: status shows Saved on this device only (guests), Not saved yet, Not saved yet (offline), Saving, sign in again, or why the account refused a plan. Sign-in merges as described above; when both sides differ the student picks a version.
- A phone cannot drag a card to the grid (only one view shows at a time), so Add is the phone path; long-press drag works for moving a block to the trash.

## Free-tier cost

Guests cost one call after the page and catalog load. A signed-in student: 1 call per visit and at most 4 saves while building an 8-course plan, also when looking at other tabs in between. Two cases cost more: changes over 320 seconds apart make one save each, and every time the page is left it sends what is waiting. That is 1 D1 read at load and 1 row written per save (2 for a new plan, 0 when nothing changed). Three plans per term do not change this, because only the plan being edited is saved. The page and the catalog files are static assets, so browsing is free.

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
- Up to 3 plans per term (Autumn, Winter or Spring plus the year, such as 2026 Autumn), to compare options. Tabs switch between terms. A plan keeps its slot (Plan 1, 2 or 3); its place in the plan bar is a separate order that moves change. A student adds a plan with "New plan" (shown as "+" on a phone, and "Max 3" when there are three), and moves, renames, clears or deletes the open plan from the options menu. Deleting empties only that plan's slot. A signed-in student's plans are saved to the account.
- Super period times and days: from ICU's official table (above).
- Most features work without sign-in. Ratings and feedback need it.

## Open questions for the owner

1. Should the Spring term appear in the tabs before its catalog exists? Default: only terms that have a catalog file get a tab.
2. Super periods do not appear in the screenshot of the old ICUrriculum grid. Do you want a small "Super" tag on those blocks? Default: yes.
3. The catalog update questions are listed in `docs/specs/2-catalog-update.md`.
