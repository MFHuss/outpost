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
# Data check (SOC-APP-10): once the copy is available, the script runs the
# environment's migrate task definition once on ECS with DB_HOST pointed at
# the copy and the command `node dist/cli/restore-check.js`. That task can
# reach the database and gets the master credentials from Secrets Manager at
# start, so the drill role itself never reads the secret. The script reads
# only the check's RESTORE_CHECK line (schema version, how many tables were
# readable) and adds it to the report. Row counts are written to the task's
# CloudWatch log as RESTORE_CHECK_COUNTS and never into the report, which is
# public. DATA_CHECK=false skips the check (for example from a laptop without
# ECS access); the report then shows it as not run, which fails the drill.
#
# Time: the workflow's credentials last CREDENTIAL_SECONDS (7200, the role's
# maximum). The restore wait, the data check and the delete must all finish
# inside that, or the delete would run with expired credentials and leave the
# copy behind. So MAX_WAIT_SECONDS (default 5400) + DATA_CHECK_SECONDS (900) +
# a reserve of 600 s must fit, and the script refuses to start otherwise.
# A delete that fails is an error: the run fails and says what to delete.
set -euo pipefail

ENVIRONMENT="${1:?usage: restore-drill.sh <dev|staging|prod>}"
case "$ENVIRONMENT" in dev | staging | prod) ;; *) echo "unknown environment: $ENVIRONMENT" >&2; exit 2 ;; esac

SOURCE="outpost-$ENVIRONMENT"
# DRILL_INSTANCE lets the workflow name the copy after its run, so a cleanup
# step can delete exactly that copy if the job is cancelled before this
# script's own delete runs. By default the name carries the start time.
DRILL="${DRILL_INSTANCE:-$SOURCE-drill-$(date -u +%Y%m%d%H%M)}"
if [[ ! $DRILL =~ ^$SOURCE-drill-[a-z0-9-]+$ ]] || [ ${#DRILL} -gt 63 ]; then
  echo "DRILL_INSTANCE must look like $SOURCE-drill-<letters, digits, hyphens> (63 characters at most): $DRILL" >&2
  exit 2
fi
OUT_DIR="${OUT_DIR:-restore-drill-out}"
CREDENTIAL_SECONDS="${CREDENTIAL_SECONDS:-7200}"
MAX_WAIT_SECONDS="${MAX_WAIT_SECONDS:-5400}"
DATA_CHECK_SECONDS="${DATA_CHECK_SECONDS:-900}"
RESERVE_SECONDS=600 # describe calls, polling overshoot, log fetch and the delete
DATA_CHECK="${DATA_CHECK:-true}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$OUT_DIR"

log() { printf '%s %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }

if [ $((MAX_WAIT_SECONDS + DATA_CHECK_SECONDS + RESERVE_SECONDS)) -gt "$CREDENTIAL_SECONDS" ]; then
  echo "::error::MAX_WAIT_SECONDS ($MAX_WAIT_SECONDS) + DATA_CHECK_SECONDS ($DATA_CHECK_SECONDS) + $RESERVE_SECONDS s must fit in CREDENTIAL_SECONDS ($CREDENTIAL_SECONDS), or the copy could outlive the credentials that delete it." >&2
  exit 2
fi

src_json=$(aws rds describe-db-instances --db-instance-identifier "$SOURCE" --query 'DBInstances[0]' --output json)
subnet_group=$(jq -r '.DBSubnetGroup.DBSubnetGroupName' <<< "$src_json")
param_group=$(jq -r '.DBParameterGroups[0].DBParameterGroupName' <<< "$src_json")
instance_class=$(jq -r '.DBInstanceClass' <<< "$src_json")
sg_ids=$(jq -r '[.VpcSecurityGroups[].VpcSecurityGroupId] | join(" ")' <<< "$src_json")
src_kms=$(jq -r '.KmsKeyId // ""' <<< "$src_json")
src_retention=$(jq -r '.BackupRetentionPeriod' <<< "$src_json")
src_deletion_protection=$(jq -r '.DeletionProtection' <<< "$src_json")
latest_restorable=$(jq -r '.LatestRestorableTime' <<< "$src_json")

# Deletes the copy on every exit once a restore was asked for. "Not found" is
# fine (the restore never started); any other failure fails the run, whatever
# the drill's result, and says what to delete. Only the AWS error code is
# printed: the full message can carry ARNs, and this log is public.
restore_requested=false
cleanup() {
  local rc=$? err code
  [ "$restore_requested" = true ] || exit "$rc"
  log "Deleting drill instance $DRILL"
  if err=$(aws rds delete-db-instance --db-instance-identifier "$DRILL" \
    --skip-final-snapshot --delete-automated-backups 2>&1 > /dev/null); then
    exit "$rc"
  fi
  code=$(grep -o 'An error occurred ([A-Za-z]*)' <<< "$err" | head -1 || true)
  if [[ $code == *DBInstanceNotFound* ]]; then
    log "Drill instance $DRILL does not exist; nothing to delete"
    exit "$rc"
  fi
  echo "::error::The drill instance $DRILL was NOT deleted (${code:-unknown error}). It keeps costing money until it is: aws rds delete-db-instance --db-instance-identifier $DRILL --skip-final-snapshot --delete-automated-backups" >&2
  exit 1
}
trap cleanup EXIT

started_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
started=$(date +%s)
log "Restoring $SOURCE (latest restorable $latest_restorable) to $DRILL"
restore_requested=true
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

# Runs restore-check against the copy as a one-off ECS task (names follow
# infra/modules/environment: cluster outpost-<env>, task family
# outpost-<env>-migrate, container app, log group /ecs/outpost-<env>-migrate;
# the network settings are the worker service's, which the migrate task uses
# too). Prints the check's JSON, or nothing when it could not run.
data_check() {
  local host network task_json out stream line
  host=$(jq -r '.Endpoint.Address // empty' <<< "$drill_json")
  [ -n "$host" ] || { log "Data check: the copy has no endpoint"; return 0; }
  network=$(aws ecs describe-services --cluster "$SOURCE" --services "$SOURCE-worker" \
    --query 'services[0].networkConfiguration.awsvpcConfiguration' --output json) || return 0
  task_json=$(jq -c --arg cluster "$SOURCE" '{cluster: $cluster,
      task_definition_family: ($cluster + "-migrate"), container_name: "app",
      log_group_name: ("/ecs/" + $cluster + "-migrate"),
      subnet_ids: .subnets, security_group_ids: .securityGroups,
      assign_public_ip: (.assignPublicIp == "ENABLED")}' <<< "$network")
  log "Data check: running restore-check against $DRILL"
  # The task log is not printed (public repository); only the RESTORE_CHECK line is read.
  out=$(TIMEOUT_SECONDS="$DATA_CHECK_SECONDS" PRINT_TASK_LOGS=false bash "$SCRIPT_DIR/../deploy/run-one-off-task.sh" \
    "$task_json" DB_HOST="$host" -- node dist/cli/restore-check.js 2>&1) || log "Data check: the task did not pass"
  stream=$(sed -n 's/^Logs: CloudWatch log group .*, stream //p' <<< "$out" | tail -1)
  [ -n "$stream" ] || { log "Data check: the task did not start"; return 0; }
  line=$(aws logs get-log-events --log-group-name "/ecs/$SOURCE-migrate" --log-stream-name "$stream" \
    --start-from-head --output json | jq -r '[.events[].message | select(startswith("RESTORE_CHECK "))] | last // empty')
  [ -n "$line" ] && jq -c . <<< "${line#RESTORE_CHECK }"
}

data_json='null'
if [ "$DATA_CHECK" = true ] && [ "$status" = available ]; then
  data_json=$(data_check || true)
  [ -n "$data_json" ] || data_json='null'
fi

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
  "$(check 'data check ran (restore-check)' "$(jq '. != null' <<< "$data_json")")"
  "$(check 'schema matches the latest migration' "$(jq '.schemaMatches == true' <<< "$data_json")")"
  "$(check 'main tables are readable' "$(jq '.tablesChecked > 0 and .tablesReadable == .tablesChecked' <<< "$data_json")")"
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
  --argjson data "$(jq -c 'if . == null then null else {expectedMigration, appliedMigration, unfinishedMigrations, schemaMatches, tablesChecked, tablesReadable} end' <<< "$data_json")" \
  --arg run_url "${GITHUB_SERVER_URL:-}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}" \
  '{environment:$environment, source:$source, drill_instance:$drill, started_at:$started_at,
    restore_point:$restore_point, restore_seconds:$restore_seconds, engine_version:$engine_version,
    instance_class:$instance_class, source_backup_retention_days:$backup_retention_days,
    checks:$checks, data_check:$data, passed:([$checks[].pass] | all), run:$run_url}')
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
  if [ "$data_json" != null ]; then
    echo
    echo "Schema: \`$(jq -r '.appliedMigration // "none"' <<< "$data_json")\` (expected \`$(jq -r '.expectedMigration // "none"' <<< "$data_json")\`)."
    echo "Main tables readable: $(jq -r '"\(.tablesReadable) of \(.tablesChecked)"' <<< "$data_json"). Row counts are in the restore-check task's CloudWatch log, not here (this report is public)."
  fi
} > "$OUT_DIR/restore-drill.md"
cat "$OUT_DIR/restore-drill.md"

jq -e '.passed' <<< "$report" > /dev/null
