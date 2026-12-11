#!/usr/bin/env bash
# Database restore drill (ADR 0042, docs/compliance/policies/backup-and-restore.md).
#
# Restores an environment's database to its latest restorable time on a new,
# throwaway instance, checks the copy, records how long it took, and deletes
# it. The source instance is never touched. Run by
# .github/workflows/restore-drill.yml, or by hand with credentials that can
# assume the restore drill role:
#
#   scripts/compliance/restore-drill.sh staging
#
# Writes restore-drill.json and restore-drill.md to $OUT_DIR (default
# ./restore-drill-out). The report holds no ARNs or account IDs, because the
# Actions artifacts of a public repository are readable by anyone.
#
# What it does not do: connect to the copy and query it. The instance is in
# private subnets and the master password lives in Secrets Manager. The first
# drill of each quarter includes a manual data check (see the policy); a
# scripted one is ticket SOC-APP-10 in docs/compliance/gaps.md.
set -euo pipefail

ENVIRONMENT="${1:?usage: restore-drill.sh <dev|staging|prod>}"
case "$ENVIRONMENT" in dev | staging | prod) ;; *) echo "unknown environment: $ENVIRONMENT" >&2; exit 2 ;; esac

SOURCE="outpost-$ENVIRONMENT"
DRILL="$SOURCE-drill-$(date -u +%Y%m%d%H%M)"
OUT_DIR="${OUT_DIR:-restore-drill-out}"
MAX_WAIT_SECONDS="${MAX_WAIT_SECONDS:-7200}"
mkdir -p "$OUT_DIR"

log() { printf '%s %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }

src_json=$(aws rds describe-db-instances --db-instance-identifier "$SOURCE" --query 'DBInstances[0]' --output json)
subnet_group=$(jq -r '.DBSubnetGroup.DBSubnetGroupName' <<< "$src_json")
param_group=$(jq -r '.DBParameterGroups[0].DBParameterGroupName' <<< "$src_json")
instance_class=$(jq -r '.DBInstanceClass' <<< "$src_json")
sg_ids=$(jq -r '[.VpcSecurityGroups[].VpcSecurityGroupId] | join(" ")' <<< "$src_json")
src_kms=$(jq -r '.KmsKeyId // ""' <<< "$src_json")
src_retention=$(jq -r '.BackupRetentionPeriod' <<< "$src_json")
src_deletion_protection=$(jq -r '.DeletionProtection' <<< "$src_json")
latest_restorable=$(jq -r '.LatestRestorableTime' <<< "$src_json")

cleanup() {
  if aws rds describe-db-instances --db-instance-identifier "$DRILL" > /dev/null 2>&1; then
    log "Deleting drill instance $DRILL"
    aws rds delete-db-instance --db-instance-identifier "$DRILL" \
      --skip-final-snapshot --delete-automated-backups > /dev/null || log "WARNING: delete failed; remove $DRILL by hand"
  fi
}
trap cleanup EXIT

started_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
started=$(date +%s)
log "Restoring $SOURCE (latest restorable $latest_restorable) to $DRILL"
# shellcheck disable=SC2086 # sg_ids is a space-separated list on purpose
aws rds restore-db-instance-to-point-in-time \
  --source-db-instance-identifier "$SOURCE" \
  --target-db-instance-identifier "$DRILL" \
  --use-latest-restorable-time \
  --db-subnet-group-name "$subnet_group" \
  --db-parameter-group-name "$param_group" \
  --vpc-security-group-ids $sg_ids \
  --db-instance-class "$instance_class" \
  --no-multi-az \
  --no-publicly-accessible \
  --no-deletion-protection \
  --tags Key=Purpose,Value=restore-drill Key=Source,Value="$SOURCE" > /dev/null

# The built-in waiter gives up after 30 minutes; restores can take longer.
status=creating
while :; do
  status=$(aws rds describe-db-instances --db-instance-identifier "$DRILL" --query 'DBInstances[0].DBInstanceStatus' --output text 2> /dev/null || echo creating)
  [ "$status" = available ] && break
  if [ $(($(date +%s) - started)) -gt "$MAX_WAIT_SECONDS" ]; then
    log "Gave up waiting after $MAX_WAIT_SECONDS seconds (status: $status)"
    break
  fi
  sleep 30
done
finished=$(date +%s)
duration=$((finished - started))

drill_json=$(aws rds describe-db-instances --db-instance-identifier "$DRILL" --query 'DBInstances[0]' --output json 2> /dev/null || echo '{}')

check() { # name, pass(true/false)
  printf '{"check":"%s","pass":%s}' "$1" "$2"
}
checks=(
  "$(check 'restored instance is available' "$([ "$status" = available ] && echo true || echo false)")"
  "$(check 'storage is encrypted' "$(jq '.StorageEncrypted == true' <<< "$drill_json")")"
  "$(check 'encrypted with the same key as the source' "$(jq --arg k "$src_kms" '.KmsKeyId == $k and $k != ""' <<< "$drill_json")")"
  "$(check 'not publicly accessible' "$(jq '.PubliclyAccessible == false' <<< "$drill_json")")"
  "$(check 'engine is postgres' "$(jq '.Engine == "postgres"' <<< "$drill_json")")"
  "$(check 'source keeps at least 14 days of backups outside dev' "$([ "$ENVIRONMENT" = dev ] || [ "$src_retention" -ge 14 ] && echo true || echo false)")"
  "$(check 'source has deletion protection outside dev' "$([ "$ENVIRONMENT" = dev ] || [ "$src_deletion_protection" = true ] && echo true || echo false)")"
)

report=$(jq -n \
  --arg environment "$ENVIRONMENT" \
  --arg source "$SOURCE" \
  --arg drill "$DRILL" \
  --arg started_at "$started_at" \
  --arg restore_point "$latest_restorable" \
  --argjson restore_seconds "$duration" \
  --arg engine_version "$(jq -r '.EngineVersion // ""' <<< "$drill_json")" \
  --arg instance_class "$instance_class" \
  --argjson backup_retention_days "$src_retention" \
  --argjson checks "[$(IFS=,; echo "${checks[*]}")]" \
  --arg run_url "${GITHUB_SERVER_URL:-}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}" \
  '{environment:$environment, source:$source, drill_instance:$drill, started_at:$started_at,
    restore_point:$restore_point, restore_seconds:$restore_seconds, engine_version:$engine_version,
    instance_class:$instance_class, source_backup_retention_days:$backup_retention_days,
    checks:$checks, passed:([$checks[].pass] | all), run:$run_url}')
echo "$report" > "$OUT_DIR/restore-drill.json"

{
  echo "# Restore drill: $ENVIRONMENT, $started_at"
  echo
  echo "| Item | Value |"
  echo "| --- | --- |"
  echo "| Source | \`$SOURCE\` |"
  echo "| Drill instance (deleted afterwards) | \`$DRILL\` |"
  echo "| Restore point (latest restorable time) | $latest_restorable |"
  echo "| Time to available | $((duration / 60)) min $((duration % 60)) s |"
  echo "| Source backup retention | $src_retention days |"
  echo
  echo "| Check | Result |"
  echo "| --- | --- |"
  jq -r '.checks[] | "| \(.check) | \(if .pass then "pass" else "FAIL" end) |"' <<< "$report"
} > "$OUT_DIR/restore-drill.md"
cat "$OUT_DIR/restore-drill.md"

jq -e '.passed' <<< "$report" > /dev/null
