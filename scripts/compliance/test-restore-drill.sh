#!/usr/bin/env bash
# Dry run of restore-drill.sh against a fake `aws` command, so the report and
# the data check plumbing (SOC-APP-10) are tested without an AWS account.
# Run by the "Compliance scripts" job in .github/workflows/security.yml:
#
#   bash scripts/compliance/test-restore-drill.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin"

cat > "$work/bin/aws" << 'FAKE'
#!/usr/bin/env bash
# Answers only the calls restore-drill.sh and run-one-off-task.sh make.
echo "$*" >> "$FAKE_AWS_LOG"
case "$1 $2" in
  "rds describe-db-instances")
    if [[ " $* " == *" --query "* && " $* " == *"DBInstanceStatus"* ]]; then
      if [[ ${FAKE_STATUS:-} == gone ]]; then
        echo "An error occurred (DBInstanceNotFound) when calling the DescribeDBInstances operation: not found" >&2
        exit 254
      fi
      echo "${FAKE_STATUS:-available}"; exit 0
    fi
    if [[ " $* " == *"-drill-"* && -f "$FAKE_AWS_LOG.deleted" ]]; then exit 1; fi
    if [[ " $* " == *"-drill-"* ]]; then
      echo '{"DBInstanceStatus":"available","StorageEncrypted":true,"KmsKeyId":"k1","PubliclyAccessible":false,"Engine":"postgres","EngineVersion":"17.4","Endpoint":{"Address":"drill.example.internal"}}'
    else
      echo '{"DBSubnetGroup":{"DBSubnetGroupName":"sg"},"DBParameterGroups":[{"DBParameterGroupName":"pg"}],"DBInstanceClass":"db.t4g.micro","VpcSecurityGroups":[{"VpcSecurityGroupId":"sg-1"}],"KmsKeyId":"k1","BackupRetentionPeriod":14,"DeletionProtection":true,"LatestRestorableTime":"2026-12-16T06:00:00Z"}'
    fi ;;
  "rds restore-db-instance-to-point-in-time") echo '{}' ;;
  "rds delete-db-instance")
    # FAKE_DELETE_OK_AFTER=N: refuse the first N deletes (a copy still being created).
    if [[ -n ${FAKE_DELETE_OK_AFTER:-} ]]; then
      echo x >> "$FAKE_AWS_LOG.delcalls"
      if [ "$(wc -l < "$FAKE_AWS_LOG.delcalls")" -le "$FAKE_DELETE_OK_AFTER" ]; then
        echo "An error occurred (InvalidDBInstanceState) when calling the DeleteDBInstance operation: not available" >&2
        exit 254
      fi
      echo '{}'; exit 0
    fi
    if [[ -n ${FAKE_DELETE_FAILS:-} ]]; then
      echo "An error occurred (InvalidDBInstanceState) when calling the DeleteDBInstance operation: arn:aws:rds:ca-west-1:000000000000:db:x" >&2
      exit 254
    fi
    if [[ -n ${FAKE_DELETE_NOTFOUND:-} ]]; then
      echo "An error occurred (DBInstanceNotFound) when calling the DeleteDBInstance operation: not found" >&2
      exit 254
    fi
    touch "$FAKE_AWS_LOG.deleted"; echo '{}' ;;
  "ecs describe-services")
    echo '{"subnets":["subnet-1"],"securityGroups":["sg-worker"],"assignPublicIp":"ENABLED"}' ;;
  "ecs run-task") echo '{"tasks":[{"taskArn":"arn:aws:ecs:ca-west-1:000000000000:task/c/t123"}]}' ;;
  "ecs describe-tasks")
    if [[ " $* " == *" --query "* ]]; then echo STOPPED; exit 0; fi
    echo '{"tasks":[{"containers":[{"name":"app","exitCode":0}],"stoppedReason":"Essential container in task exited"}]}' ;;
  "logs get-log-events")
    printf '%s' '{"events":[{"message":"starting"},{"message":"RESTORE_CHECK_COUNTS {\"users\":4321,\"events\":2}"},{"message":"RESTORE_CHECK {\"expectedMigration\":\"20261212130000_x\",\"appliedMigration\":\"20261212130000_x\",\"unfinishedMigrations\":0,\"schemaMatches\":true,\"tablesChecked\":13,\"tablesReadable\":13,\"passed\":true}"}]}' ;;
  *) echo "fake aws: unexpected call: $*" >&2; exit 1 ;;
esac
FAKE
chmod +x "$work/bin/aws"

export PATH="$work/bin:$PATH" FAKE_AWS_LOG="$work/aws.log"
OUT_DIR="$work/out" bash "$here/restore-drill.sh" staging > /dev/null

report="$work/out/restore-drill.json"
jq -e '.passed == true' "$report" > /dev/null || { echo "drill did not pass"; jq . "$report"; exit 1; }
jq -e '.data_check.schemaMatches and .data_check.tablesReadable == 13' "$report" > /dev/null || {
  echo "data check summary missing"
  exit 1
}
# The report is public: no row counts, in the JSON or the Markdown.
if grep -q '4321' "$report" "$work/out/restore-drill.md" || jq -e '.data_check | has("counts")' "$report" > /dev/null; then
  echo "row counts leaked into the public report"
  exit 1
fi
grep -q 'Main tables readable: 13 of 13' "$work/out/restore-drill.md" || { echo "readable tables not reported"; exit 1; }
grep -q 'DB_HOST' "$work/aws.log" || { echo "DB_HOST was not overridden"; exit 1; }
grep -q 'outpost-staging-migrate' "$work/aws.log" || { echo "not the migrate task"; exit 1; }
grep -q 'delete-db-instance' "$work/aws.log" || { echo "the copy was not deleted"; exit 1; }

# Without the data check the drill must not pass.
rm -f "$FAKE_AWS_LOG.deleted"
DATA_CHECK=false OUT_DIR="$work/out2" bash "$here/restore-drill.sh" staging > /dev/null 2>&1 && {
  echo "drill passed without a data check"
  exit 1
}

# A delete that fails fails the run, loudly, even when every check passed,
# and prints the error code but not the message (which can carry ARNs).
rm -f "$FAKE_AWS_LOG.deleted"
if FAKE_DELETE_FAILS=1 OUT_DIR="$work/out3" bash "$here/restore-drill.sh" staging > /dev/null 2> "$work/err3"; then
  echo "drill passed although the copy was not deleted"
  exit 1
fi
grep -q '::error::The drill instance .* was NOT deleted (An error occurred (InvalidDBInstanceState))' "$work/err3" || {
  echo "the failed delete was not reported"
  cat "$work/err3"
  exit 1
}
if grep -q '000000000000' "$work/err3"; then
  echo "the delete error leaked an ARN"
  exit 1
fi

# Waits that could outlive the credentials are refused before anything starts.
calls_before=$(wc -l < "$work/aws.log")
if MAX_WAIT_SECONDS=7200 OUT_DIR="$work/out4" bash "$here/restore-drill.sh" staging > /dev/null 2>&1; then
  echo "a wait longer than the credentials was accepted"
  exit 1
fi
if [ "$(wc -l < "$work/aws.log")" != "$calls_before" ]; then
  echo "AWS was called despite the refused wait"
  exit 1
fi
# The workflow names the copy after its run (DRILL_INSTANCE); the script uses
# that name and refuses any name that is not a drill copy of this environment.
rm -f "$FAKE_AWS_LOG.deleted"
: > "$FAKE_AWS_LOG"
DRILL_INSTANCE=outpost-staging-drill-run-123-1 OUT_DIR="$work/out5" bash "$here/restore-drill.sh" staging > /dev/null
grep -q 'target-db-instance-identifier outpost-staging-drill-run-123-1' "$work/aws.log" || { echo "DRILL_INSTANCE was not used"; exit 1; }
grep -q 'delete-db-instance --db-instance-identifier outpost-staging-drill-run-123-1' "$work/aws.log" || { echo "the named copy was not deleted"; exit 1; }
: > "$FAKE_AWS_LOG"
for bad in outpost-staging outpost-prod-drill-run-1-1 outpost-staging-drill-; do
  if DRILL_INSTANCE=$bad OUT_DIR="$work/out6" bash "$here/restore-drill.sh" staging > /dev/null 2>&1; then
    echo "restore-drill.sh accepted DRILL_INSTANCE=$bad"
    exit 1
  fi
done
if grep -q 'restore-db-instance\|delete-db-instance' "$work/aws.log"; then
  echo "AWS was changed despite a refused DRILL_INSTANCE"
  exit 1
fi

# The cleanup step of the workflow deletes this run's copy and nothing else.
cleanup="$here/restore-drill-cleanup.sh"
: > "$FAKE_AWS_LOG"
bash "$cleanup" staging outpost-staging-drill-run-123-1 > /dev/null
grep -q 'delete-db-instance --db-instance-identifier outpost-staging-drill-run-123-1 ' "$work/aws.log" || { echo "cleanup did not delete the copy"; exit 1; }
FAKE_DELETE_NOTFOUND=1 bash "$cleanup" staging outpost-staging-drill-run-123-1 > /dev/null || { echo "cleanup failed when the copy was already gone"; exit 1; }
export CLEANUP_POLL_SECONDS=0 CLEANUP_WAIT_SECONDS=1
# The copy is already being deleted (the drill script just asked): success.
FAKE_DELETE_FAILS=1 FAKE_STATUS=deleting bash "$cleanup" staging outpost-staging-drill-run-123-1 > /dev/null || { echo "cleanup failed on a copy that is deleting"; exit 1; }
FAKE_DELETE_FAILS=1 FAKE_STATUS=gone bash "$cleanup" staging outpost-staging-drill-run-123-1 > /dev/null || { echo "cleanup failed on a copy that is gone"; exit 1; }
# Still being created, then deletable: retried until the delete is accepted.
# The deadline must not be what ends this case: bash's SECONDS counts whole
# seconds, so a 1 s deadline can pass after one or two attempts on a slow
# runner (the flaky failure of 2026-12-16). The script stops at the accepted
# delete, so the long deadline costs nothing.
rm -f "$FAKE_AWS_LOG.delcalls"
CLEANUP_WAIT_SECONDS=60 FAKE_DELETE_OK_AFTER=2 FAKE_STATUS=creating bash "$cleanup" staging outpost-staging-drill-run-123-1 > /dev/null || { echo "cleanup gave up on a copy that became deletable"; exit 1; }
[ "$(wc -l < "$FAKE_AWS_LOG.delcalls")" -ge 3 ] || { echo "cleanup did not retry"; exit 1; }
# Never deletable: fails with the message.
if FAKE_DELETE_FAILS=1 FAKE_STATUS=creating bash "$cleanup" staging outpost-staging-drill-run-123-1 > /dev/null 2> "$work/err7"; then
  echo "cleanup passed although the delete failed"
  exit 1
fi
grep -q 'was NOT deleted (An error occurred (InvalidDBInstanceState))' "$work/err7" || { echo "cleanup did not report the failed delete"; exit 1; }
if grep -q '000000000000' "$work/err7"; then
  echo "the cleanup error leaked an ARN"
  exit 1
fi
: > "$FAKE_AWS_LOG"
for bad in outpost-staging outpost-staging-drill-1 outpost-staging-drill-run-1-1-x outpost-prod-drill-run-1-1 outpost-staging-drill-run-1 'outpost-staging-drill-run-1-1;x' ''; do
  if bash "$cleanup" staging "$bad" > /dev/null 2>&1; then
    echo "cleanup accepted '$bad'"
    exit 1
  fi
done
if [ -s "$work/aws.log" ]; then
  echo "cleanup called AWS for a refused name"
  exit 1
fi
echo "restore-drill.sh dry run: ok"
