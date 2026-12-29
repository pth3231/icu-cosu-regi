# Milestone 7: major filter and graduation check (design)

Status: proposed. Builds on `docs/specs/2-catalog-update.md` and `docs/specs/5-past-term-records.md`. The major filter (#127) comes first.

## Goal

- Students filter the course list by one or more majors.
- A signed-in student sees how their completed courses compare with the requirements of their entry year, for Major, Major-Minor or Double Major.
- Rules are data with an admin editor. The result always says it is not official.
- Everything ships and works while the major data is absent.

## Out of scope

- An official decision, GPA, years of enrolment, spread of General Education across areas, teacher and curator programs, graduate courses.
- Planned or future courses in the check. Only recorded, passed courses count.
- A form-by-form rule builder, rule history, approval steps.
- A schedule for the major import. It runs by hand.

## Decisions

| Decision | Reason | Reversible |
|---|---|---|
| Majors live in their own file, `public/catalog/majors.json`, keyed by course code. Term files do not change. "Major" here means every option of the search form: majors and college-wide categories (#127). | The weekly job cannot drop them, its churn gate is not tripped, and a code also matches past records. | Yes |
| `index.json` gets `"majors": "<date>"` when the file exists. The page fetches the file only then. | No 404 while it is absent. | Yes |
| The major filter keeps a course that has any of the picked majors. | "Several at once" widens the list, like picking more shelves. | Yes |
| The check uses course lists inside the rules, not `majors.json` at check time. The admin can copy a major's codes into a rule. | Rules belong to an entry year and must not move when the catalog does. The check works without the file. | Yes |
| One rule row per entry year. No ranges and no fallback to another year. | A later year is never assumed. | Yes |
| The admin editor is one JSON text box with server validation and a readable summary. | One admin. Least code that edits every field. | Yes |
| The check runs in the browser. The page carries all rule years and the student's passed courses. | No request per choice, no server CPU. | Yes |
| The student's choices (entry year, language program, pattern, majors) stay in the browser. | Zero writes and nothing more stored about the user. Another device asks again. | Yes |
| Entry year is the academic year of the enrolled term in the timetable settings, and can be changed. | Already known on that device. | Yes |
| Each course counts toward one requirement. Overall foundation and required courses also see it. | No official double-counting rule was found. | Yes |
| Electives have no line. The total covers them. | Electives are what remains, and it varies with language credits. | Yes |
| Courses marked not counted are left out and the page says how many credits, and why. | Follows the record's own flag. ELA courses written `(9)` run over several terms and are counted once, in the last one (Milestone 5). Without that tick an ELA student would see 3 of 22 ELA credits. | Yes |

### Sources for the seeded rules (read 2026-12-23)

- [Graduation requirements](https://www.icu.ac.jp/en/academics/undergraduate/requirements/) and its [table image](https://www.icu.ac.jp/en/academics/images/ACADEMICS_GraduationRequirements_en_2025.jpg): for students who matriculated in AY2025 and later. At least 130 credits. ELA (Stream 3 example) 22, General Education 18, Health and Physical Education 2. JLP (35-credit example) 35, General Education 12, Physical Education 2. Foundation 18, with 6 from each declared major or minor. Area Major 21; Double Major 21 + 30; Major, Minor 21 + 15. Senior thesis 9 in the major (first major).
- [General Education](https://www.icu.ac.jp/en/academics/undergraduate/generaleducation/): Introduction to Christianity is required of all students. ELA students need at least 18 General Education credits.
- [Majors](https://www.icu.ac.jp/en/academics/undergraduate/major/): the 31 major names.
- Course prefixes `ELA`, `JLP`, `HPE`, `GEN`, `GES`, `GEH`, `GEX`, `GEL` and `GEX001`: read from course titles in the current catalog.
- `STH391` is the only undergraduate senior thesis course in the current catalog. The [2026 science booklet](https://office.icu.ac.jp/departments/science/2026-NSBooklet.pdf) calls it "Required of all students in their senior year", 3 credits in each of three terms.
- ELA credits in parentheses: the public [course handbook](https://campus.icu.ac.jp/public/ehandbook/CourseList.aspx?lang=E) says these courses are taught over two or three terms. Stream 3 is `ELA030` (9), `ELA031` (6), `ELA032` (4) and `ELA060` 3, which makes the 22 above.
- The [2009 self-study](https://www.icu.ac.jp/about/docs/self-study-report2009.pdf) says 100-level numbers mark a major's foundation courses, and that a major may accept other majors' courses. So major course lists are explicit codes, never a prefix.

## Needs the owner

Nothing here blocks the build.

1. **Run the major import.** Dry run first, then read the report before merging. The ICUMap search form has not been seen for majors. If the control differs from the guess, the run stops and prints the form's control names. Until then the filter is hidden.
2. **Possibly a better source.** ICU's public [course handbook](https://campus.icu.ac.jp/public/ehandbook/CourseList.aspx?lang=E) lists courses per major, without sign-in, for students who entered in AY2008 or later. Using it would need no login. Only work item 3 would change. Your call.
3. **Entry years 2024 and earlier.** The requirements page says those who enrolled in or before September 2024 differ, and points to the current-student handbook. Article 27 of the [2022 regulations](https://www.icu.ac.jp/en/about/docs/regulations_2022_en.pdf) says 136 credits. The breakdown was not verified, so no rule ships. Most current students see "No rules for your year yet" until you enter them.
4. **Major course lists** ship empty, so foundation and area lines read "not checked". Fill them in the editor (copy from the import, or type from the handbook) and check them.
5. **Entry years 2027 and later:** confirm, then copy a year in the editor.
6. **Unverified:** the credits other ELA streams and JLP levels need, double counting, and any major-specific condition such as minimum 300-level credits.

## Data model

One migration, `migrations/0010_grad_rules.sql`. It only adds and fills a table, so it can run after later numbers that are already live (0011). A restore must empty it first, see "Backup and restore" in `docs/ideas/3-auth-and-deployment.md`.

```sql
CREATE TABLE grad_rules (
  entry_year INTEGER PRIMARY KEY CHECK (entry_year BETWEEN 2008 AND 2100),
  body       TEXT NOT NULL CHECK (json_valid(body) AND length(body) <= 65536),
  source_url TEXT NOT NULL CHECK (source_url LIKE 'https://%' AND length(source_url) <= 300),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT, WITHOUT ROWID; -- otherwise a missing year is saved as the next free number

INSERT INTO grad_rules (entry_year, body, source_url) VALUES (2025, '{
"total":130,
"required":["GEX001"],
"thesis":["STH391"],
"lines":[{"id":"pe","label":"Health and Physical Education","min":2,"match":{"codes":[],"prefixes":["HPE"]}}],
"tracks":[
{"id":"ela3","name":"English for Liberal Arts, Stream 3","lines":[
{"id":"ela","label":"English for Liberal Arts","min":22,"match":{"codes":[],"prefixes":["ELA"]}},
{"id":"ge","label":"General Education","min":18,"match":{"codes":[],"prefixes":["GEN","GES","GEH","GEX","GEL"]}}]},
{"id":"jlp35","name":"Japanese Language Program, 35 credits","lines":[
{"id":"jlp","label":"Japanese Language Program","min":35,"match":{"codes":[],"prefixes":["JLP"]}},
{"id":"ge","label":"General Education","min":12,"match":{"codes":[],"prefixes":["GEN","GES","GEH","GEX","GEL"]}}]},
{"id":"other","name":"Another stream or level","lines":[]}],
"foundation":{"min":18,"codes":[]},
"patterns":{
"single":[{"foundation":6,"area":21,"thesis":9}],
"majorMinor":[{"foundation":6,"area":21,"thesis":9},{"foundation":6,"area":15,"thesis":0}],
"double":[{"foundation":6,"area":21,"thesis":9},{"foundation":6,"area":30,"thesis":0}]},
"majors":[
{"id":"american-studies","name":"American Studies","foundation":[],"area":[]},
{"id":"art-cultural-heritage","name":"Art and Cultural Heritage","foundation":[],"area":[]},
{"id":"asian-studies","name":"Asian Studies","foundation":[],"area":[]},
{"id":"biology","name":"Biology","foundation":[],"area":[]},
{"id":"business","name":"Business","foundation":[],"area":[]},
{"id":"chemistry","name":"Chemistry","foundation":[],"area":[]},
{"id":"cultural-anthropology","name":"Cultural Anthropology","foundation":[],"area":[]},
{"id":"development-studies","name":"Development Studies","foundation":[],"area":[]},
{"id":"economics","name":"Economics","foundation":[],"area":[]},
{"id":"education","name":"Education","foundation":[],"area":[]},
{"id":"environmental-studies","name":"Environmental Studies","foundation":[],"area":[]},
{"id":"gender-sexuality-studies","name":"Gender and Sexuality Studies","foundation":[],"area":[]},
{"id":"global-studies","name":"Global Studies","foundation":[],"area":[]},
{"id":"history","name":"History","foundation":[],"area":[]},
{"id":"information-science","name":"Information Science","foundation":[],"area":[]},
{"id":"international-relations","name":"International Relations","foundation":[],"area":[]},
{"id":"japan-studies","name":"Japan Studies","foundation":[],"area":[]},
{"id":"language-education","name":"Language Education","foundation":[],"area":[]},
{"id":"law","name":"Law","foundation":[],"area":[]},
{"id":"linguistics","name":"Linguistics","foundation":[],"area":[]},
{"id":"literature","name":"Literature","foundation":[],"area":[]},
{"id":"mathematics","name":"Mathematics","foundation":[],"area":[]},
{"id":"media-communication-culture","name":"Media, Communication, and Culture","foundation":[],"area":[]},
{"id":"music","name":"Music","foundation":[],"area":[]},
{"id":"peace-studies","name":"Peace Studies","foundation":[],"area":[]},
{"id":"philosophy-religion","name":"Philosophy and Religion","foundation":[],"area":[]},
{"id":"physics","name":"Physics","foundation":[],"area":[]},
{"id":"politics","name":"Politics","foundation":[],"area":[]},
{"id":"psychology","name":"Psychology","foundation":[],"area":[]},
{"id":"public-policy","name":"Public Policy","foundation":[],"area":[]},
{"id":"sociology","name":"Sociology","foundation":[],"area":[]}]
}', 'https://www.icu.ac.jp/en/academics/undergraduate/requirements/');

INSERT INTO grad_rules (entry_year, body, source_url)
SELECT 2026, body, source_url FROM grad_rules WHERE entry_year = 2025;
```

`src/db/grad-rules.ts`:

```ts
type RuleRow = { entryYear: number; body: string; sourceUrl: string; updatedAt: string };
listRules(db: D1Database): Promise<RuleRow[]>                 // by year
saveRules(db: D1Database, year: number, body: string, sourceUrl: string): Promise<void> // upsert
deleteRules(db: D1Database, year: number): Promise<boolean>
```

### `public/catalog/majors.json`

Written only by the import job.

```json
{ "updated": "2027-01-10", "majors": [{ "id": "12", "name": "Biology" }], "courses": { "BIO101": ["12"] } }
```

`id` is the search option's value (the example is made up): 1 to 32 of `A-Z a-z 0-9 _ -`. Names 1 to 80 characters, at most 80 majors. Codes match `^[A-Z]{2,5}\d{3}$`. Each course lists at least one known id, no repeats. Unknown keys are refused.

## Routes

The major filter adds no route. CSRF is the app-wide check.

### `GET /graduation` (`requireUserPage`)

- 200: the page, with the rule rows and the signed-in user's passed courses in a `<script type="application/json">` block (`<` escaped). `Cache-Control: private, no-store`.
- 302 to `/auth/login` when signed out. 500: the app's error page.

### Admin (`requireUserPage` or `requireUser`, then admin only; 403 "Admins only")

| Method and path | Input | Responses |
|---|---|---|
| GET `/admin/rules` | none | 200 list of years and an "add year" form; 302; 403 |
| GET `/admin/rules/open?year=&from=` (registered before `/:year`) | year 2008 to 2100, `from` optional | 303 to the year; 400 bad input; 302; 403 |
| GET `/admin/rules/:year` | `from=<year>` fills an empty year | 200 editor; 404 bad year or unknown `from`; 302; 403 |
| POST `/admin/rules/:year` | form, at most 256 KB (quotes and commas grow to three characters in a form): `intent` = `save`, `delete` or `add-major`; `body` at most 64 KB; `source` https, at most 300; `major` and `into` for `add-major` | 303 to the year (`save`) or the list (`delete`); 200 editor with merged text, not saved (`add-major`); 400 unknown field or intent; 401 editor with the typed text when the session ended; 403 (not admin or cross-site); 404 bad year or nothing to delete; 413; 422 editor with typed text and errors (invalid rules or source, a name twice in one object, unknown major, no major file); 500, nothing changed, editor with the typed text (`save`, `add-major`) |

`add-major` reads `majors.json` through `ASSETS`, and adds the 100-level codes of `major` to the `foundation` of rule major `into`, and 200 and 300-level codes to `area`. It never removes codes. The button shows only when the file exists. Last save wins (mark with a `shortcut:` comment).

## Pure functions

`src/timetable/majors.ts`, shared by browser, Worker and the import job:

```ts
export type Majors = { updated: string; majors: { id: string; name: string }[]; courses: Record<string, string[]> };
export function validateMajors(input: unknown): { ok: true; data: Majors } | { ok: false; errors: string[] };
export function codesOfMajor(data: Majors, id: string): { foundation: string[]; area: string[] }; // by first digit: 1; 2 and 3
```

`src/timetable/filter.ts`: `ofMajors(courses, picked, majorsOf)`. With a non-empty `picked`, a course passes when `majorsOf[code]` holds any of them. It combines with text, language and slot by running on the list before `searchCourses`.

`src/grad/rules.ts`:

```ts
export type Match = { codes: string[]; prefixes: string[] };
export type Line = { id: string; label: string; min: number; match: Match };
export type Pattern = "single" | "majorMinor" | "double";
export type Part = { foundation: number; area: number; thesis: number };
export type MajorRule = { id: string; name: string; foundation: string[]; area: string[] };
export type Rules = {
  total: number; required: string[]; thesis: string[]; lines: Line[];
  tracks: { id: string; name: string; lines: Line[] }[];
  foundation: { min: number; codes: string[] };
  patterns: Record<Pattern, Part[]>; majors: MajorRule[];
};
export function parseRules(text: string): { ok: true; rules: Rules } | { ok: false; errors: string[] };
```

`parseRules` refuses: bad JSON, unknown or missing keys, numbers outside 0 to 300 (total 1 to 300), bad codes or prefixes (`^[A-Z]{2,5}$`), repeated ids, more than 50 lines, 10 tracks, 80 majors or 500 codes in a list, labels outside 1 to 80 characters, and patterns without exactly 1, 2 and 2 parts.

`src/grad/check.ts`:

```ts
export type Completed = { code: string; title: string; term: string; credits: number; counted: boolean };
export type Profile = { entryYear: number; track: string; pattern: Pattern; majors: string[] };
export type LineResult = { id: string; label: string; min: number; earned: number; status: "met" | "short" | "unchecked"; courses: Completed[] };
export type Report = { total: LineResult; lines: LineResult[]; missingRequired: string[]; leftOut: number };
export function entryYearOf(enrolled: string | undefined): number | null;
export function parseProfile(text: string | null): Partial<Profile>; // bad input gives {}
export function check(passed: Completed[], rules: Rules, profile: Profile): Report;
```

`check`:

1. Records with `counted: false` are left out; `leftOut` is their credits. The total is the rest.
2. Records are taken in the order given (`listRecords` order). Each goes to at most one of: the first matching common line, then track line; the thesis of the first major; a major's foundation; a major's area. A line matches when `codes` holds the code, or `prefixes` holds exactly the letters before its digits (`GEN` does not match `GENX001`).
3. Codes that fit only one major list are placed first. Codes in both majors' lists come after, each to the list with the larger gap left, the first major on a tie. Otherwise an early shared course could fill a major that later courses would have filled.
4. Overall foundation counts every unused-or-major-foundation record in any major's `foundation` or in `foundation.codes`.
5. `status` is `met` when earned reaches `min`. Otherwise `short`, or `unchecked` when the list is empty (for overall foundation: any major's list is empty).
6. Lines with `min` 0 are omitted. A saved major or track that the year's rules do not have counts as not chosen. `missingRequired` lists required codes with no passed record.
7. Sums are rounded to 2 decimals, so three thirds make 1. The same code in several terms counts each time (the thesis runs over 3 terms).
8. The order above is simple, not the best possible. In random tests a requirement could show less than the best placement would give, never more. The page must say that a "short" line can be a matter of placement.
9. A retaken course that was passed twice counts twice. The page names such courses, except the thesis, so the student can mark one as not counted.

The page builds `Completed[]` from the records of Milestone 5: entries with `result: "passed"`, `counted` from `creditsCounted`.

## Screens

**Major filter** (timetable, course list). A "Major" disclosure next to the language chips, with a checkbox per major, the picked count in its label and a Clear button. Hidden when there is no major data. If the file fails to load or validate, a short message says the major filter is unavailable and everything else works. On phones the list scrolls inside the panel, targets are at least 44 px, no sideways scroll at 375 px. No match: "No courses match."

**Graduation check** (`/graduation`). Linked from Home (replacing "Soon") and from Records; no new tab.

- First line, always visible: "Not an official check. Confirm with ICU before you rely on it." with a link to the rule's source.
- Choices: entry year, language program, pattern, one or two majors (the second label says "Minor" or "Second major"; the same major cannot be picked twice). On laptop beside the result, on phone above it.
- Result: total, then one row per line with earned, needed and a text status ("Met", "N more", "Not checked"), and a disclosure listing its courses. Required courses missing are named. A closing note lists what is never checked (GPA, years enrolled, area spread).
- States: no entry year ("Choose your entry year"); no row for the year ("No rules for your year yet" with the official page); unreadable rules (say so, show no numbers); no records (targets at 0 and a link to Records); left-out credits ("N credits are marked not counted and are left out. For a course over several terms, tick Counts in total in its last term", with a link to Records); storage blocked (works, choices not remembered); no script (message).
- Labelled controls, native radios and selects, keyboard only works, status never by colour alone, result summary in a `role="status"` region.

**Admin rules** (`/admin/rules`). Linked from the admin section of Home. Years with source and update date; editor with source field, text box, error list, a summary table of the saved rules, the add-major form, and Delete with a confirm step (a "yes, delete" checkbox). Works on a phone, though laptop is expected. Empty state: "No rules yet."

## Free-tier cost

| Action | Worker requests | D1 rows read | D1 rows written |
|---|---|---|---|
| Use the major filter | 0 (one static file per visit) | 0 | 0 |
| Open the graduation check | 1 | rules (about 20) and own records (at most 40) | 0 |
| Change a choice | 0 | 0 | 0 |
| Admin view or save | 1 | about 20 | 0 or 1 |

The import uses no Worker requests. It makes about 45 paced searches for one academic year (about 90 requests, because the form is fetched before each search), about 10 minutes of job time per manual run. Double that when next year's courses are published.

## Work items

Order: 1 and 3 (#235), 2 (#127), then 4, 5, 6, 7. Item 6 also needs Milestone 5 work items 1 to 3.

### 1. Major data and filter rule (STANDARD)

- Files: `src/timetable/majors.ts`, `src/timetable/filter.ts`, `tests/majors.test.ts`, `tests/filter.test.ts`, `tests/catalog.test.ts` (check `majors.json` apart from term files, when present).
- Depends on: none.
- Done when: the file is validated as above; the filter keeps any picked major and combines with text, language and slot.
- Tests first: valid file; unknown key, bad code, unknown id, repeated id; `codesOfMajor` by level; filter with none, one, two majors and with a course that has none.

### 2. Major filter on the timetable (STANDARD)

- Files: `src/views/timetable.tsx`, `src/client/timetable.ts`, `src/client/styles.css`, `e2e/timetable.e2e.ts`.
- Depends on: 1.
- Done when: without `majors` in the index there is no control and no request for the file; with it, several majors filter the list; the screen rules hold; accessibility audit score 100; no console messages.
- Tests first (mocked `index.json` and `majors.json`): hidden and not fetched; two majors picked then cleared; broken file shows the message; keyboard; 375 px.

### 3. Major import (SENSITIVE: ICU login, scraped input)

- Files: `scripts/catalog/majors.ts` (pure), `scripts/catalog/majors-update.ts`, `scripts/catalog/html.ts` (`readSelects`), `scripts/catalog/parse.ts` (export the grid rows), `scripts/catalog/gates.ts` (export the personal-data patterns), `scripts/catalog/run.ts` and `update.ts` (`renderIndex(catalogs, majors?: string)` and a `majors` input to `buildUpdate` keep the date in `index.json`; `readPrev` reads only `^\d{4}[SAW]\.json$`), `.github/workflows/catalog-majors.yml`, `package.json`, `tests/majors-import.test.ts`, `tests/run.test.ts`, `tests/workflows.test.ts`, `tests/fixtures/majors-form-sample.html`, `tests/fixtures/majors-result-sample.html`.
- Depends on: 1.
- Behaviour: sign in once; find the select whose name contains "major"; for the current academic year, one unfiltered search and then one search per option, 3 seconds apart, fetching the form before each search as `update.ts` does; the same for the next year only if its unfiltered search has courses; codes from both years are joined; write `majors.json` and the index date, and the report to `.build/catalog-report.md`, which the pull request script reads. `buildMajors` fails, writing nothing, when: there is no such control (print control names only); a result page is not the search page; one major matches over 90% of all courses (filter ignored); over half the majors are empty; coded courses fall under 70% of the last file; output looks personal.
- Workflow: by hand only, dry run by default, environment `catalog`, group `catalog-update`, 30 minute limit, pull request through the existing script with verdict `review` so it never merges itself. The report lists major names and counts only.
- Done when: the above holds on synthetic fixtures marked as guesses, and a weekly update after an import keeps `index.json` pointing at the majors. The first real run is the owner's.
- Tests first: each failure; union across years; no-change run writes nothing; weekly update keeps the date and accepts `majors.json` on disk; workflow has no other trigger and no auto-merge.

### 4. Rules and check logic (STANDARD)

- Files: `src/grad/rules.ts`, `src/grad/check.ts`, `tests/grad-rules.test.ts`, `tests/grad-check.test.ts`, `tsconfig.json` if it lists folders.
- Depends on: 1.
- Done when: `parseRules` and `check` behave as above.
- Tests first: each refusal; all three patterns at exactly the minimum and one short; a shared course goes to the larger gap; thirds; thesis over 3 terms; a shared course listed before exclusive ones still ends in the major that needs it; empty lists give `unchecked`; not counted left out; a Stream 3 record with each `(N)` course counted once reaches 22; required course missing; track with no lines.

### 5. Rules table (SENSITIVE: migration)

- Files: `migrations/0010_grad_rules.sql`, `src/db/grad-rules.ts`, `tests/grad-db.test.ts`.
- Depends on: 4.
- Done when: the migration applies to an empty and a current database; both seeded rows pass `parseRules`; constraints refuse bad year, bad JSON and a non-https source.
- Tests first: seed, upsert, delete, each constraint.

### 6. Graduation check page (SENSITIVE: privacy, reads private records)

- Files: `src/routes/graduation.tsx` (with `data-user`, like the timetable), `src/client/graduation.ts` (choices under `icu:graduation:v1:u<id>`; the enrolled term from `parseStore` of the plans key), `src/client/plans.ts` (export the storage key), `src/index.tsx`, `src/routes/home.tsx`, `src/routes/records.tsx`, `src/routes/privacy.tsx` (choices stay in the browser), `src/client/styles.css`, `package.json`, `.gitignore`, `tests/graduation-page.test.ts`, `e2e/flows.e2e.ts`.
- Depends on: 4, 5, Milestone 5 items 1 to 3.
- Done when: only the signed-in user's passed courses are in the page; all states above work; choices survive a reload and cost no request; accessibility audit score 100; no console messages.
- Tests first: signed out 302; another user's records absent; a title containing `</script>` stays text; no-rules year; choose majors and see the result with no new request; not-counted note; 375 px.

### 7. Admin rules editor (SENSITIVE: server authority)

- Files: `src/routes/admin-rules.tsx`, `src/routes/admin.tsx` (export the admin guard), `src/index.tsx`, `src/routes/home.tsx`, `tests/admin-rules.test.ts`, `e2e/flows.e2e.ts`.
- Depends on: 4, 5 (and 1 for add-major).
- Done when: every response in the table is produced; invalid input changes nothing; typed text survives an error.
- The route checks the body's size in bytes, a whole-number year and no NUL characters. The table's limits count characters.
- Tests first: student and professor 403; signed out; cross-site 403; save, copy year, delete; 413; 422 keeps text; add-major with and without the file.
