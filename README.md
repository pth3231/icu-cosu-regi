# ICU Course Registration

A separate app that upgrades the course-registration experience of [ICUrriculum](https://icu-courses.com/course-registration.html) with a working graduation check, clear term records, and trustworthy course and professor ratings. It does not replace the existing site.

> **Status:** early development. Nothing is deployed yet.

## Features

| # | Feature | What it does |
|---|---|---|
| 1 | Sign-in and verification | ICU Google accounts only. Professors request a role that the admin approves. One account per email |
| 2 | Interactive timetable | Pick courses to fill the calendar, or pick a time slot to see what fits. Collisions are rejected. Drag and drop |
| 3 | Admin | Approve professors, hide abusive content |
| 4 | Graduation check and term records | Major, Major-Minor and Double Major, driven by rules stored as data |
| 5 | Course and class changes | User reports plus scraping of ICUMap course offerings |
| 6 | Ratings and professor replies | 1–10 ratings, anonymous, one per student per course-and-professor pairing. Students comment, professors and students reply |

Each item ships before the next starts. Full scope: [docs/ideas/1-overview-ideas.md](docs/ideas/1-overview-ideas.md).

## Screenshots

Placeholders until the features exist.

![Timetable builder](docs/images/timetable.svg)
![Graduation check](docs/images/graduation-check.svg)
![Ratings and replies](docs/images/ratings.svg)

## Tech

TypeScript on Cloudflare Workers with [Hono](https://hono.dev), D1 (SQLite), HTMX, SortableJS and Tailwind CSS. Everything runs on free tiers, so the design is static-first: the catalog is static, the timetable draft lives in the browser, and only sign-in, save and rating reach the server. Details: [docs/ideas/2-free-stack.md](docs/ideas/2-free-stack.md).

## Getting started

Requires Node 24 or newer.

```sh
npm install
npm run db:migrate:local   # create the local database
npm run dev                # build assets and start http://localhost:8787
npm test                   # run the tests
npm run typecheck
```

## Layout

```
src/index.tsx      Worker entry and routes
src/views/         Server-rendered JSX components
src/client/        Browser code and Tailwind entry (built into public/)
migrations/        D1 schema migrations
tests/             Tests
docs/              Ideas, decisions, images
```

The layout is provisional until the folder-structure convention is settled.

## Contributing

Every change starts with an issue, goes through a pull request into `develop`, and is written test first. Read [CONTRIBUTION.md](CONTRIBUTION.md) for the workflow and the issue and PR formats, and [CONVENTION.md](CONVENTION.md) for the rules. Never commit secrets.

## License

[MIT](LICENSE). The copyright notice must stay with copies and substantial portions of the code.

If you build on this project, please credit the original author and link back to https://github.com/pth3231/icu-cosu-regi.
