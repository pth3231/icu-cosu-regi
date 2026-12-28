# Conventions

Rules for everyone who changes this repo, human or agent. Workflow, issues and PRs are in [CONTRIBUTION.md](CONTRIBUTION.md). Product scope is in [docs/ideas/1-overview-ideas.md](docs/ideas/1-overview-ideas.md).

## Agent rules

- Do not add credits, promotion or sources: no "Co-Authored-By" lines, no "Generated with ..." footers, no tool or vendor names, and no links in commits, PRs, issues, code comments or docs unless the link is needed to understand the change.
- Write only what the reader needs. No filler, no restating the diff.
- Never run `git push`, merge, or open a PR against `main` unless the owner asks for it explicitly for that task.
- Never commit secrets (`.env`, API keys, tokens, credentials).
- Never force-push, rewrite shared history, or delete protected branches.

## Warnings and errors

- Never ignore a warning or an error from install, build, lint, typecheck, tests, CI, Wrangler or logs. A warning is a defect until its cause is understood.
- Find the root cause and fix it. Read the whole message, try what it suggests, check the upstream project.
- Do not silence it. No `--force`, `--legacy-peer-deps`, `--ignore-scripts`, `--no-audit`, hidden banners, `biome-ignore`, `@ts-ignore` or `as any` to make it go away.
- Install scripts: every package whose install script npm blocks gets an explicit allow or deny in `allowScripts` (package.json), after reading what the script does. Prefer deny.
- If a warning cannot be fixed here (an upstream bug), do not leave it loose. Add it to the tracker issue #45 (label `warning`) with the exact message, the dependency path (`npm explain`) and what would fix it, and recheck it on every upgrade. Any suppression in code must name that issue.
- Before reporting a task done, run lint, typecheck, tests and build, and check a fresh install. List every warning that remains and where it is tracked. Never say "passes" while a warning is unexplained.

## Principles

- **Smallest complete change.** No features, options or abstractions nobody asked for. Delete before adding.
- **Test first (TDD).** Write a failing test, make it pass, then clean up. A bug fix starts with a test that reproduces it.
- **One concern per change.** One issue, one branch, one PR.
- **Trust boundaries are strict.** Validate and escape all input from users, forms, scrapers and external pages. The server is the authority. The browser only helps.
- **Privacy by default.** Store only the email and what users create. Never log emails, tokens or comment text.
- **Least privilege.** Tokens and bindings get only the access they need. Secrets live in the platform's secret store, never in the repo.
- **Make illegal states impossible.** Prefer database constraints (unique, foreign key, check) over application checks for rules like one rating per student per course-and-professor pairing.
- **Budget the free tier.** Every feature states how many dynamic requests and D1 writes it costs. Prefer static or client-side work. See [docs/ideas/2-free-stack.md](docs/ideas/2-free-stack.md).
- **Accessible and fast UI.** Keyboard operable, readable contrast, semantic HTML, small assets, no heavy client libraries. Colour, type, spacing, components and icons follow [DESIGN.md](DESIGN.md).
- **Record decisions.** A decision that is hard to reverse (schema, auth, data flow) gets a short note in `docs/decisions/`: context, decision, consequences.

## Best practices

**Code**
- Format and lint with Biome: `npm run lint` checks (any warning fails CI), `npm run lint:fix` fixes. Settings live in `biome.json`. Markdown is not formatted by it.
- Names say what a thing is or does. Functions are short and do one thing. Comments explain why, never what.
- Handle errors where they can be handled. Never swallow them silently. User-facing errors are clear and contain no internals.
- No dead code, commented-out code, or TODOs without an issue number.
- Dependencies: add one only when a few lines of code won't do. Pin versions. Review the license and maintenance status. Remove unused ones.

**Data**
- Schema changes are versioned migrations, reviewed like code. Each migration is safe to run once and is tested on a copy of the data.
- Never edit an applied migration. Add a new one.
- Scraped and imported data is validated and written idempotently, so rerunning a job never duplicates rows.

**Testing**
- Test behavior, not implementation. Unit tests for logic (collision rules, rating bands, graduation rules), integration tests for database constraints and endpoints, end-to-end tests for core flows (sign in, build a timetable, save).
- Tests are deterministic. No real network, clock or randomness without control.
- CI must pass before merge. A flaky test is fixed or removed, never retried until green.

**When to run the browser tests**

The full suite (`npm run test:e2e`) takes minutes, so it runs once, at the very end.

1. While coding and reviewing, use lint, typecheck and the unit and integration tests. Put a check in those whenever they can cover it, and write a browser test only for what needs a real browser.
2. When you write, change or fix a browser test, run only that test, on one viewport.
3. Run the full suite once, after the other checks pass and every review finding is fixed.
4. If it fails, find the cause, then rerun only the failed tests. Run the full suite again only if the fix changed app code, styles or shared test setup.
5. Skip it locally when the change cannot affect the app in a browser, such as docs. CI still runs it.
6. CI runs the full suite on every push to a pull request. Open the pull request when the work is finished, and push fixes together, not one by one.

One run at a time on a machine: a lock in `playwright.config.ts` refuses a second one, from any checkout or agent. Wait for the first to finish; do not delete the lock or work around it.

Fewer runs never means skipping the last one. Do not report app work as done until the full suite has passed on the final code.

**Git**
- Commits follow [Conventional Commits](https://www.conventionalcommits.org): `type(scope): imperative summary`, where type is `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf` or `ci`. Breaking changes are marked `!`.
- Small, reviewable PRs. Merge with a merge commit, never squash or rebase. See CONTRIBUTION.md, "Merging".
- Branch names: `type/issue-number-short-slug`, for example `feat/12-timetable-collision-check`.

**Security**
- OAuth: verify the ID token signature, audience, expiry and the ICU domain on the server.
- Cookies: `HttpOnly`, `Secure`, `SameSite=Lax` or stricter. CSRF protection on every state-changing request.
- Escape output by default. Set a strict Content-Security-Policy.
- Rate-limit write endpoints.
- Review dependencies and secrets at each release.

**Operations**
- Every deploy is reproducible from the repo.
- Monitor quota usage (requests, D1 reads and writes) and set alerts well below the limits.
- Take and test backups. A backup that has not been restored once is not a backup.

## To define (through brainstorming)

- Coding style beyond what Biome enforces (naming, error handling patterns)
- Folder structure
- System design (modules, data model, request flow)
