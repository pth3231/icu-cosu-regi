#!/usr/bin/env bash
# Fails unless the PR body links an issue and every linked issue has no unticked "- [ ]" box.
# Needs: BODY (PR description), REPO (owner/name), and gh authenticated.
set -u
issues=$(printf '%s' "${BODY:-}" | grep -oiE '(refs|closes|fixes|resolves) #[0-9]+' | grep -oE '[0-9]+' | sort -un)
if [ -z "$issues" ]; then
  echo "No linked issue. Add 'Refs #N' or 'Closes #N' to the PR description."
  exit 1
fi
fail=0
for n in $issues; do
  if gh issue view "$n" -R "$REPO" --json body --jq .body | grep -q -- '- \[ \]'; then
    echo "Issue #$n still has unticked acceptance criteria."
    fail=1
  else
    echo "Issue #$n: all criteria ticked."
  fi
done
exit $fail
