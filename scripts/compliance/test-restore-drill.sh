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
    if [[ " $* " == *" --query "* && " $* " == *"DBInstanceStatus"* ]]; then echo available; exit 0; fi
    if [[ " $* " == *"-drill-"* && -f "$FAKE_AWS_LOG.deleted" ]]; then exit 1; fi
    if [[ " $* " == *"-drill-"* ]]; then
      echo '{"DBInstanceStatus":"available","StorageEncrypted":true,"KmsKeyId":"k1","PubliclyAccessible":false,"Engine":"postgres","EngineVersion":"17.4","Endpoint":{"Address":"drill.example.internal"}}'
    else
      echo '{"DBSubnetGroup":{"DBSubnetGroupName":"sg"},"DBParameterGroups":[{"DBParameterGroupName":"pg"}],"DBInstanceClass":"db.t4g.micro","VpcSecurityGroups":[{"VpcSecurityGroupId":"sg-1"}],"KmsKeyId":"k1","BackupRetentionPeriod":14,"DeletionProtection":true,"LatestRestorableTime":"2026-12-16T06:00:00Z"}'
    fi ;;
  "rds restore-db-instance-to-point-in-time") echo '{}' ;;
  "rds delete-db-instance")
    if [[ -n ${FAKE_DELETE_FAILS:-} ]]; then
      echo "An error occurred (InvalidDBInstanceState) when calling the DeleteDBInstance operation: arn:aws:rds:ca-west-1:000000000000:db:x" >&2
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
echo "restore-drill.sh dry run: ok"
