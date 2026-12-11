#!/usr/bin/env bash
# Applies the repository rulesets in .github/rulesets/*.json (ADR 0044,
# docs/compliance/policies/change-management.md).
#
#   scripts/github/apply-rulesets.sh [owner/repo]       # show what would change
#   APPLY=1 scripts/github/apply-rulesets.sh [owner/repo]
#
# Needs a token with repository administration rights (the owner's `gh auth`),
# so it is run by hand, never by CI. A ruleset is matched by its "name": an
# existing one is updated in place, a missing one is created. Rulesets on a
# private repository need a paid GitHub plan (UNVERIFIED); on a public one
# they are free.
set -euo pipefail

REPO="${1:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
DIR="$(cd "$(dirname "$0")/../../.github/rulesets" && pwd)"

existing=$(gh api "repos/$REPO/rulesets" --jq '[.[] | {id, name}]')

for file in "$DIR"/*.json; do
  name=$(jq -r .name "$file")
  id=$(jq -r --arg n "$name" '.[] | select(.name == $n) | .id' <<< "$existing")
  if [ -z "$id" ]; then
    echo "create: $name ($file)"
    [ "${APPLY:-}" = 1 ] && gh api -X POST "repos/$REPO/rulesets" --input "$file" > /dev/null
  else
    current=$(gh api "repos/$REPO/rulesets/$id" --jq '{name, target, enforcement, conditions, bypass_actors, rules}')
    if diff <(jq -S . <<< "$current") <(jq -S '{name, target, enforcement, conditions, bypass_actors, rules}' "$file") > /dev/null; then
      echo "unchanged: $name"
    else
      echo "update: $name (ruleset $id)"
      diff <(jq -S . <<< "$current") <(jq -S '{name, target, enforcement, conditions, bypass_actors, rules}' "$file") || true
      [ "${APPLY:-}" = 1 ] && gh api -X PUT "repos/$REPO/rulesets/$id" --input "$file" > /dev/null
    fi
  fi
done

[ "${APPLY:-}" = 1 ] || echo "Dry run. Set APPLY=1 to apply."
