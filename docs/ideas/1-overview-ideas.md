# Overview

A separate app that upgrades the course-registration experience of ICUrriculum (https://icu-courses.com/course-registration.html) with new features. It does not replace the existing site.

Stack and hosting limits are in [2-free-stack.md](2-free-stack.md).

## Why

ICUrriculum is used almost only for choosing and arranging courses on an interactive board. Its other features are weak:

- **Graduation requirements check:** not working properly.
- **Records of previous terms:** buggy. Creating a new term is confusing.
- **Course and professor ratings:** the metrics are unclear, good/bad is mixed with easy/hard, and there is no way to rate professors on several criteria.
- **No professor voice:** professors cannot reply to feedback or explain a course's design when they get an unreasonable rating.

## Users and roles

| Role | How they get it | Can do |
|---|---|---|
| Student | Sign in with an ICU Google account. No check | Timetable, records, graduation check, rate, report course changes |
| Professor | Sign in, then request the role. The admin approves or rejects in the admin page | Everything a student can, plus reply to feedback. Shown with a "Professor" badge |
| Admin | The project owner (single admin) | Approve professors, moderate, edit graduation rules, override course data |

- Sign-in is ICU Google accounts only (OAuth2/OIDC). Only the email address is stored.
- One account per email. A second account or role request for the same email is rejected, whatever the role.

## Goals, non-goals, anti-goals

**Goals**
- A smooth, reliable timetable builder for registration season.
- A graduation check that works for Major, Major-Minor and Double Major.
- Ratings students can trust and professors can respond to.

**Non-goals** (proposed)
- Replacing or integrating with ICUrriculum.
- Non-ICU users.
- Any paid service.
- Storing anything about a user beyond the email and what they create in the app.

**Anti-goal**
- The app stops working during peak registration hours because a free-tier limit is hit. This outranks every other trade-off.

## Priority order

Each item ships before the next starts.

1. **Auth and verification** (done): ICU Google sign-in, professor role request and approval, one account per email.
2. **Catalog and interactive timetable** (done):
   - Two ways to input: pick courses in the left panel and they fill the calendar on the right, or pick a time slot on the right and see the courses available for it.
   - Collisions are rejected automatically. Drag and drop is smooth.
   - The catalog is updated weekly from ICUMap.
3. **Timetable depth** (done): safer saving, managing terms and plans, and catalog updates that keep working when the academic year changes.
4. **Calendar export** (done): an admin page for period times comes first, because exported events use them. Then a plan on the student's calendar, a notice when a planned course changes, and a registration-day sheet.
5. **Past-term records** (done): completed courses and credits, with a clear new-term flow. The graduation check needs them.
6. **Optimization and hardening** (done): the same features with fewer requests, database writes and code; attacks on a local copy, then fixes; a review of every page, with a new home page, icons and a consistent look for college students. It comes before ratings, which are the most sensitive part. Plan: [6-hardening.md](../specs/6-hardening.md).
7. **Graduation check:**
   - Major, Major-Minor and Double Major.
   - Rules are stored as data (requirement groups, credit counts, course lists) with an admin editor, not per-major code. They depend on the entry year.
   - Rule sources: the official ICU websites, plus manual admin input.
   - Needs each course's majors, so the filter by major comes first.
8. **Ratings and professor replies** (done), with moderation by the admin. Students can also report course changes, which the admin reviews.
9. **Admin tools:** one page for every admin task, and manual corrections to a course's periods, room or instructor that apply on top of the weekly course list.

## Rating system

- **Coverage:** every course and every professor can be rated.
- **Scale:** whole numbers 1 to 10.
- **Unit:** one rating per student, per course-and-professor pairing. Editable afterwards. A new professor on the same course means a new rating. The same professor across terms updates the existing one. Enforced by a database unique constraint.
- **Bands.** An average is rounded to the nearest whole number (halves round up), then read off the band:

| Rating | Band | Scores |
|---|---|---|
| Teaching, attitude | Bad | 1–3 |
| | Average | 4–5 |
| | Good | 6–7 |
| | Excellent | 8–10 |
| Difficulty | Easy | 1–2 |
| | Normal | 3–4 |
| | Hard | 5–6 |
| | Very Hard | 7–8 |
| | Extremely Difficult | 9–10 |

- Difficulty is separate from quality. A hard course is not a bad course, and a strict professor is not a bad one.
- **Anonymity:** student ratings are anonymous to everyone except the admin. The email is kept only to enforce one rating per pairing.
- **Feedback discussion:** only students can post comments. Under any comment, both students and professors can reply. Professors use replies to explain course design or respond to feedback they think is unreasonable, so others can discuss it.
- **Professor replies:** anonymous by default, with an optional switch to show their name. They always carry the "Professor" badge.
- **Moderation:** the admin can hide abusive content. A fuller approach to abusive ratings is deferred.

## Data sources

- **Course and class data:** scraped from the ICUMap course offerings management page by a scheduled GitHub Actions job (using the owner's account, kept in GitHub secrets). The job checks the result and opens a pull request that updates the static catalog files. Student reports of changes come with milestone 8.
- **Graduation rules:** the official ICU websites, plus manual admin entry.

## Constraints

- **Free only.** There is no paid fallback.
- **Peak safety (approach A: static-first).**
  - The catalog is static. Browsing and filtering cost no dynamic requests.
  - The timetable draft lives in the browser: collision checks and drag and drop run client-side. The server re-checks on save and is the authority.
  - Only sign-in, save and rating reach the Worker (about 5 requests per student per day, roughly 20k/day for 4000 students).
  - If the Worker hits a limit, the catalog and draft timetable keep working, and saves retry later.
- **Visual quality stays high within that budget:** one design system (tokens, one typeface or system fonts, accessible contrast), compiled Tailwind, small assets, no heavy client libraries.

## Engineering rules

- Never commit `.env` files, API keys or other sensitive information.
- Enforce TDD and automated testing.
- Branch protection: merging into `main` needs the owner's approval once there is more than one contributor (0 reviews for now). Merging into `develop` needs review from others (set to 0 reviews while one person manages the project).

## Open questions

- Which criteria apply to a course and which to a professor? Draft: a professor gets teaching and attitude, a course gets difficulty. Is there also an overall course-quality rating?
- Does ICUMap's owner know about, and agree to, the scraping?
- Deferred: how to handle abusive ratings beyond the admin hiding them.
- The last engineering note was left unfinished ("Use "). What should it say?
