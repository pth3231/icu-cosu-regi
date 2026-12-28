#!/usr/bin/env bash
# Opens the catalog update pull request from the files the scrape job handed over in .build/update.
# Needs: GH_TOKEN (a token limited to this repository), TARGET (base branch), ISSUE, REPO, VERDICT.
set -euo pipefail
# Take catalog files only, by name. Anything else in that folder stops the run.
for file in .build/update/public/catalog/*; do
  name=${file##*/}
  if [[ ! -f $file || -L $file || ! $name =~ ^([0-9]{4}[SAW]|index|majors)\.json$ ]]; then
    echo "The update holds something that is not a catalog file." >&2
    exit 1
  fi
  cp "$file" "public/catalog/$name"
done
date=$(date -u +%F)
branch="chore/${ISSUE}-catalog-${date}-$(date -u +%H%M)"
title="chore(catalog): update ${date}"
git config user.name "catalog-bot"
git config user.email "catalog-bot@users.noreply.github.com"
git checkout -q -b "$branch"
git add public/catalog
git commit -q -m "$title" -m "Refs #${ISSUE}"
auth=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)
git -c "http.extraheader=AUTHORIZATION: basic ${auth}" push -q origin "$branch"
{ cat .build/update/.build/catalog-report.md; printf '\nRefs #%s\n' "$ISSUE"; } > .build/pr-body.md
gh pr create -R "$REPO" --base "$TARGET" --head "$branch" --title "$title" --body-file .build/pr-body.md
# Only a run that passed every gate merges by itself, and only once the required checks pass.
if [ "$VERDICT" = "publish" ] && [ "$TARGET" = "main" ]; then
  gh pr merge -R "$REPO" "$branch" --auto --merge
fi
