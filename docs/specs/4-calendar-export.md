# Milestone 4: calendar export (design)

Issues #138, #139, #169, #170, built in that order.

## Goal

- An admin sets period and super period times once. The grid, clash rules, server plan check and export all use them.
- A student downloads a plan as a calendar file, with each class repeating weekly through the term.
- A student is told when a planned course changes.
- A student has a compact sheet to read or print on registration day.

## Out of scope

- Direct calendar sync or any new Google permission.
- Editing which days have super periods, how many periods exist, or term dates in the app.
- Email or push notices, student reports of changes, registering in ICU's system.
- Offline loading of the page (no service worker).

## Decisions

| # | Decision | Reason | Reversible |
|---|---|---|---|
| 1 | Export is an `.ics` file built in the browser | Free, no permission, no request | Yes |
| 2 | Saved times live in one D1 table. No rows means the official table | Reset is one `DELETE` | Yes, with a new migration |
| 3 | The `/timetable` page carries the times in `data-times` | No extra Worker request | Yes |
| 4 | If the page cannot read the times, it logs the error, uses the official times and turns export off | The page must survive peak; a wrong calendar is worse than none | Yes |
| 5 | The server plan check never falls back. A read error is a 500 and the page retries | The server is the authority | Yes |
| 6 | Pure rules take `times` as a required argument, with no module variable and no default | The type checker finds every caller; no state shared between requests | Yes |
| 7 | A saved plan that newly clashes is kept as is. The page names the pair. The server refuses every save of it until no clash is left | Keeps "no clashes" true without deleting a student's choice | Yes |
| 8 | Term dates are a constant in code, changed by pull request | Three terms a year; no admin screen needed | Yes |
| 9 | Courses whose note contains `RECESS` are left out of the file and named | They meet in a recess, not weekly in term | Yes |
| 10 | Change notices compare with a snapshot kept in this browser | No storage or request; works signed out. A dismissal does not follow to another device, and a new device starts silently | Yes |
| 11 | Changes that count: time, room, instructors, credits, removal | These change what a student does. Title and mode do not | Yes |
| 12 | Sheet rows: registration number, course code and section, title, periods, credits; then the total | What a student needs to copy | Yes |
| 13 | The sheet is a view inside the timetable page | It needs no request once the page is open. That is how #170's "when the server is unavailable" is met: an open page keeps working, but opening `/timetable` still needs the Worker | Yes |
| 14 | Times must be `HH:MM` in one day, every period at least 30 minutes long, normal periods in order without overlap, and at least 40 minutes between periods 3 and 4 | The grid draws rows from these. A row too low for its label grows and pushes the blocks out of line | Yes |

## Needs the owner

| Item | What ships safely without it |
|---|---|
| Period 8 time. The official table stops at period 7 | The inferred 19:40 to 20:55; the admin page can change it |
| Whether ICU Founders' Day (June 15) or Christianity Week (May) cancel, move or shorten classes. The calendar does not mark them "No Classes". ICU's [2009 self-study](https://www.icu.ac.jp/about/docs/self-study-report2009.pdf) says classes were cut to 60 minutes in Christianity Week; whether that still holds is unverified | They export as normal class days at normal times |
| Last class day. The calendar gives no "classes end" line; this spec uses the day before the first Reading Day | The derived dates below |
| Whether any course with a set period runs for only part of a term (not marked in the catalog) | Every exported course repeats all term; the dialog says so |
| Try the file with a real iPhone, Android phone and ICU Google account | The dialog only gives the computer import steps |
| Add each new year's dates. 2028 Spring is published as provisional and is left out | A term without dates shows a message instead of a download |

## Term dates (official)

Source index: https://www.icu.ac.jp/en/about/calendar/. Files: `https://www.icu.ac.jp/en/about/images/academic_calendar_<yy>_E_<n>.pdf` (`yy` = 26 or 27; `n` = 1 Spring, 2 Autumn, 3 Winter). Read on 2026-12-23. `first` is "Classes Begin". `last` is derived (see above).

| Term | first | last | No classes (between first and last) |
|---|---|---|---|
| 2026S | 2026-04-11 | 2026-06-17 | 05-02, 05-04, 05-05, 05-06 |
| 2026A | 2026-09-05 | 2026-11-10 | 10-10 to 10-13 |
| 2026W | 2026-12-04 | 2027-02-22 | 12-23, 12-24 to 01-05, 01-11, 02-05, 02-06 |
| 2027S | 2027-04-10 | 2027-06-16 | 05-01, 05-03, 05-04, 05-05 |
| 2027A | 2027-09-04 | 2027-11-10 | 10-09 to 10-12, 11-03 |
| 2027W | 2027-12-03 | 2028-02-21 | 12-23, 12-24 to 01-05, 01-10, 02-04, 02-05 |

Some national holidays have classes (April 29, several in September, February 11). They are not in the list.

Period times: "New Timetable (from Academic Year 2025)", linked from https://office.icu.ac.jp/iee/academics/. It matches the current `NORMAL` 1 to 7 and `SUPER` values in `src/timetable/schedule.ts`.

## Data model

`migrations/0006_period_times.sql`

```sql
-- Period times edited by the admin, in minutes since midnight. No rows means the official table.
CREATE TABLE period_times (
  is_super  INTEGER NOT NULL CHECK (is_super IN (0, 1)),
  period    INTEGER NOT NULL CHECK (period BETWEEN 1 AND 8),
  start_min INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min   INTEGER NOT NULL CHECK (end_min BETWEEN 0 AND 1439),
  PRIMARY KEY (is_super, period),
  CHECK (end_min > start_min),
  CHECK (is_super = 0 OR period IN (4, 5, 7))
) STRICT;
```

Order, overlap and lunch rules span rows, so `checkTimes` enforces them. Save and reset each run as one `db.batch`. The migration only adds a table, so it is safe to apply before the new code.

`src/db/period-times.ts`: `readTimeRows(db): Promise<TimeRow[]>`, `saveTimes(db, times)` (delete, then 11 inserts), `resetTimes(db)`.

Browser only (`localStorage`): key `icu:seen:v1`, or `icu:seen:v1:u<id>` when signed in, like the plans key in `src/client/plans.ts`. It holds course data only.

## Routes

`hono/csrf` covers the forms. Nothing here logs an email.

| Method and path | Who | Input and limits | Responses |
|---|---|---|---|
| GET `/admin/times` | admin | `done` = `saved` or `reset`; anything else is ignored | 200 form; 302 `/auth/login` signed out; 403 not admin; 500 read error (no fallback) |
| POST `/admin/times` | admin | urlencoded, at most 2048 characters. Exactly 22 fields, once each: `n1_start`, `n1_end` to `n8_end`, and `s4_*`, `s5_*`, `s7_*`. Each `HH:MM` | 303 `/admin/times?done=saved`; 400 missing, unknown or repeated field; 413; 422 form again with the typed values and errors, nothing stored; 401 form again with the typed values and a sign-in link; 403 not admin or cross-site; 500 |
| POST `/admin/times/reset` | admin | urlencoded, `confirm=yes` only, at most 64 characters | 303 `/admin/times?done=reset`; 400; 413; 401; 403; 500 |
| GET `/timetable` | anyone | none | 200 always. `data-times` is the JSON of `Times`, or empty after a read error |
| PUT `/api/plans/:term/:slot` | signed in | unchanged | Unchanged codes. Clashes use the saved times (422 `invalid_plan`); times unreadable gives 500 |

## Pure functions

`src/timetable/schedule.ts`

```ts
export type Span = readonly [start: number, end: number]; // minutes since midnight
export type Times = { normal: Readonly<Record<number, Span>>; super: Readonly<Record<number, Span>> };
export type TimeRow = { super: boolean; period: number; start: number; end: number };
export type TimeError = { super: boolean; period: number; reason: "range" | "short" | "overlap" | "lunch" };
export const OFFICIAL: Times; // today's NORMAL and SUPER
export function slotRange(slot: Slot, times: Times): Range;
export function timesFrom(rows: readonly TimeRow[]): Times; // OFFICIAL overlaid with rows
export function timeRows(times: Times): TimeRow[]; // 11 rows: normal 1-8, super 4, 5, 7
export function checkTimes(times: Times): TimeError[]; // empty when valid
export function parseClock(text: string): number | null; // strict "HH:MM"
export function readTimes(json: string | undefined): Times | null; // null if empty, malformed or invalid
```

`range`: not a whole number in 0 to 1439. `short`: the end is less than 30 minutes after the start (this covers an end before the start). `overlap`: a normal period starts before the previous one ends. `lunch`: period 4 starts less than 40 minutes after period 3 ends. `parseSlot` does not change, so the catalog job is untouched.

`grid.ts`, `plan.ts`, `filter.ts`

```ts
export function blocksOf(plan: Course[], times: Times): Block[];
export function gridShape(blocks: Block[], times: Times): { days: Day[]; start: number; end: number };
export function periodRows(times: Times, shape: { start: number; end: number }): Row[];
export function refusalMessage(course: Course, result: AddResult, plan: Course[], times: Times): string;
export function lanes(blocks: { day: Day; start: number; end: number }[]): { lane: number; of: number }[];
export function clashes(plan: Course[], course: Course, times: Times): Course[];
export function canAdd(plan: Course[], course: Course, times: Times): AddResult;
export function validatePlan(courseIds: string[], catalog: Course[], times: Times): /* as now */;
export function planClashes(plan: Course[], times: Times): [Course, Course][]; // each pair once, plan order
export function searchCourses(courses: Course[], q: Query, times: Times): Course[];
export type SheetRow = { id: string; code: string; title: string; periods: string; credits: string };
export function sheetRows(courseIds: string[], catalog: Course[]): SheetRow[]; // code order, unknown ids last
```

- `gridShape`: `start` is the earlier of period 1 start minus 5 (not below 0) and the earliest block. `end` is period 7 end plus 5; if a block ends later, it is the later of period 8 end plus 5 and the last block end.
- `periodRows`: rows turn over halfway between one period's end and the next start (rounded down). Lunch runs from period 3 end plus `h` to period 4 start minus `h`, `h` = 5. Row 8 appears only when `end` is past period 7 end plus 5. With `OFFICIAL` the rows equal today's.
- `HALF_BREAK`, `DAY_START`, `END_P7` and `END_P8` go away. `src/client/timetable.ts` uses `HALF_BREAK` to drop a super-period mark that sits on a row line; it now drops a mark whose time equals the start of any normal period in `times`.
- `lanes`: blocks that overlap on one day share the column width side by side, so a clashing block is never hidden.

`src/timetable/calendar.ts`

```ts
export type TermDates = { first: string; last: string; noClass: readonly string[] }; // YYYY-MM-DD
export const TERM_DATES: Readonly<Record<string, TermDates>>; // the table above, with its source URL
export function classDates(day: Day, dates: TermDates): { held: string[]; skipped: string[] };
export function calendarFile(plan: Course[], term: string, times: Times, now: Date):
  { text: string; left: { course: Course; why: "recess" | "no_time" }[] } | null; // null: no dates
```

- One `VEVENT` per course slot. `DTSTART` is the first held date; `RRULE:FREQ=WEEKLY;UNTIL=<last>T145959Z`; one `EXDATE` per skipped date after `DTSTART`.
- Times use `TZID=Asia/Tokyo`, with a fixed `VTIMEZONE` (+0900, no summer time).
- `UID` = `<term>-<id>-<day>-<period>[s]@icu-cosu-regi`, stable between downloads. `DTSTAMP` = `now` in UTC.
- `SUMMARY`: code, section, title, plus "(practice)" for practice slots. `LOCATION`: room. `DESCRIPTION`: instructors.
- Text escapes backslash, `;`, `,` and newlines, and drops other control characters. Lines end CRLF and fold at 75 bytes without splitting a character.
- The plan name and anything about the user stay out of the file.

`src/timetable/seen.ts`

```ts
export type Snap = { code: string; title: string; slots: string[]; practice: string[]; room: string; instructors: string[]; credits: string };
export type Entry = { snap: Snap | null; gone?: "new" | "seen" };
export type Seen = { v: 1; courses: Record<string, Entry> }; // key "2026A/30101"
export type Change = { id: string; code: string; title: string; removed: boolean;
  fields: { field: "time" | "room" | "instructors" | "credits"; before: string; after: string }[] };
export function parseSeen(text: string | null): Seen; // bad input gives an empty one
export function updateSeen(seen: Seen, term: string, planned: string[], catalog: Course[]): Seen;
export function changesIn(seen: Seen, term: string, catalog: Course[]): Change[];
export function dismiss(seen: Seen, term: string, catalog: Course[]): Seen;
```

- `planned` is every course id in any plan of the term.
- `updateSeen`: a new planned course gets a silent snapshot. A planned course missing from the catalog becomes `gone: "new"` (`snap` null if never seen). An entry no longer planned is deleted, except `gone: "new"`. A course that returns loses `gone`.
- `changesIn`: `gone: "new"` entries, and planned entries whose counted fields differ. Slots and instructors compare as sets.
- `dismiss`: changed entries take the current values; `gone: "new"` becomes `"seen"`.

## Screens

All screens: keyboard reachable, visible focus, 44 px tap targets, no meaning by colour alone, Lighthouse accessibility 100, no console messages.

**Admin times (`/admin/times`).** Says whether official or edited times are in use. One group per period: a `fieldset` with legend ("Period 4", "Super 4"), two `type="time"` inputs with labels, and the official time as a hint. Laptop: two columns of groups. Phone: one. "Save times" says that saved plans may start to clash. Reset is a separate form with a required "I want the official times back" checkbox. Errors: a summary at the top linking to each group, the message tied by `aria-describedby`, typed values kept. Success: a `role="status"` line. The requests and times pages link to each other.

**Notice bar (timetable).** One compact line above the grid and list; hidden when empty. It must fit the fixed frame at 360 px wide.
- Clash: "MAT101 and PHY201 now overlap. Remove one." Each code opens the course detail, which has Remove. Signed in, add "Changes are not saved until then."
- Changes: "2 courses changed" with "See changes". The dialog lists code, title, and "was / now" per field; "No longer offered" for removals (with "Course no. 30101" when nothing else is known); "Now overlaps X" where true. "Dismiss" clears it; "Close" keeps it.
- A new notice is announced once through `role="status"`.
- The notice covers the open term. In `pickTerm` (after the catalog loads) and in `onData` (after the account's plans arrive), run `updateSeen`, store it, then call `pruneUnknown`. The snapshot must be taken first. Today `pruneUnknown` runs only in `pickTerm`.
- The notice replaces the toast "N courses in your plans are no longer offered". Keep the toast only when storage is blocked.
- Blocked storage: no change notices, no error. A catalog that fails to load leaves the snapshot alone.

**Calendar dialog.** "Calendar" button in the plan bar (on a phone, "Calendar file" in the options menu of the plan), disabled for an empty plan. Shows term, first and last class day, the courses left out and why, and "Download file" (`icu-<term>-plan<slot>.ics`). Says: the file does not update itself; holidays follow ICU's calendar; check courses that do not run all term. Import steps for a computer: Google Calendar, Settings, Import and export (Google describes import on a computer only: https://support.google.com/calendar/answer/37118). Suggests a new calendar so it can be removed in one step. No dates: a sentence replaces the button. Times not loaded: "Period times could not be loaded. Reload to export." The same on laptop and phone.

**Registration sheet.** "Sheet" button in the plan bar (on a phone, "Registration sheet" in the options menu of the plan), disabled for an empty plan. Replaces the grid and list with a heading (term, plan name), a table, the credit total, "Print" and "Back". Focus moves to the heading and returns on Back. Laptop: five columns. Phone: each course is a stacked block, with no sideways scroll. Print: only the sheet, black on white, no header or tab bar, the page height released, rows not split across pages. It reads only what the page already holds.

## Free-tier cost

- Worker requests: no new ones for students. Calendar, notices and sheet make none.
- D1: one read of at most 11 rows per timetable page view and per plan save. At 4000 students and 15 such calls a day that is under 700k rows read, inside the roughly 5M in `docs/ideas/2-free-stack.md` (verify current limits).
- Writes: only when the admin saves or resets (about 22 rows).

## Work items

Unit tests are written first. Each item also passes lint, typecheck, unit tests and build. Run only the browser test being written; the full suite runs once at the end.

### 1. refactor: pass period times to the timetable rules (#138). STANDARD

Depends on: nothing.
Files: `src/timetable/schedule.ts`, `grid.ts`, `plan.ts`, `filter.ts`, `src/routes/plans.ts`, `src/client/timetable.ts`, `tests/schedule.test.ts`, `grid.test.ts`, `plan.test.ts`, `filter.test.ts`, `e2e/timetable.e2e.ts`.
Accept: every time-dependent function takes `Times`; callers pass `OFFICIAL`; nothing on screen or in the API changes; cells, super-period marks and row lines follow `times`, not fixed numbers.
Tests first: rows and shape with `OFFICIAL` equal today's values; the super-period marks with `OFFICIAL` are unchanged; a moved period 3 changes rows and clashes; unequal breaks tile with no gap; period 8 row only when needed.

### 2. feat: admin page for period times (#138). SENSITIVE

Depends on: 1.
Files: `migrations/0006_period_times.sql`, `src/db/period-times.ts`, `src/routes/admin.tsx`, `src/timetable/schedule.ts`, `tests/period-times.test.ts` (new), `tests/schedule.test.ts`, `e2e/flows.e2e.ts`.
Accept: the routes table holds; only an admin reads the page or writes; invalid input stores nothing; reset removes all rows.
Tests first: each response code per route, including student, professor, signed out and a foreign Origin; the database rejects end before start and super 6; each `TimeError`; save then reset.

### 3. feat: use the saved period times everywhere (#138). SENSITIVE

Depends on: 2.
Files: `src/routes/timetable.tsx`, `src/routes/plans.ts`, `src/client/timetable.ts`, `src/client/plans.ts`, `src/client/styles.css`, `src/timetable/plan.ts`, `grid.ts`, `tests/plans.test.ts`, `timetable-page.test.ts`, `plan.test.ts`, `grid.test.ts`, `e2e/timetable.e2e.ts`.
Accept: the page gets its times through one function, because `6-hardening.md` later moves them out of the page; after an admin change the grid, slot filter, add refusal and server check agree; the page makes no new request; a saved plan that now clashes keeps its courses, shows both blocks and the clash line; the refused-save text for a clash also says to reload if no overlap is shown; tap targets stay 44 px when a period gets shorter: the smallest scale is 45 px divided by the shortest period, super periods included, not the fixed `PX_MIN`, and it wins over `PX_MAX`.
Tests first: `PUT` that passes with official times is 422 after a change, and the reverse; unreadable times gives 500 on `PUT` and a 200 page with an empty `data-times` and a logged error; `planClashes` and `lanes`; browser test of the clash line and removal.

### 4. feat: download a plan as a calendar file (#139). STANDARD

Depends on: 3.
Files: `src/timetable/calendar.ts`, `src/client/export.ts`, `src/client/timetable.ts`, `src/routes/timetable.tsx`, `src/client/styles.css`, `tests/calendar.test.ts`, `e2e/timetable.e2e.ts`.
Accept: the file imports into a calendar with each class weekly in Japan time, on the saved times, with no class on the listed days; recess courses are named and left out; missing dates and fallback times block the download.
Tests first: `TERM_DATES` rows have real dates in order and `first` and `last` match the table; a Saturday course in 2026S skips May 2; a Monday course in 2026W skips the break and January 11; April 29 is held; folding and escaping with Japanese text; unknown term gives null; browser test reads the downloaded file.

### 5. feat: notice when a planned course changes (#169). STANDARD

Depends on: 3.
Files: `src/timetable/seen.ts`, `src/client/changes.ts`, `src/client/timetable.ts`, `src/routes/timetable.tsx`, `src/client/styles.css`, `tests/seen.test.ts`, `e2e/timetable.e2e.ts`.
Accept: the issue's criteria, signed out and signed in; a dismissed notice returns only on a further change; no new dynamic request.
Tests first: each counted field; title-only change is silent; removed with and without a snapshot; dismiss then reload; a removed course stays dismissed while an account copy still lists it; a course the student removed raises nothing; browser test with a changed catalog response.

### 6. feat: registration-day sheet (#170). STANDARD

Depends on: 1.
Files: `src/timetable/plan.ts`, `src/client/sheet.ts`, `src/client/timetable.ts`, `src/routes/timetable.tsx`, `src/client/styles.css`, `tests/plan.test.ts`, `e2e/timetable.e2e.ts`.
Accept: every course of the plan and the credit total; opens signed out; still opens with the network off after the page has loaded; prints only the sheet; readable at 360 px.
Tests first: `sheetRows` order, periods text and unknown id; browser test with print media emulation and the network off.
