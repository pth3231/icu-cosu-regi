#!/usr/bin/env bash
# Fails unless the PR body links a child issue and every linked child issue has no unticked "- [ ]" box.
# Issues labelled "tracking" are skipped: a tracker stays open until its milestone ends.
# Needs: BODY (PR description), REPO (owner/name), and gh authenticated.
set -u
issues=$(printf '%s' "${BODY:-}" | grep -oiE '(refs|closes|fixes|resolves) #[0-9]+' | grep -oE '[0-9]+' | sort -un)
if [ -z "$issues" ]; then
  echo "No linked issue. Add 'Refs #N' or 'Closes #N' to the PR description."
  exit 1
fi
fail=0
children=0
for n in $issues; do
  info=$(gh issue view "$n" -R "$REPO" --json body,labels) || { echo "Issue #$n could not be read."; fail=1; continue; }
  if printf '%s' "$info" | jq -e '.labels[].name | select(. == "tracking")' >/dev/null; then
    echo "Issue #$n is a tracking issue: skipped."
    continue
  fi
  children=$((children + 1))
  if printf '%s' "$info" | jq -r .body | grep -q -- '- \[ \]'; then
    echo "Issue #$n still has unticked acceptance criteria."
    fail=1
  else
    echo "Issue #$n: all criteria ticked."
  fi
done
if [ "$children" -eq 0 ]; then
  echo "Only tracking issues are linked. Link at least one child issue with 'Refs #N' or 'Closes #N'."
  fail=1
fi
exit $fail
