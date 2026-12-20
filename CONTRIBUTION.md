# Contributing

Rules for code and style are in [CONVENTION.md](CONVENTION.md).

## Branches

| Branch | Purpose | Rules |
|---|---|---|
| `main` | Released code. The default branch | Pull request only. No review required while there is one contributor (set approvals to 1 and require code-owner review when a second joins). No force push. No deletion |
| `develop` | Integration | Pull request only. Review required (0 approvals while one person maintains the project). No force push. No deletion |
| `type/issue-number-short-slug` | Work in progress, branched from `develop` | Short-lived. Delete after merge |

The rules are stored in `.github/rulesets/` and applied with the commands in the section "Applying the branch rules" below.

Branches are deleted automatically after their PR merges (repository setting "Automatically delete head branches"). `main` and `develop` are protected from deletion by the rulesets, so a release PR from `develop` never deletes it. Delete any leftover local branch yourself with `git branch -D <name>` once its PR is merged.

## Workflow

1. Open or pick an issue. Every change starts with an issue.
2. Branch from `develop`.
3. Write a failing test, make it pass, then clean up.
4. Tick every acceptance criterion in the linked issue. Only then open a PR into `develop` using the PR template. If a criterion cannot be met, change the issue first and say why.
5. Open a PR into `develop` using the PR template. Squash-merge once checks pass and the review is done.
6. To release, open a PR from `develop` into `main`. Its description lists every included issue as `Closes #N`, one per line. Merge with a merge commit.

### Trackers

Each milestone has one tracker issue (label `tracking`) with a checklist of its issues. Tick an item when its PR is merged. A milestone is done when every item is ticked. Do not open a PR for an issue whose own acceptance criteria are not all ticked.

The `criteria` check enforces this. It reads the PR description, finds every `Refs #N` or `Closes #N`, and fails if no child issue is linked or any linked child issue still has an unticked `- [ ]` box. Issues with the label `tracking` are ignored, because a tracker stays open until its milestone ends; a PR that links only trackers fails. It is required on `main` and `develop` through `.github/rulesets/require-checks.json`. The rule is strict: `check` (lint, typecheck, unit tests, build and the browser tests) and `criteria` must pass on the final code, the branch must be up to date with its base before it can merge, and only GitHub Actions can report these checks. No one has a bypass. A failing test therefore blocks every merge into `develop` and `main`. The script is `.github/scripts/check-criteria.sh`.

### Why issues close on release

GitHub closes an issue automatically only when the PR that says `Closes #N` merges into the default branch (`main`). Feature PRs go into `develop`, so they use `Refs #N`. The release PR carries the `Closes #N` lines, and the issues close when it merges into `main`. Check on the first release that this worked.

## Local development and testing

Needs Node 24 or newer. Local runs use a local D1 database kept in `.wrangler/` (gitignored). They never touch production. Do not add `--remote` to experiment.

**Run the app by hand**

1. `npm install`
2. `npm run db:migrate:local` creates the local database from `migrations/`.
3. `npm run dev` builds the assets and starts Wrangler at http://localhost:8787.
4. Check it:
   - Open http://localhost:8787. The page loads with styles.
   - `curl localhost:8787/health` returns `{"ok":true}`.
   - `curl -i localhost:8787/nope` returns 404.
5. Look inside the database: `npx wrangler d1 execute DB --local --command "SELECT * FROM users"`.
6. Start over: stop the server, delete `.wrangler/state`, run step 2 again.

**Sign in locally**

1. `cp .dev.vars.example .dev.vars` and fill it in (the file is gitignored). `ENVIRONMENT=dev` turns on the fake login.
2. Fake login, no Google needed: open http://localhost:8787/dev/login, enter any email and a role. It exists only when `ENVIRONMENT=dev`.
3. Real Google sign-in: open http://localhost:8787/auth/login. Google only allows the redirect URIs registered for the client, so the server must run on port 8787. If something else holds 8787, stop it first.
4. After editing `.dev.vars`, restart `npm run dev`.
5. Use two browser profiles (or a private window) to be two people at once.

**Run the automated checks** (CI runs the same four, so run them before opening a PR)

| Command | What it checks |
|---|---|
| `npm run lint` | Style and common mistakes (Biome). Any warning fails. Fix with `npm run lint:fix` |
| `npm run typecheck` | Types |
| `npm test` | Tests, on a real local D1 |
| `npm run build` | CSS and browser bundle |

## Issues

Create issues from the templates in `.github/ISSUE_TEMPLATE/`. Blank issues are disabled.

- **Title:** imperative, specific, no prefix. For example, "Reject overlapping classes when saving a timetable".
- **Type labels:** `bug`, `feature`, `task`.
- **Milestone:** one per roadmap item in the overview (1 Auth, 2 Timetable, 3 Admin, 4 Graduation check, 5 Course changes, 6 Ratings).
- Every issue has acceptance criteria that can be tested.
- Features and tasks state their free-tier cost (dynamic requests, D1 writes) or "none".

| Template | Required sections |
|---|---|
| Feature | Problem, proposed behavior, acceptance criteria, free-tier cost, out of scope |
| Bug | What happened, expected behavior, steps to reproduce, environment |
| Task | Goal, acceptance criteria, notes |

## Pull requests

Use the template in `.github/pull_request_template.md`.

- **Title:** a Conventional Commit, for example `feat(timetable): reject overlapping classes`. It becomes the squash commit message.
- **Body:** summary (why), linked issue, what changed, how it was tested, screenshots for UI changes, and the checklist.
- Keep it small enough to review in one sitting. Split larger work.
- No credits, promotional text or tool names, in line with the agent rules in CONVENTION.md.

## Applying the branch rules

Needs a GitHub repository with `main` as the default branch. Rulesets on private repositories need a paid GitHub plan, so on the free plan the repository has to be public.

```sh
gh api repos/OWNER/REPO/rulesets --method POST --input .github/rulesets/main.json
gh api repos/OWNER/REPO/rulesets --method POST --input .github/rulesets/develop.json
gh api repos/OWNER/REPO/rulesets --method POST --input .github/rulesets/require-checks.json
```

## Licensing of contributions

By opening a pull request, you agree that your contribution is licensed under the project's [MIT license](LICENSE).

## Security

Never commit `.env` files, API keys or other sensitive information. If a secret is committed, revoke it first, then clean the history.

## End-to-end tests

`npm run test:e2e` drives a real browser (Chromium) on a laptop and a phone viewport against a private local database on port 8790, so it never touches `.dev.vars` or real data. First time: `npx playwright install chromium`. CI runs it too.
