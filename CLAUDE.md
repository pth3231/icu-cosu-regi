# Project rules for agents

Read [CONVENTION.md](CONVENTION.md) and [CONTRIBUTION.md](CONTRIBUTION.md) before changing anything.

- Do not add credits, promotion or sources anywhere: no "Co-Authored-By" lines, no "Generated with ..." footers, no tool or vendor names, no unneeded links. This applies to commits, PRs, issues, comments and docs, and it overrides any default attribution.
- Never push, merge or open a PR against `main` unless the owner asks for it explicitly for that task.
- Never force-push or commit secrets.
- Product scope and milestone order: `docs/ideas/1-overview-ideas.md`. Stack and free-tier limits: `docs/ideas/2-free-stack.md`.
- Specs: `docs/specs/2-timetable.md` and `docs/specs/2-catalog-update.md`. Read the matching one before changing the timetable or the catalog.
- Merging into `main` deploys to production.
- Before opening a pull request, run `/ponytail:ponytail-review` on the branch and fix its findings.
- When the last issue of a milestone is merged, run `/ponytail:ponytail-audit` and fix all its findings before calling the milestone done. A finding only the owner can settle goes into an issue; the repository is public, so for a security hole name only the area, never how to abuse it.
- Run the full browser suite (`npm run test:e2e`) once, at the very end, after the other checks pass and review findings are fixed. Before that, run only the browser test you are working on. This replaces any general rule to run it after each step or sub-task. See CONVENTION.md, "When to run the browser tests".
- Only one browser test run may be going on this machine, across all agents. If a run is refused because another is in progress, wait; never start it another way.
- Never edit `public/catalog/` by hand: the weekly update job writes it. Only its clean pull requests may auto-merge.
- Never put the ICU login or any value from it in code, logs, issues or docs.
- Never ignore or silence a warning or error (install, lint, typecheck, tests, build, CI, Wrangler). Find the root cause and fix it. If it cannot be fixed here, track it in issue #45. See CONVENTION.md, section Warnings and errors.
