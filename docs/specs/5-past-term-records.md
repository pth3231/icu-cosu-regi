# Milestone 5: Past-term records (design)

Status: proposed. Scope source: `docs/ideas/1-overview-ideas.md`, priority 5.

A student records the courses of finished terms, with credits and passed or not passed. Milestone 7 (graduation check) reads these records. The timetable also opens on the current term when a new one starts.

## Goal

- Turn a finished term's plan into a record in one short form.
- Add courses by hand: terms from before the app, courses missing from the catalog, transfer and exchange credits.
- Show recorded terms and the credit total.
- Keep records when old plans are deleted and when catalog files change.
- Make the start of a new term clear: the current term opens, and finished terms are listed for recording.

## Out of scope

- Graduation rules, requirement groups, majors, entry year (milestone 7).
- Grades and GPA.
- Importing a transcript or anything from ICU systems.
- Filling a hand-typed course from the catalog.
- Records without sign-in, export, a delete-all button (deleting an account removes its records).
- Enforcing credit limits, prerequisites or retake rules.

## Decisions

| Decision | Reason | Reversible |
|---|---|---|
| Records live only in the account. Nothing is kept in the browser. | One source of truth: no merge or conflict rules. The overview already gives records to signed-in students. | Yes |
| Server-rendered pages and plain HTML forms. No client script, no JSON API. | One request per save, none per tap. Least code. | Yes |
| A record is a copy: code, title, credits, counted flag, result. No link to a plan or a catalog file. | It must survive the 7-year plan purge and catalog changes. | No (old data would have no link) |
| Only `passed` or `not_passed`. No grades. | Less private data. | Adding grades later is possible, but past entries stay without them |
| The server does not check an entry against the catalog. | Records are self-reported, private, and only affect the student's own check. Manual and imported rows are the same. | Yes |
| A course code is required, and unique inside a term. Without a code the student types a short label. | The database can enforce it, and each row costs one write. | Yes, by migration |
| The same code may appear in several terms. Every passed entry counts. The page names codes passed more than once. | Retakes work. Some courses earn credit each term (senior thesis is `3/(9)`). No retake rule is invented. | Yes |
| One save replaces one term. At most 30 courses per term and 40 terms. | Few writes per save and a bounded account. | Yes |
| A plan import marks every course `passed`. The student changes the exceptions. | Most courses are passed, so this is the shortest path. | Yes |
| Credits in parentheses, such as `(9)`, are counted once, by the student, in the last term of the course. | They are the total of a course taught over two or three terms (see below). The catalog lists the full number in every term, so counting each term would triple it. | Yes |
| `other` is the bucket for credits with no ICU term. | Regulations allow credits from elsewhere (see below). | Yes |
| Only the current term and earlier can be recorded. | A future term cannot be completed. The current one is allowed because classes end before the app's term changes. | Yes |
| The entry year stays where it is (browser term settings). | Only milestone 7 needs it in the account. | Yes |

## Needs the owner

None of these blocks the build. Records keep the raw facts, so milestone 7 can apply rules later.

1. **Credits in parentheses.** The [course handbook](https://campus.icu.ac.jp/public/ehandbook/CourseList.aspx?lang=E) says these English courses run over two or three terms "which must be taken in sequence". For Stream 3, 9 + 6 + 4 and the 3 credits of Research Writing make the 22 credits ICU requires, so they count toward graduation, once. Please confirm. Until then the student ticks "Counts in total" in the last term, and the form says so.
2. **Credits needed to graduate.** The [requirements page](https://www.icu.ac.jp/en/academics/undergraduate/requirements/) says 130 for students who enrolled in academic year 2025 or later. Article 27 of the [2022 regulations](https://www.icu.ac.jp/en/about/docs/regulations_2022_en.pdf) says 136. Milestone 5 shows no target.
3. **GPA.** The [evaluation page](https://www.icu.ac.jp/en/academics/undergraduate/evaluation/) lists grades A to E, E being a fail. Whether graduation also needs a minimum GPA is unverified. If it does, passed or not passed cannot check it.
4. **Retakes.** ICU's rule for repeating a course is unverified.
5. **Transfer credits.** Articles 45 and 51 of the regulations above set limits (40, 30, 60 combined). The app does not enforce them.
6. **Privacy text.** Please read the new privacy line (work item 3) before release.

## Data model

Migration `migrations/0007_records.sql`. It only adds tables, so it is safe to run before the new code.

```sql
CREATE TABLE record_terms (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term       TEXT    NOT NULL CHECK (term = 'other' OR term GLOB '2[01][0-9][0-9][SAW]'),
  updated_at TEXT    NOT NULL,
  PRIMARY KEY (user_id, term)
) WITHOUT ROWID;

CREATE TABLE records (
  user_id INTEGER NOT NULL,
  term    TEXT    NOT NULL,
  code    TEXT    NOT NULL CHECK (length(code) BETWEEN 1 AND 16),
  title   TEXT    NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  credits REAL    NOT NULL CHECK (credits BETWEEN 0 AND 30),
  counted INTEGER NOT NULL CHECK (counted IN (0, 1)),
  result  TEXT    NOT NULL CHECK (result IN ('passed', 'not_passed')),
  PRIMARY KEY (user_id, term, code),
  FOREIGN KEY (user_id, term) REFERENCES record_terms(user_id, term) ON DELETE CASCADE
) WITHOUT ROWID;
```

`src/db/records.ts`, every query filtered by the session's user id:

```ts
type TermRecord = { term: string; updatedAt: string; entries: Entry[] };
listRecords(db: D1Database, userId: number): Promise<TermRecord[]>   // one db.batch; terms oldest first by termOrder, `other` last; entries by code
saveTerm(db: D1Database, userId: number, term: string, entries: Entry[]): Promise<void>
deleteTerm(db: D1Database, userId: number, term: string): Promise<void>
```

`saveTerm` upserts the `record_terms` row, deletes the term's `records` and inserts the new ones in one `db.batch()`, so a failed insert changes nothing.

## Routes

`src/routes/records.tsx`, mounted at `/records`. Any signed-in role, its own rows only. CSRF is the app-wide check. Every response sends `Cache-Control: private, no-store`. Course codes and titles are never logged.

### `GET /records` (`requireUserPage`)

- 200: recorded terms, the total, and the terms waiting to be recorded. `?saved=<term>` shows a confirmation if the term is valid and is ignored otherwise.
- 302 to `/auth/login` when signed out. 500: the app's error page.

### `GET /records/open?year=YYYY&season=S|A|W` (`requireUserPage`)

The "Add a term" form. Registered before `/:term`.

- 303 to `/records/<term>`. 302 when signed out.
- 400 page: year not 2000 to 2100, or unknown season.
- 422 page: the term is after the current one ("This term has not finished").

### `GET /records/:term` (`requireUserPage`)

`term` is `other` or a term up to the current one. Optional `from=1|2|3` fills the form from that saved plan, only when the term has no record yet.

- 200: the form, with the stored rows (or plan rows) and 5 blank rows, at most 30 in all.
- 200 with a note: the plan is empty or missing, or the term's catalog cannot be read (blank rows). Plan courses no longer in the catalog are listed by registration number to type by hand.
- 302 when signed out. 400 for any other `from`. 404 for any other `term`. 500: error page.

### `POST /records/:term` (`requireUser`)

Body: `application/x-www-form-urlencoded`, at most 64 KB (`bodyLimit`).

| Field | Limit |
|---|---|
| `user` | the account id the page was made for |
| `base` | the term's `updated_at` when the page was made, or empty |
| `intent` | `save` or `delete` |
| `code.N` | N 0 to 29; 1 to 16 characters after cleaning (Unicode NFKC, spaces and invisible characters removed, upper case), no control characters. `ela 030` and full-width `ＥＬＡ０３０` both become `ELA030`, which the graduation check matches |
| `title.N` | 1 to 200 characters after trimming, no control characters. Lengths count characters as SQLite does: `[...text].length` |
| `credits.N` | `3`, `1.5`, `1/3` or `3 1/3`; 0 to 30 |
| `counted.N` | `on` or absent |
| `result.N` | `passed` or `not_passed` |
| `remove.N` | `on` or absent |

A row with code, title and credits all blank is ignored. A removed row is dropped without checks. Saving no rows of a recorded term, or `intent=delete`, deletes the term.

| Status | When |
|---|---|
| 303 to `/records?saved=<term>` | saved or deleted |
| 400 | not a form body, unknown field, N out of range, bad `intent` or `result` |
| 401 | signed out, the session was ended elsewhere, or the account no longer exists: the form again with the typed values and a link to sign in in a new tab |
| 403 | cross-site post (`hono/csrf`), or `user` is not the signed-in account: the form again with the typed values, still marked as that account's |
| 404 | invalid or future term |
| 409 | `base` differs from the stored time: the form again with the typed values, the new `base` and "Changed in another tab or device. Saving again replaces it." |
| 413 | body over 64 KB |
| 422 | the form again with typed values and errors: missing, too long or invalid field, code used twice, a new term without any course, or a 41st term |
| 500 | error page, nothing changed |

The stale check reads and then writes, like plan saving. Mark it with a `shortcut:` comment.

## Pure functions

New `src/records/rules.ts`, no browser or Worker imports.

```ts
export type Result = "passed" | "not_passed";
export type Entry = { code: string; title: string; credits: number; creditsCounted: boolean; result: Result };
export type Row = { code: string; title: string; credits: string; counted: boolean; result: Result; remove: boolean };
export type RowError = { row: number; field: "code" | "title" | "credits"; reason: "required" | "too_long" | "invalid" | "duplicate" };
export type Post = { user: string; base: string; intent: "save" | "delete"; rows: Row[] };
export const MAX_ROWS = 30;
export const MAX_TERMS = 40;

export function parsePost(fields: Record<string, unknown>): Post | null;
export function parseCredits(text: string): number | null;
export function checkRows(rows: Row[]): { ok: true; entries: Entry[] } | { ok: false; errors: RowError[] };
export function rowsFromPlan(courseIds: string[], catalog: Course[]): { rows: Row[]; missing: string[] };
export function summarize(entries: Entry[]): { earned: number; notCounted: number; repeated: string[] };
export function termsToRecord(planTerms: string[], recorded: string[], today: string): string[];
```

- `parsePost`: null for anything the 400 row above describes.
- `parseCredits`: accepts the shapes above, including what `formatCredits` prints. `1/3` gives a third. Anything else, or over 30, gives null.
- `checkRows`: skips blank and removed rows, cleans codes and titles as in the field table, compares cleaned codes for duplicates, reports every error with its row number.
- `rowsFromPlan`: in plan order, `result: "passed"`, credits through `formatCredits` (empty if the catalog has null), counted from `creditsCounted`. Unknown ids go to `missing`.
- `summarize`: `earned` is passed and counted, `notCounted` is passed and not counted, both rounded by `totalCredits` (its parameter widens to `Pick<Course, "credits" | "creditsCounted">[]`). `repeated` lists codes passed more than once, sorted.
- `termsToRecord`: plan terms up to the current one and not recorded, newest first, no duplicates.

In `src/timetable/terms.ts`:

```ts
export function termOrder(term: string): number; // Spring < Autumn < Winter inside a year
export function openingTerm(shown: string[], remembered: string, today: string): string;
```

`termOrder` replaces the private `termKey` in `store.ts`. It takes real terms only; callers place `other` last themselves. Term strings must not be compared as text for season order (`2026A` sorts before `2026S`).

`openingTerm` returns the first that applies: the remembered term if shown and not before the current term; the current term if shown; the remembered term if shown; the latest shown term. So a student planning ahead stays there, and a finished term stops opening once a newer one is available.

## Screens

Main navigation and the phone tab bar get **Records** for signed-in users. The home page gets a Records link.

**Records page.**
- Top: "N credits passed", then "M more marked not counted" if any, and the repeated codes if any.
- "To record": each finished term with a saved plan and no record, one button per non-empty plan ("From Plan 1", or its name). The current term is tagged "Current term". A line says that only plans saved to the account appear.
- "Recorded": terms newest first, `other` last as "Transfer and other credits". Each has its credit total, the courses (code, title, credits, Passed or Not passed) and **Edit**.
- "Add a term": year and season, then Open. A link "Add transfer or other credits".
- "Plan the next term" links to the timetable.

**Term form.** One fieldset per course: Code, Title, Credits, "Counts in total", Result, Remove. **Save** at the bottom. **Delete this term** sits inside a closed `<details>`, so it takes two actions. Hints: "No course code? Type a short label, such as TRANSFER-1." and, shown when a row's credits came from the catalog as not counted, "This course runs over several terms. Tick Counts in total only in its last term."

**Laptop.** Recorded terms are tables. Form rows are one line each under column headings.

**Phone (375 px).** Lists and form rows stack. No sideways scroll. Targets are at least 44 px.

**Accessibility.** Every input has a visible or programmatic label. Each fieldset has a legend ("Course 3"). Errors are summarised at the top with links to the fields, and each field points to its message with `aria-describedby`. The result is always written in words. The saved message is a status region. Everything works with a keyboard and without scripts.

**Empty and error states.**
- No records, no plans: "No records yet", with Add a term and a link to the timetable.
- Catalog unreadable or course gone: the note described under `GET /records/:term`.
- Stale or invalid save: the form keeps what was typed.
- Offline: the browser's own error page. Reloading it once online sends the form again. Back shows the saved rows, not the typed ones: the form turns off the browser's autofill, because Chromium put old fields into newly loaded rows and a save could then delete the wrong course. The timetable is unaffected.

## Free-tier cost

- Timetable: no new request. No request per tap anywhere.
- Records page: 1 request and a few D1 reads (user, records, plans). Importing also reads one static catalog file.
- Save: 2 requests (post, then redirect). For n courses a new term writes about n + 1 rows, an edit about 2n + 2.
- Worst case, 4000 students each record 7 terms of 8 courses: about 250,000 rows. The limit is 100,000 a day, shared with plan saving, so this must spread over at least three days. Recording is optional and spread out in normal use, but it may fall in registration weeks. Watch the D1 write count after release.

## Work items

Each is one PR. Tests are written first and fail first. Each needs lint, typecheck and unit tests clean.

### 1. Record rules (STANDARD)

- Files: `src/records/rules.ts`, `src/timetable/plan.ts` (widen `totalCredits`), `src/timetable/terms.ts`, `src/timetable/store.ts`, `tests/records.test.ts`, `tests/terms.test.ts`.
- Depends on: nothing.
- Done when: the functions above behave as described and store tests still pass.
- Tests first: every credit shape and rejects (`-1`, `31`, `abc`, `2/3 1`); blank and removed rows; duplicate code differing only in case; three thirds make 1; a thesis passed three times gives 9; a `(9)` course passed in three terms and counted in the last gives 9; a failed course adds nothing; a code with spaces or full-width letters is cleaned; `termsToRecord` in January (current is the previous year's Winter); `termOrder` for S, A, W.

### 2. Records table and queries (SENSITIVE: migration, privacy)

- Files: `migrations/0007_records.sql`, `src/db/records.ts`, `tests/records-db.test.ts`.
- Depends on: 1.
- Done when: the migration applies to an empty and a current database; saving replaces only that user's term; a failed batch changes nothing; deleting a user removes all records; `purgePlansBefore` leaves records.
- Tests first: each CHECK rejects a bad value; duplicate code in a term is refused; two users with the same term stay apart; cascade on user delete; a 2015 record survives the plan purge.

### 3. Records page and term form (SENSITIVE: privacy, server-side authority)

- Files: `src/routes/records.tsx`, `src/index.tsx`, `src/routes/privacy.tsx`, `src/routes/home.tsx`, `src/client/styles.css`, `tests/records-routes.test.ts`, `tests/privacy.test.ts`, `e2e/records.e2e.ts`.
- Depends on: 1, 2.
- Done when: every response in the route tables is tested; add, edit and delete a term work on phone and laptop by hand entry; Lighthouse accessibility 100; no console messages; the privacy page lists "The courses you record as taken: term, code, title, credits, and passed or not passed. No grades." It also moves saved timetables out of the "Later" line, since they are stored today, and the home page stops saying "your email and nothing else".
- Tests first: signed out (302 and 401); foreign Origin 403; wrong `user` 403 and nothing written; stale `base` 409 keeps values; 422 keeps values; 413; unknown field 400; future term 404; 41st term 422; titles with HTML are shown as text. Browser: add a past term by hand on both sizes, edit a result, delete the term.

### 4. Record a term from a plan (SENSITIVE: reads private plan data)

- Files: `src/routes/records.tsx`, `src/timetable/load.ts` (the catalog read and validation, moved out of `plans.ts`): `loadCatalog(assets: Fetcher, url: string, term: string): Promise<{ ok: true; catalog: Catalog } | { ok: false; reason: "unknown_term" | "catalog_unavailable" }>`, `src/routes/plans.ts`, `tests/records-routes.test.ts`, `e2e/records.e2e.ts`.
- Depends on: 3.
- Done when: "To record" lists the right terms; a plan button opens a filled form; saving moves the term to "Recorded"; plan tests pass unchanged.
- Tests first: only the signed-in user's plan is read; `from` ignored for a recorded term; `from=4` is 400; missing catalog gives blank rows and the note; a course gone from the catalog is listed. Browser: plan a course, record the term, see the total.

### 5. Records in navigation (STANDARD)

- Files: `src/views/layout.tsx`, `src/views/icons.tsx`, `src/routes/home.tsx`, `tests/pages.test.ts`, `e2e/flows.e2e.ts`.
- Depends on: 3.
- Done when: signed-in users see Records in the header and tab bar, guests do not, and five tabs fit at 375 px.
- Tests first: guest and signed-in pages for the link; tab bar with no sideways scroll.

### 6. Open the current term (STANDARD)

- Files: `src/client/timetable.ts`, `tests/terms.test.ts`, `e2e/timetable.e2e.ts`.
- Depends on: 1.
- Done when: the timetable uses `openingTerm`; a remembered finished term gives way to the current one; a remembered future term stays.
- Tests first: the four cases of `openingTerm`; browser test with an old remembered term.
