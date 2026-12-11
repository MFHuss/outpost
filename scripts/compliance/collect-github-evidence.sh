#!/usr/bin/env bash
# Point-in-time evidence from GitHub (ADR 0044, docs/compliance/evidence.md).
#
#   GH_TOKEN=... scripts/compliance/collect-github-evidence.sh <owner/repo> <out-dir> [days]
#
# Collects repository settings, branch rules, environments and their
# reviewers, collaborators, CI and deploy history, merged pull requests with
# their reviews, and open Dependabot alerts for the last [days] (default 90).
# Some endpoints need an admin token (EVIDENCE_GITHUB_TOKEN in evidence.yml);
# with the default workflow token they are recorded as "not collected" rather
# than failing the run. checks.tsv gets one line per control check.
set -uo pipefail

REPO="${1:?usage: collect-github-evidence.sh <owner/repo> <out-dir> [days]}"
OUT="${2:?out-dir}"
DAYS="${3:-90}"
SINCE=$(date -u -d "-$DAYS days" +%Y-%m-%d)
mkdir -p "$OUT/github"
G="$OUT/github"
CHECKS="$OUT/checks.tsv"
touch "$CHECKS"

check() { printf 'github\t%s\t%s\t%s\n' "$1" "$2" "${3:-}" >> "$CHECKS"; }

# get <file> <api path> [jq filter]: saves the response, or records why not.
get() {
  local file="$1" path="$2" filter="${3:-.}"
  if gh api --paginate "$path" 2> "$G/$file.err" | jq -s "if length == 1 then .[0] else add end | $filter" > "$G/$file.json" 2>> "$G/$file.err"; then
    rm -f "$G/$file.err"
    return 0
  fi
  echo "not collected: $(head -c 300 "$G/$file.err")" > "$G/$file.missing"
  rm -f "$G/$file.json" "$G/$file.err"
  return 1
}

get repo "repos/$REPO" '{full_name, private, visibility, default_branch, allow_forking, delete_branch_on_merge,
  allow_auto_merge, allow_merge_commit, allow_squash_merge, allow_rebase_merge, security_and_analysis, archived}'
get branch-rules-main "repos/$REPO/rules/branches/main"
get rulesets "repos/$REPO/rulesets?includes_parents=true"
get branch-protection-main "repos/$REPO/branches/main/protection"
get environments "repos/$REPO/environments" '[.environments[]? | {name, protection_rules, deployment_branch_policy}]'
get collaborators "repos/$REPO/collaborators?affiliation=all&per_page=100" '[.[] | {login, role_name, permissions}]'
get deploy-keys "repos/$REPO/keys" '[.[] | {id, title, read_only, created_at, last_used}]'
get webhooks "repos/$REPO/hooks" '[.[] | {id, name, active, events, config: {url: (.config.url // "" | sub("\\?.*"; "?..."))}}]'
get actions-permissions "repos/$REPO/actions/permissions"
get workflow-permissions "repos/$REPO/actions/permissions/workflow"
get dependabot-alerts-open "repos/$REPO/dependabot/alerts?state=open&per_page=100" \
  '[.[] | {number, severity: .security_advisory.severity, package: .dependency.package.name, ghsa: .security_advisory.ghsa_id, created_at, url: .html_url}]'
# Paginated objects: flatten each page's workflow_runs before combining.
if gh api --paginate "repos/$REPO/actions/runs?branch=main&created=%3E%3D$SINCE&per_page=100" \
  --jq '.workflow_runs[] | {name, event, conclusion, head_sha, created_at, url: .html_url}' 2> /dev/null |
  jq -s '.' > "$G/workflow-runs.json"; then
  :
else
  echo "not collected" > "$G/workflow-runs.missing"
  rm -f "$G/workflow-runs.json"
fi

# Merged pull requests with who opened, reviewed and merged them.
if gh pr list --repo "$REPO" --state merged --limit 500 --search "merged:>=$SINCE" \
  --json number,title,author,mergedBy,mergedAt,reviewDecision,reviews,url \
  --jq '[.[] | {number, title, author: .author.login, merged_by: .mergedBy.login, merged_at: .mergedAt,
          review_decision: .reviewDecision, reviewers: ([.reviews[].author.login] | unique), url}]' > "$G/merged-prs.json" 2> /dev/null; then
  :
else
  echo "not collected" > "$G/merged-prs.missing"
  rm -f "$G/merged-prs.json"
fi

# Copies of the files that define the controls, as they were on this commit.
mkdir -p "$G/files"
for f in .github/CODEOWNERS .github/dependabot.yml .github/rulesets/*.json; do
  [ -f "$f" ] && cp "$f" "$G/files/$(echo "$f" | tr '/' '_')"
done
git rev-parse HEAD > "$G/files/commit.txt" 2> /dev/null || true

# ---------------------------------------------------------------------------
# Checks
# ---------------------------------------------------------------------------

if [ -f "$G/branch-rules-main.json" ]; then
  types=$(jq -r '[.[].type] | unique | join(",")' "$G/branch-rules-main.json")
  for t in pull_request required_status_checks non_fast_forward deletion; do
    if [[ ",$types," == *",$t,"* ]]; then check "main branch rule: $t" pass; else check "main branch rule: $t" FAIL "rules on main: $types"; fi
  done
else
  check "main branch rules readable" "not collected"
fi

if [ -f "$G/environments.json" ]; then
  for env in staging prod; do
    reviewers=$(jq --arg e "$env" '[.[] | select(.name == $e) | .protection_rules[]? | select(.type == "required_reviewers")] | length' "$G/environments.json")
    if [ "$reviewers" -gt 0 ]; then check "$env environment requires a reviewer" pass; else check "$env environment requires a reviewer" FAIL "no required_reviewers rule (or environment missing)"; fi
  done
else
  check "environments readable" "not collected"
fi

if [ -f "$G/dependabot-alerts-open.json" ]; then
  crit=$(jq '[.[] | select(.severity == "critical" or .severity == "high")] | length' "$G/dependabot-alerts-open.json")
  if [ "$crit" -eq 0 ]; then check "no open high or critical Dependabot alerts" pass; else check "no open high or critical Dependabot alerts" FAIL "$crit open"; fi
else
  check "Dependabot alerts readable" "not collected"
fi

if [ -f "$G/workflow-runs.json" ]; then
  failed_main=$(jq '[.[] | select(.name == "ci" and .event == "push" and .conclusion == "failure")] | length' "$G/workflow-runs.json")
  total_main=$(jq '[.[] | select(.name == "ci" and .event == "push")] | length' "$G/workflow-runs.json")
  check "ci runs on main in the last $DAYS days" info "$total_main runs, $failed_main failed"
fi

if [ -f "$G/merged-prs.json" ]; then
  n=$(jq 'length' "$G/merged-prs.json")
  self=$(jq '[.[] | select(.author == .merged_by)] | length' "$G/merged-prs.json")
  check "pull requests merged in the last $DAYS days" info "$n merged, $self merged by their author"
fi

echo "GitHub evidence written to $G"
