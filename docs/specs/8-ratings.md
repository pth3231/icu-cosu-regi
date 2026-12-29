# Milestone 8: ratings, discussion, moderation and course change reports (design)

Status: proposed. Follows "Rating system" in [the overview](../ideas/1-overview-ideas.md) and covers issue #171.

## Goal

- Students rate a course-and-instructor pairing and discuss it. Professors reply.
- Nobody except the admin can learn who wrote a rating or a student post.
- The admin can hide abusive posts and review course change reports.
- A user can delete their account.

## Out of scope

- An overall score, ranking or sorting by score, and search across all ratings.
- Banning users, auto-hiding, editing posts, notifications, and hiding single ratings.
- Proof that a student took a course.
- Merging two spellings of an instructor name.
- Changing the catalog from a report.

## Decisions

R = reversible, N = not easily reversible.

| Decision | Reason | |
|---|---|---|
| A professor gets teaching and attitude, a course gets difficulty. No overall score | Settles the overview's open question and keeps quality apart from difficulty | N |
| One row per student, course code and instructor, with no term | The overview's unit. A new term updates the same row | N |
| An instructor is the exact catalog string. No professor table | It is the only identity the catalog gives | N |
| Each instructor of a co-taught course is a separate pairing | The overview's unit | N |
| `STAFF` and `TBA` pairings take difficulty only | They are not people, and their courses must still be ratable | R |
| The course code is the course, even when sections have different titles | Codes survive across terms, registration numbers do not | N |
| A pairing exists for a viewer when the chosen term's catalog lists it, when it has 5 or more ratings by others or a visible comment or reply, or when the viewer rated it | Stops made-up names. Listing an old pairing with one to four ratings would tell a small class that someone rated it | R |
| Accounts with role `student` or `admin` rate and comment. `professor` cannot. This narrows "everything a student can" in the overview | A professor must not score colleagues or themselves. The admin also studies | R |
| Ratings made before a professor approval are kept and counted. The owner can delete them | Removing them would not stop someone who never asks for the role | R |
| All rating pages need sign-in | The timetable spec requires it for ratings and feedback | R |
| A score is shown only for 5 or more ratings. The count shows as `5+`, `10+` or `25+` | With small or exact counts, one person's score can be worked out | R |
| Course and professor scores use only pairings that already show a score | A hidden pairing cannot be worked out by subtraction | R |
| The scores a viewer sees leave out the viewer's own rating | A rater could save all ten scores in turn, watch the rounded average move, and work out the sum of the others. Two raters can see different scores | R |
| Ratings have no timestamp. Posts show the month only, have random ids, and are listed by month and then id | A date can be matched with office hours or a class. Ids in sequence would give the exact order of posts and link comments one person wrote in a row | R |
| No pseudonyms, no link between one person's posts, and no scores beside a post | Each would link content to one writer | R |
| "Professor" is fixed when the reply is written | A later approval must not relabel old student posts | N |
| Only the admin links an account to a catalog name. The name switch is off by default | The app stores no names, and a typed name invites impersonation | R |
| One level of replies. Delete and repost instead of edit | Smallest form of the overview's discussion | R |
| The admin sees an author's email only on reported or hidden posts | The overview allows it, and moderation needs no more | R |
| Deleting an account deletes its ratings and reports and blanks its posts. Replies by others stay | Kept ratings would let a returning user rate twice | N |
| An accepted change report only records the decision. The admin then runs the catalog update job by hand | `public/catalog/` keeps one writer. A wrong report cannot reach students | R |
| Course reports are not shown with the reporter's email | Not needed to check a course | R |
| Pages are server-rendered forms with no new client script | Escaping by default, and no request per tap | R |

## Needs the owner

- **Professors do not rate.** The overview says a professor can do "everything a student can". This spec narrows that for ratings, top comments (the overview already limits those to students) and course change reports (#171 names students). Confirm.
- **Same person?** The catalog has both `SAITO, Satomi` and `SAITOU, Satomi`. Unverified. They stay two instructors until the owner says otherwise.
- **Faculty who never ask for the professor role** look like students and can rate. Whether an ICU address shows that someone is faculty is unverified.
- **Rules on publishing scores of named people** (ICU policy, Japanese personal information law) are unverified. Check before production. Until then the pages stay behind sign-in.
- **Takedown contact** for an instructor without an account. The privacy page points to the GitHub repository.
- **Professor identity.** The admin checks it before approving and linking a name.

## Data model

Four migrations, `0011` to `0014`, each merged with its work item. Each only adds tables. If another migration has taken a number first, use the next free one. No triggers: the test helper splits statements on `;`.

```sql
-- 0011_ratings.sql
CREATE TABLE ratings (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_code TEXT    NOT NULL CHECK (length(course_code) BETWEEN 1 AND 10),
  instructor  TEXT    NOT NULL CHECK (length(instructor) BETWEEN 1 AND 100),
  teaching    INTEGER CHECK (teaching IN (1,2,3,4,5,6,7,8,9,10)),
  attitude    INTEGER CHECK (attitude IN (1,2,3,4,5,6,7,8,9,10)),
  difficulty  INTEGER NOT NULL CHECK (difficulty IN (1,2,3,4,5,6,7,8,9,10)),
  PRIMARY KEY (user_id, course_code, instructor),
  CONSTRAINT ratings_person CHECK (CASE WHEN instructor IN ('STAFF', 'TBA')
    THEN teaching IS NULL AND attitude IS NULL
    ELSE teaching IS NOT NULL AND attitude IS NOT NULL END)
);
CREATE INDEX ratings_pairing ON ratings (course_code, instructor);
CREATE INDEX ratings_instructor ON ratings (instructor);

CREATE TABLE write_quota (
  user_id        INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  day            TEXT    NOT NULL,
  ratings        INTEGER NOT NULL DEFAULT 0 CONSTRAINT quota_ratings CHECK (ratings <= 40),
  posts          INTEGER NOT NULL DEFAULT 0 CONSTRAINT quota_posts CHECK (posts <= 10),
  flags          INTEGER NOT NULL DEFAULT 0 CONSTRAINT quota_flags CHECK (flags <= 10),
  course_reports INTEGER NOT NULL DEFAULT 0 CONSTRAINT quota_course_reports CHECK (course_reports <= 5)
);

-- 0012_posts.sql
CREATE TABLE posts (
  id           INTEGER PRIMARY KEY, -- random, set by the Worker, never the next number
  author_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  course_code  TEXT    NOT NULL,
  instructor   TEXT    NOT NULL,
  depth        INTEGER NOT NULL CHECK (depth IN (0, 1)),
  parent_id    INTEGER,
  parent_depth INTEGER,
  body         TEXT    NOT NULL CHECK (length(body) <= 1000),
  as_professor INTEGER NOT NULL DEFAULT 0 CHECK (as_professor IN (0, 1)),
  shown_name   TEXT,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  hidden_at    TEXT,
  deleted_at   TEXT,
  UNIQUE (id, depth, course_code, instructor),
  FOREIGN KEY (parent_id, parent_depth, course_code, instructor)
    REFERENCES posts (id, depth, course_code, instructor),
  CONSTRAINT posts_shape CHECK (
    (depth = 0 AND parent_id IS NULL AND parent_depth IS NULL) OR
    (depth = 1 AND parent_id IS NOT NULL AND parent_depth IS 0)),
  CONSTRAINT posts_professor_replies CHECK (as_professor = 0 OR depth = 1),
  CONSTRAINT posts_name CHECK (shown_name IS NULL OR (as_professor = 1 AND deleted_at IS NULL)),
  CONSTRAINT posts_wiped CHECK ((body = '') = (deleted_at IS NOT NULL)),
  CONSTRAINT posts_orphan CHECK (author_id IS NOT NULL OR deleted_at IS NOT NULL)
);
CREATE INDEX posts_pairing ON posts
  (course_code, instructor, depth, strftime('%Y-%m', created_at, '+9 hours') DESC, id);
CREATE INDEX posts_instructor ON posts (instructor, course_code)
  WHERE hidden_at IS NULL AND deleted_at IS NULL;
CREATE INDEX posts_parent ON posts (parent_id);
CREATE INDEX posts_author ON posts (author_id);
CREATE INDEX posts_hidden ON posts (hidden_at) WHERE hidden_at IS NOT NULL;

CREATE TABLE professor_names (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  instructor TEXT    NOT NULL UNIQUE CHECK (instructor NOT IN ('STAFF', 'TBA'))
);

-- 0013_post_flags.sql
CREATE TABLE post_flags (
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL CHECK (reason IN ('abuse', 'personal_info', 'other')),
  resolved_at TEXT,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX post_flags_open ON post_flags (post_id) WHERE resolved_at IS NULL;

-- 0014_course_reports.sql
CREATE TABLE course_reports (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term        TEXT    NOT NULL,
  course_id   TEXT    NOT NULL,
  course_code TEXT    NOT NULL,
  kind        TEXT    NOT NULL CHECK (kind IN ('time', 'room', 'instructor', 'cancelled', 'other')),
  detail      TEXT    NOT NULL CHECK (length(detail) BETWEEN 1 AND 500),
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  decided_at  TEXT
);
CREATE UNIQUE INDEX course_reports_one_open ON course_reports (user_id, term, course_id) WHERE status = 'open';
CREATE INDEX course_reports_status ON course_reports (status, id);
CREATE INDEX course_reports_user ON course_reports (user_id); -- so deleting an account reads only its own
```

**Post ids.** 53 random bits from `crypto.getRandomValues`, so they fit a JavaScript number. Comments are ordered by Japan-time month, newest first, then by id. `created_at` never leaves the server.

**Daily limits.** Days are Japan time. Each counted write runs in one `db.batch()` with this statement, shown for ratings. A failed `quota_*` check rolls back both writes and answers 429. The other three columns work the same way.

```sql
INSERT INTO write_quota (user_id, day, ratings) VALUES (?1, date('now', '+9 hours'), 1)
ON CONFLICT (user_id) DO UPDATE SET
  ratings = CASE WHEN day = excluded.day THEN ratings + 1 ELSE 1 END,
  posts = CASE WHEN day = excluded.day THEN posts ELSE 0 END,
  flags = CASE WHEN day = excluded.day THEN flags ELSE 0 END,
  course_reports = CASE WHEN day = excluded.day THEN course_reports ELSE 0 END,
  day = excluded.day;
```

## Anonymity rules

- No response holds another user's id or email, in text, attributes, links, form fields or comments. The only exception is the admin moderation page.
- Read queries list their columns. `author_id` is never selected for a page. Ownership is computed in SQL as `author_id = ?viewer AS mine`.
- An anonymous reply carries only the text, the month and the "Professor" badge. Professors get no extra view.
- Never log post text, report text or emails. Database exports link emails to ratings, so only the owner may hold them.
- What this cannot protect, said on the forms: writing style and details in the text. With few professor accounts, readers may guess who an anonymous professor is.
- Also not protected, said on the privacy page: someone who reloads a page over time can see when a post appears or a score moves, and a score where everyone agrees tells what each rater gave.

## Routes

GET pages use `requireUserPage` (signed out: 302 to sign-in). POST routes use `requireUser` (401). `hono/csrf` answers 403 for another origin. POST bodies are forms of at most 16 KB (413). A missing, extra or invalid field is 400. Success is 303 to the page the user came from, built from stored values and never from a URL in the request.

`code` matches `^[A-Z0-9]{1,10}$`, `name` is 1 to 100 characters, `term` matches `^\d{4}[SAW]$` and is the current term (`currentTerm`) when absent. A term without a catalog file is not an error: only pairings known from ratings and posts are used. When the file is there but cannot be used and nothing is known, the answer is 503. A post `id` matches `^\d{1,16}$`.

| Method and path | Who | Input | Responses |
|---|---|---|---|
| GET `/ratings` | signed in | none | 200: how to find a course, and the viewer's own ratings |
| GET `/ratings/course/:code?term=` | signed in | code, optional term | 200: the course's known pairings, course difficulty. 400, 404 when there are none |
| GET `/ratings/professor?name=&term=` | signed in | name, optional term | 200: teaching, attitude, their pairings. 400, 404 (unknown, `STAFF`, `TBA`) |
| GET `/ratings/pairing?code=&name=&term=&page=` | signed in | page 1 to 1000 | 200: scores, own rating form, 20 comments a page with replies. 400, 404 |
| POST `/ratings/pairing` | student, admin | user, code, name, term optional, teaching, attitude, difficulty (the first two absent for `STAFF`/`TBA`) | 303. 400, 403, 404 unknown pairing, 429 |
| POST `/ratings/pairing/delete` | signed in | user, code, name, term optional | 303, also when there was nothing to delete. 400, 403 |
| POST `/ratings/comments` | student, admin | user, code, name, term optional, body | 303. 400, 403, 404, 429 |
| POST `/ratings/posts/:id/reply` | signed in | user, body, `showName` (professor with a linked name only) | 303. 400, 403, 404 (no such visible top comment), 429 |
| POST `/ratings/posts/:id/delete` | author | user | 303. 400, 403, 404 when not the author's |
| POST `/ratings/posts/:id/flag` | signed in | reason | 303, also for a repeat. 400, 404 (not visible), 429 |
| GET `/admin/moderation` | admin | none | 200: up to 50 open-flagged and 50 hidden posts with flag counts, reasons and author email. 403 |
| POST `/admin/posts/:id/:action` | admin | action `hide`, `unhide` or `dismiss` | 303. 403, 404 |
| GET `/admin/professors` | admin | none | 200: approved professors with email and linked name. 403 |
| POST `/admin/professors/:userId/name` | admin | name (empty unlinks), term | 303. 400 name not in that term, 403, 404 not a professor, 409 name taken |
| GET `/reports/new?term=&id=` | student, admin | term, id of at most 32 | 200 form. 400, 403, 404 |
| POST `/reports` | student, admin | term, id, kind, detail | 303. 400, 403, 404, 409 already open, 429 |
| GET `/admin/course-reports` | admin | none | 200: up to 50 open reports, oldest first. 403 |
| POST `/admin/course-reports/:id/:decision` | admin | `accept` or `reject` | 303. 403, 404 not open |
| POST `/account/delete` | signed in | user, `confirm` = `yes` | 303 to `/?deleted=yes`, cookie cleared. 400, 403 for the admin |

Notes:

- `user` is the id of the account the form was made for. When someone else is signed in by then, the answer is 403 and nothing is written. A refused comment or reply comes back with its text and its form, also after a sign-out.
- A pairing is known as the decision above says. One function answers it for pages, lists and writes, so a page, a list and a 404 never disagree. It reads at most the one catalog file of the term, through `loadCatalog` in `src/timetable/load.ts` (Milestone 5, work item 4).
- A reply is one `INSERT ... SELECT` from the parent row, with `depth = 0 AND hidden_at IS NULL AND deleted_at IS NULL` in its `WHERE`. A comment takes at most 50 replies, removed ones included, so a page stays small. The 51st is a 404 too. Code and instructor come from the parent, `as_professor` and `shown_name` from `users` and `professor_names`. No row written means 404. So a comment hidden in the same moment takes no reply, and the badge cannot come from the form.
- A post that the viewer reported says so instead of offering the form. A second report by the same user is not counted for the day. The admin sees how many reports a post has and their reasons, not who sent them. Most reports come first, and hidden posts by when they were hidden, newest first.
- `hide` sets `hidden_at` and resolves the post's open flags, `dismiss` only resolves them, `unhide` clears `hidden_at`. 404 when the post does not exist or its author removed it. Removed posts are not listed for moderation. Replies under a hidden or removed comment stay visible.
- Unlinking or changing a professor name also clears `shown_name` on that user's posts, in the same batch. Linking the same name again keeps them. A hidden reply shows no name.
- Account deletion is one batch: blank that user's posts (`body = ''`, `shown_name = NULL`, `deleted_at`), then delete the user. The constraints refuse a delete that skips the first step. Account ids are random: a number given again would open the unsaved plans that a browser keeps under it.
- `/ratings`, `/reports`, `/admin` and `/account` send `Cache-Control: private, no-store`. All other headers are the app-wide ones of [the hardening plan](6-hardening.md).

## Pure functions

`src/ratings/rules.ts`, no database, browser or Worker APIs.

```ts
export const MIN_RATINGS = 5;
export type Criterion = "teaching" | "attitude" | "difficulty";
export type Scores = { teaching: number | null; attitude: number | null; difficulty: number };
export type Published = { score: number; band: string; count: "5+" | "10+" | "25+" };

export function isPerson(instructor: string): boolean;
export function isKnownInCatalog(courses: Course[], code: string, instructor: string): boolean;
export function instructorsOf(courses: Course[], code: string): string[];
export function parseScores(instructor: string, fields: Record<string, unknown>): Scores | null;
export function roundScore(mean: number): number;
export function band(criterion: Criterion, score: number): string;
export function publish(criterion: Criterion, mean: number | null, raters: number): Published | null;
export function cleanBody(raw: unknown, max: number): string | null;
```

- `isPerson`: false for `STAFF` and `TBA`.
- `instructorsOf`: every distinct instructor of that code, sorted.
- `parseScores`: accepts only the strings `1` to `10`. A person needs all three. Otherwise teaching and attitude must be absent. Else `null`.
- `roundScore`: nearest whole number, halves up, safe against float error.
- `band`: the overview's table. Teaching and attitude: 1-3 Bad, 4-5 Average, 6-7 Good, 8-10 Excellent. Difficulty: 1-2 Easy, 3-4 Normal, 5-6 Hard, 7-8 Very Hard, 9-10 Extremely Difficult.
- `publish`: `null` under 5 raters or with no mean. The exact count never leaves the server.
- `cleanBody`: turns CRLF into LF and trims. `null` when not a string, empty, over `max` code points, or holding control characters other than newline, or direction overrides (U+202A to U+202E, U+2066 to U+2069).

Scores: a pairing averages its rows. A course (difficulty) or professor (teaching, attitude) takes only pairings with 5 or more rows, averages per student first, then across students. The viewer's own rows are left out everywhere, also when counting to 5.

## Screens

Plain forms and links, one column on a phone, existing design tokens. No new bottom tab: entry is a "Ratings" link in the course details dialog, and a card on the home page.

| Screen | Phone | Laptop | Empty and error states |
|---|---|---|---|
| Course and professor | Heading, scores, list of pairings as cards | Two-column card grid | "Not enough ratings yet (5 needed)" |
| Pairing | Scores, "Your rating", comments | Scores and own rating left, discussion right | "No comments yet". Hidden: "Hidden by the admin". Removed with replies: "Removed by its author" |
| Moderation and reports | Cards with action buttons | Two-column grid | "Nothing to review" |
| Account | "Delete account" closed under a disclosure, with a required confirm checkbox | Same | The admin sees why they cannot delete |

- Each score is a labelled `select`, 1 to 10, with no preset value. The band is text, never colour only.
- Post text is plain text with `white-space: pre-wrap`: no markup, no links, never `raw()`.
- A reply from a professor shows a "Professor" badge, and the name if they chose it. A note says the badge does not mean this course's instructor.
- Delete and report sit under a `details` element, so no script is needed and one tap cannot delete.
- Keyboard order follows reading order. Targets are at least 44 px. Buttons name their target ("Delete your reply").
- Errors 403, 404, 409, 429 and 400 show a short page with a back link. 429 says the daily limit is reached. 500 uses the app's error page.
- Anonymity notice above each text box: "Your instructor can read this. Do not include details that identify you."
- After account deletion, say that timetables kept on this device stay on it.

## Free-tier cost

Figures are estimates and limits are unverified, as in [the free stack](../ideas/2-free-stack.md).

- No request from tapping, filtering or choosing a score. Each rating page is one request. Each submit is two (POST and redirect).
- A write is 1 session read, at most 1 catalog file parse, and about 3 to 7 rows written with indexes.
- A pairing page reads that pairing's ratings, up to 21 comments and their replies (at most 50 each). Posting or deleting also counts the comments before it, to lead back to its page. No page scans all ratings or posts.
- Rating pages add dynamic requests above the overview's 5 per student per day. 4000 students reading 10 pages is 40,000 of about 100,000. The timetable keeps working from static files if the limit is hit.
- CPU: check the catalog parse against the 10 ms limit on a preview deploy.

## Work items

Each is one PR, tests first. Release items 2 to 7 to `main` together, so nothing is rated or posted before moderation, account deletion and the privacy text exist.

**1. Rating rules** (STANDARD). Files: `src/ratings/rules.ts`, `tests/rating-rules.test.ts`. Depends on: none.
- Accept: the functions behave as above.
- Tests: every band edge; 2.5 rounds to 3; 4 raters give `null`, 5 give `5+`; `STAFF` with a teaching score is refused; control and override characters are refused; unknown pairing.

**2. Ratings and the pairing page** (SENSITIVE: migration, anonymity). Files: `migrations/0011_ratings.sql`, `src/db/ratings.ts`, `src/routes/ratings.tsx`, `src/index.tsx`, `src/views/layout.tsx`, `tests/ratings.test.ts`. Depends on: 1, Milestone 5 item 4 (`loadCatalog`).
- Accept: rate, change and delete; one row per student and pairing; no score under 5; limits and headers as above.
- Tests: the database refuses a second row, a score of 0 or 1.5, and teaching on `STAFF`; a professor gets 403; the 41st write of a day is 429 and changes nothing; missing origin is 403; a page seeded with users at high ids shows none of their ids or emails; no exact count in the HTML; the scores a rater sees are the same for all ten values of their own rating; a pairing outside the catalog with 4 ratings is 404 for others and 200 for its own rater.

**3. Course, professor and index pages** (SENSITIVE: anonymity). Files: `src/db/ratings.ts`, `src/routes/ratings.tsx`, `tests/rating-pages.test.ts`. Depends on: 2.
- Accept: scores follow the pairing rules above; `/ratings` lists only the viewer's ratings.
- Tests: a 4-rating pairing does not move the course score; a student in two pairings counts once; the viewer's own ratings move no score they see; `STAFF` has no professor page; signed out is 302.

**4. Comments and replies** (SENSITIVE: migration, anonymity). Files: `migrations/0012_posts.sql`, `src/db/posts.ts`, `src/routes/ratings.tsx`, `tests/posts.test.ts`, `e2e/ratings.e2e.ts`. Depends on: 2.
- Accept: students comment; students and professors reply; authors delete; badge fixed at write time.
- Tests: the database refuses a reply to a reply, a reply under another pairing, and a professor top comment; markup in a body appears escaped; two posts made in a row do not have neighbouring ids, and no page holds a date finer than the month; an approval does not add a badge to old posts; another user's delete is 404; no console or policy errors on a phone and a laptop.

**5. Professor names** (SENSITIVE: identity). Files: `src/db/professor-names.ts`, `src/routes/admin.tsx`, `src/routes/ratings.tsx`, `tests/professor-names.test.ts`. Depends on: 4.
- Accept: the admin links and unlinks; a linked professor may show the name on one reply.
- Tests: anonymous is the default; `showName` from a student or unlinked professor is 400; a posted name field is ignored or refused; unlinking clears shown names; a second link to one name is 409.

**6. Flags and moderation, #182** (SENSITIVE: moderation). Files: `migrations/0013_post_flags.sql`, `src/db/posts.ts`, `src/routes/admin.tsx`, `src/routes/ratings.tsx`, `tests/moderation.test.ts`. Depends on: 4.
- Accept: report, hide, unhide, dismiss; email shown only on the admin page for flagged or hidden posts.
- Tests: non-admins get 403; a hidden body is in no public response; a dismissed flag does not return from the same user; a reply to a hidden comment is 404.

**7. Account deletion** (SENSITIVE: privacy). Files: `src/db/users.ts`, `src/routes/home.tsx`, `src/routes/privacy.tsx`, `tests/account-delete.test.ts`, `tests/privacy.test.ts`. Depends on: 4, 6. Item 9 adds its own table and its own deletion test.
- Accept: the user, ratings, plans, records, requests and flags are gone; their posts are blank; the privacy page describes ratings, posts and deletion, and no longer says to contact the admin to delete an account.
- Tests: others' replies remain; the database refuses deleting a user whose posts are not blank; the old cookie is refused; a new sign-in starts empty; the admin gets 403.

**8. Ratings entry points** (STANDARD). Files: `src/client/timetable.ts`, `src/views/timetable.tsx`, `src/routes/home.tsx`, `tests/timetable-page.test.ts`, `e2e/ratings.e2e.ts`. Depends on: 3.
- Accept: the details dialog links to the course page for the open term; the home card replaces "Soon"; no request until the link is followed.
- Tests: link target and encoding; keyboard reaches it; opening the dialog sends nothing.

**9. Course change reports, #171** (SENSITIVE: migration, server authority). Files: `migrations/0014_course_reports.sql`, `src/db/course-reports.ts`, `src/routes/reports.tsx`, `src/routes/admin.tsx`, `src/routes/privacy.tsx`, `src/index.tsx`, `src/views/timetable.tsx`, `src/client/timetable.ts`, `tests/course-reports.test.ts`. Depends on: 2 (quota).
- Accept: a student reports from the details dialog; the admin accepts or rejects; nothing under `public/catalog/` changes. After accepting, the page tells the admin to run the catalog update job.
- Tests: unknown course is 404; a second open report is 409; the sixth of a day is 429; a professor gets 403; control characters are refused; deciding twice is 404; deleting the account deletes its reports.

Each PR that adds a screen also meets: phone and laptop, accessibility 100 in Lighthouse, no console messages, and lint, typecheck, unit tests, build and the browser suite.
