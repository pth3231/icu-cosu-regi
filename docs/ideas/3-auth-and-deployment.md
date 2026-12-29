# Auth, Setup and Deployment Plan

Milestone 1 (auth and verification) plus the path from a running prototype to automatic deployment. Console details are from memory: Google and Cloudflare rename screens often, so check each step against what you see.

## Order of work

1. **Prototype:** sign-in works locally with `wrangler dev`, then on a manual deploy to `workers.dev`.
2. **CI with auto-testing:** every PR runs typecheck, tests and build.
3. **Merge gate:** a PR cannot merge unless the `check` job passes.
4. **Auto-deploy:** a merge into `main` runs the tests again, applies D1 migrations, then deploys to Cloudflare.

Do not start a step until the one before it works.

## Auth decisions

**Flow.** Authorization code with PKCE, plus `state` and `nonce`. Scopes: `openid email` only.

**Checks on the server after Google returns the ID token.** The token arrives directly from Google over TLS, so the OIDC spec allows validating claims instead of the signature. Check:
- `iss` is Google
- `aud` is our client ID
- `exp` is in the future
- `nonce` matches
- `email_verified` is true
- `hd` equals `ICU_EMAIL_DOMAIN` and the email ends with `@ICU_EMAIL_DOMAIN`

`ICU_EMAIL_DOMAIN` is a config value. Confirm the real domain before the first deploy.

**Data saved.**

| Table | Columns |
|---|---|
| `users` | `id` (random, never given twice), `email` (unique, case-insensitive), `google_sub` (unique), `role`, `session_key` (random, replaced at sign-out), `created_at` |
| `professor_requests` | `user_id`, `status`, `note` (optional), `created_at`, `decided_at` |

Not saved: name, picture, OAuth tokens, IP address. The user agent is not in the database, but the host keeps it for up to 7 days in the traces of 1 in 10 requests. Its log entry for each request, which can hold the headers and with them the IP address, is turned off (`invocation_logs` in `wrangler.jsonc`). `google_sub` is Google's stable ID, so it survives email renames.

**Sessions.** A signed cookie, `__Host-session`, holding user id, session key, role, sign-in time and expiry. `HttpOnly`, `Secure`, `SameSite=Lax`.
- **Lifetime.** 7 days, renewed at most once a day while the student uses the site and when the role changed, and never past 30 days after the sign-in.
- **Ending it.** The session key is a random value on the user row. Signing out or switching account replaces it, which ends every session of that account on every device. Only a session that is itself valid can do it. If the database cannot be written, this browser is still signed out and the page says that other devices may not be.
- **Checking it.** `/` and `/privacy` trust the cookie for their header only. `/timetable` is a static file that reads no session: its header comes from `GET /api/me`, which loads the user row. Every route that shows or writes personal data loads the user row, so an ended session and a deleted or demoted user are refused immediately. The key is in that row: no extra read.
- **`__Host-oauth`.** The signed cookie of a sign-in under way, for 10 minutes.
- **Signing.** Each cookie has its own key, `SESSION_SECRET` plus its purpose, so a value signed for one is never accepted as another. Changing the secret signs everyone out.
- **`__Host-user`.** A second cookie that the page's script can read. It holds only the user id, or 0 after a sign-out, for 30 days. An open timetable compares it with its own account and reloads when someone else has taken over the browser, unless that would lose the only copy of an unsaved plan. The server never trusts it.
- **Local development.** Browsers accept `Secure` and `__Host-` cookies on `http://localhost`, checked in Chromium. Another host name over plain http cannot sign in.
- **Cost.** One row written per sign-out, and one per account at its first sign-in after this change.

**What was typed is not lost.** A records, period times or professor form posted after the session ended comes back filled in, with a link to sign in in a new tab. The way back after a sign-in (`/` or `/timetable`, nothing else) is kept in the signed sign-in cookie.

**Switching accounts.** Sign out as above, then redirect to Google with `prompt=select_account`. Two accounts at once need two browser profiles.

**Admin.** The account whose email equals `ADMIN_EMAIL` becomes admin on first sign-in. It must be an ICU address, because the domain check applies to everyone. Changing `ADMIN_EMAIL` does not demote the old admin; do that by hand: `npx wrangler d1 execute DB --remote --command "UPDATE users SET role = 'student' WHERE email = '<old address>'"`.

**Local development.** A fake-login route that exists only when `ENVIRONMENT=dev`. It must never be enabled in production, and a test asserts it is absent when the variable is not `dev`.

**Trade-offs accepted**

| Choice | Gain | Cost |
|---|---|---|
| One session key per account | Sign-out ends every session with no sessions table and no extra read | Signing out on a phone also signs out the laptop |
| 7 days, renewed up to 30 | Few logins at peak | A copied cookie works until a sign-out, or 30 days at most |
| Domain check on `hd` and suffix | Outsiders blocked | Alumni with non-ICU accounts and aliases are locked out |
| Manual professor approval | Safe with one admin | Depends on the admin responding. One pending request per user, rate-limited |
| `google_sub` stored | Robust identity | One more identifier than "only the email" |

**Deleting an account.** The user does it on the account page. Everything the account owns goes with its row, its comments and replies become blank, and its sessions end. The admin account cannot be deleted there.

**Open.** The real ICU email domain.

## Setup: Google Cloud Console

Needs a Google account and about 20 minutes. Do this after the Cloudflare account subdomain exists, because the redirect URI uses it.

1. Open https://console.cloud.google.com and create a project (for example `icu-cosu-regi`).
2. Open **APIs & Services > OAuth consent screen**. In newer consoles this is **Google Auth Platform**, split into Branding, Audience, Data Access and Clients.
3. **Audience:** choose **External**. Internal only works inside an ICU Google Workspace organization.
4. **Branding:** set the app name, user support email, and developer contact email. Add the app home page URL, the privacy policy URL and, if the console asks, the authorized domain. Without a verifiable domain, leave those fields as the console allows.
5. **Data access (scopes):** add only `openid` and `.../auth/userinfo.email`. No sensitive scopes.
6. **Publish:** set publishing status to **In production**. In "Testing", only listed test users can sign in and sessions expire after 7 days.
7. **Clients > Create client:** type **Web application**.
   - Authorized JavaScript origins: `http://localhost:8787` and the production URL.
   - Authorized redirect URIs: `http://localhost:8787/auth/callback` and `https://<worker>.<account>.workers.dev/auth/callback`.
8. Copy the **Client ID** and **Client secret**. Put them in `.dev.vars` locally and in Cloudflare secrets for production (next section). Never commit them.
9. Test: sign in with an ICU account (should work) and with a personal Gmail (must be rejected by our domain check).

Notes:
- The "unverified app" screen is expected mainly for sensitive scopes or Testing status. With only `openid email` in production it should not appear, but this is not guaranteed.
- If a free `workers.dev` address is rejected as an authorized domain, use a free subdomain such as `is-a.dev` or `js.org` and update the redirect URIs.

## Setup: Cloudflare

1. Create a free account at https://dash.cloudflare.com.
2. Choose your **workers.dev subdomain** (Workers & Pages). It becomes part of the public URL, so pick a name you are happy to show.
3. Log in from the terminal: `npx wrangler login`.
4. Create the database with a location hint near ICU: `npx wrangler d1 create icu-cosu-regi --location apac`. Copy the printed `database_id` into `wrangler.jsonc`. The id is not a secret.
5. Apply migrations to the remote database: `npx wrangler d1 migrations apply DB --remote`.
6. Set secrets, one command each (each prompts for the value):
   - `npx wrangler secret put GOOGLE_CLIENT_ID`
   - `npx wrangler secret put GOOGLE_CLIENT_SECRET`
   - `npx wrangler secret put SESSION_SECRET` (random, 32 bytes or more: `openssl rand -base64 32`)
   - `npx wrangler secret put ADMIN_EMAIL`
7. Put `ICU_EMAIL_DOMAIN` in `wrangler.jsonc` under `vars`. It is not a secret.
8. First deploy by hand: `npx wrangler deploy`. Note the URL and add it to the Google redirect URIs.
9. Create the CI token (used in the auto-deploy step):
   - **My Profile > API Tokens > Create Token > Edit Cloudflare Workers** template, then add **Account > D1 > Edit**.
   - Restrict it to your account. Use no broader permissions.
   - Note the **Account ID** (Workers & Pages overview).
10. Check usage once a week in the dashboard, and daily during registration week: requests, D1 reads and writes. There is no paid fallback.

## Step 1: Running prototype

Build test first. Done when:
- [ ] Signing in with an ICU account creates a user (with `google_sub`) and sets the cookie
- [ ] A non-ICU account is rejected with a clear message
- [ ] A second sign-in with the same email reuses the same user
- [ ] A signed-in student can request the professor role. A second pending request is refused
- [ ] The admin sees pending requests and approves or rejects them. The role changes on the next write
- [ ] Switching account works (cookie cleared, Google shows the chooser)
- [ ] The dev-only fake login exists only when `ENVIRONMENT=dev`
- [ ] The same flow works on the manual `workers.dev` deploy

Tests to write first: claim validation (each failing claim), cookie sign and verify (tampered, expired), domain check, one-account-per-email, one-pending-request, role change.

Migration change before this step: add `google_sub TEXT NOT NULL UNIQUE` to `users`.

## Step 2: CI with auto-testing

`.github/workflows/ci.yml` already runs typecheck, tests and build in a job named `check`. Add:
- a migration check that applies all migrations to an empty local D1 (catches broken SQL)
- the end-to-end sign-in test against `wrangler dev` with the fake login, once it exists

CI never receives production secrets. Fork PRs cannot read secrets, which is fine.

## Step 3: Merge gate

Add a third ruleset, `require-checks`, targeting `main` and `develop` with **no bypass actors**, containing a `required_status_checks` rule for the `check` context with strict mode off. Strict mode would force `develop` to be up to date with `main` before every release PR, and merge-commit releases always leave `develop` one commit behind. A separate ruleset is needed because the existing `main` ruleset lets the admin bypass the approval step, and a bypass there would also skip the checks.

Apply it with the same `gh api .../rulesets` command as the others. The check must have run at least once before GitHub lets you require it (it has).

## Step 4: Auto-deploy to Cloudflare

Add `.github/workflows/deploy.yml`:
- Trigger: push to `main` only.
- Jobs: `check` (same steps as CI), then `deploy` which `needs: check`.
- `deploy` steps: install, build, `npx wrangler d1 migrations apply DB --remote`, `npx wrangler deploy`.
- Secrets in GitHub (Settings > Secrets): `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
- `concurrency` group so two deploys never overlap. Minimal `permissions: contents: read`.
- Run wrangler through `npx`, with no third-party deploy action.

Rules for safe deploys:
- Migrations run before the new code, so they must be backward compatible with the code still serving. Add columns and tables first, remove them in a later release.
- If the migration step fails, the deploy does not run.
- Rollback: `npx wrangler rollback` for the Worker. D1 Time Travel restores the database (retention on the free plan is short, so keep your own export too, see below).

### Backup and restore

Take the export just before each release to `main`. It holds student data: keep it outside the repository, and delete it when it is no longer needed.

```sh
npx wrangler d1 export DB --remote --no-schema --output <file outside the repository>
```

`--no-schema` is needed: the tables come from `migrations/`. A full export taken while the views of `0009_one_row.sql` exist (until #236) cannot be imported, because it lists the triggers before their views ("no such table: main.plan_courses"). If a full export is all there is, move its two `CREATE VIEW` statements above the first `CREATE TRIGGER` and import it into an empty database, without steps 2 and 3.

To restore, in this order:

1. Check out the commit that was live when the export was taken. Its migrations must be the ones the export lists under `d1_migrations`. Create an empty database (`npx wrangler d1 create <name>`) and put its id in `wrangler.jsonc`.
2. Create the tables: `npx wrangler d1 migrations apply DB --remote`.
3. Empty the list of applied migrations, which the export brings along: `npx wrangler d1 execute DB --remote --command "DELETE FROM d1_migrations"`.
4. Import: `npx wrangler d1 execute DB --remote --file <file>`.
5. `npx wrangler d1 migrations list DB --remote` must say there is nothing to apply. Compare a few row counts.
6. Accounts that their users deleted after the export are back. If the old database can still be read, compare its `users.id` with the new one and delete every account that only the new one has, posts first, as `deleteUser` in `src/db/users.ts` does. Then deploy.

`tests/restore.test.ts` runs steps 2 to 5 on local databases. Restore an export of the preview database once by hand before relying on this, because the remote export is a different program. Never restore from `plan_courses_old` or `records_old`: they hold the state of one moment, not later saves.

Optional later: a staging Worker deployed from `develop` with its own D1 database and OAuth redirect URI.

## Cloudflare Workers Builds settings

If deploys run through Cloudflare's Git integration (Worker, Settings, Builds) and not GitHub Actions:

| Field | Value |
|---|---|
| Build command | `npm run build` |
| Production branch | `main` |
| Deploy command (production) | `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy` |
| Non-production deploy command | `npm run db:migrate:preview && npx wrangler preview` |

- `wrangler.preview.jsonc` declares only the preview database as `DB`, so `db:migrate:preview` can never touch production. Do not run `wrangler d1 migrations apply DB --remote` without `--config wrangler.preview.jsonc` in the preview command: with the main config, `DB` is the production database.
- Cloudflare's build does not run our tests. The required `check` job on GitHub is what protects `main`.

## Risks

- **Domain.** A `workers.dev` address may not be accepted as an authorized domain. Check in step 4 of the Google setup.
- **Peak limits.** Auth is a small share of requests, but a login rush on opening day can still spike them. Active students stay signed in for up to 30 days. Keep the callback cheap.
- **Untested.** Console steps and rule fields are from memory and have not been run yet.
