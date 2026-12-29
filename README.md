# ICU Course Registration

A separate app that upgrades the course-registration experience of [ICUrriculum](https://icu-courses.com/course-registration.html) with a working graduation check, clear term records, and trustworthy course and professor ratings. It does not replace the existing site.

> **Status:** live and in active development. Sign-in, the interactive timetable, term records and ratings work. The graduation check is in progress.

## What works now

- **Sign-in:** ICU Google accounts only, one account per email. Professors request a role that the admin approves.
- **Interactive timetable:** pick courses to fill the calendar, or pick a time slot to see what fits. Drag and drop works too. Courses that overlap are refused.
- **Plans:** up to 3 per term. They are kept in the browser and, once signed in, saved to the account. Planning works without signing in.
- **Course catalog:** the full academic year, updated weekly from ICUMap. Every update passes safety checks before it is published.
- **Calendar export:** a plan as a calendar file, and a sheet for registration day. The page tells when a planned course changed.
- **Term records:** the courses and credits of past terms, seen only by the student.
- **Ratings:** scores for a course as taught by one professor, shown from 5 ratings on, with comments and replies. Students can report bad comments and course changes to the admin.

## Roadmap

| Milestone | Scope | State |
|---|---|---|
| 1. Auth and verification | Sign-in, professor requests, admin approval | Done |
| 2. Catalog and timetable | Automated catalog update, interactive timetable | Done |
| 3. Timetable depth | Safer saving, managing terms and plans, catalog updates across academic years | Done |
| 4. Calendar export | Period times an admin can adjust, a plan on a calendar, notices when a planned course changes, registration-day sheet | Done |
| 5. Past-term records | Completed courses and credits | Done |
| 6. Optimization and hardening | Fewer requests, writes and code for the same features, security testing and fixes, a new home page, icons and look | Done |
| 7. Graduation check | Major, Major-Minor and Double Major, driven by rules stored as data | In progress |
| 8. Ratings and replies | Anonymous 1–10 ratings with discussion, professor replies, moderation, course change reports | Done |
| 9. Admin tools | One place for every admin task, manual corrections to course schedules | Planned |

Full scope: [docs/ideas/1-overview-ideas.md](docs/ideas/1-overview-ideas.md).

## Tech

TypeScript on Cloudflare Workers with [Hono](https://hono.dev) (server-rendered JSX), D1 (SQLite) and Tailwind CSS. The timetable is plain TypeScript in the browser. Everything runs on free tiers, so the design is static-first: the catalog is static files, the timetable draft lives in the browser, and only pages, sign-in and saving reach the server. Details: [docs/ideas/2-free-stack.md](docs/ideas/2-free-stack.md).

## Getting started

Requires Node 24 or newer.

```sh
npm install
npm run db:migrate:local   # create the local database
npm run dev                # build assets and start http://localhost:8787
npm run lint
npm run typecheck
npm test                   # unit and integration tests
npm run test:e2e           # browser tests
```

Local sign-in and first-time browser test setup are in [CONTRIBUTION.md](CONTRIBUTION.md).

## Layout

```
src/index.tsx      Worker entry
src/routes/        Pages and the plans API
src/auth/          Google sign-in checks and session cookies
src/db/            Database queries
src/timetable/     Catalog, plan and time rules, shared by the browser and the Worker
src/records/       Record rules
src/ratings/       Rating rules
src/grad/          Graduation check rules
src/views/         Layout, icons and the timetable page (built into a static file)
src/client/        Browser code and Tailwind entry (built into public/assets/)
public/catalog/    Course catalog, written by the update job
scripts/catalog/   Catalog update job
migrations/        D1 schema migrations
tests/             Unit and integration tests
e2e/               Browser tests
docs/              Ideas, specs, plans, images
```

## Contributing

Every change starts with an issue, goes through a pull request into `develop`, and is written test first. Read [CONTRIBUTION.md](CONTRIBUTION.md) for the workflow and the issue and PR formats, and [CONVENTION.md](CONVENTION.md) for the rules. Never commit secrets.

## License

[MIT](LICENSE). The copyright notice must stay with copies and substantial portions of the code.

If you build on this project, please credit the original author and link back to https://github.com/pth3231/icu-cosu-regi.
