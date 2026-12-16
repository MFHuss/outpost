#!/usr/bin/env bash
# Last-resort delete of one restore drill copy, for the `if: always()` step of
# .github/workflows/restore-drill.yml. restore-drill.sh deletes its own copy on
# exit, but a cancelled job can be killed before that runs.
#
#   restore-drill-cleanup.sh <dev|staging|prod> <drill instance name>
#
# It deletes the one instance it is given, and only if the name is
# outpost-<env>-drill-run-<run id>-<attempt>, the name the workflow gives this
# run's copy. Anything else is refused, so it can never touch the real
# database. An instance that does not exist is fine (the normal case: the
# script already deleted it).
set -euo pipefail

ENVIRONMENT="${1:?usage: restore-drill-cleanup.sh <dev|staging|prod> <instance>}"
NAME="${2:?usage: restore-drill-cleanup.sh <dev|staging|prod> <instance>}"
case "$ENVIRONMENT" in dev | staging | prod) ;; *) echo "unknown environment: $ENVIRONMENT" >&2; exit 2 ;; esac

if [[ ! $NAME =~ ^outpost-$ENVIRONMENT-drill-run-[0-9]+-[0-9]+$ ]]; then
  echo "refusing to delete '$NAME': not a drill copy of this run" >&2
  exit 2
fi

if err=$(aws rds delete-db-instance --db-instance-identifier "$NAME" \
  --skip-final-snapshot --delete-automated-backups 2>&1 > /dev/null); then
  echo "Deleted leftover drill instance $NAME"
  exit 0
fi
# Only the error code is printed: the message can carry ARNs, and this log is public.
code=$(grep -o 'An error occurred ([A-Za-z]*)' <<< "$err" | head -1 || true)
if [[ $code == *DBInstanceNotFound* ]]; then
  echo "No leftover drill instance $NAME; nothing to delete"
  exit 0
fi
echo "::error::The drill instance $NAME was NOT deleted (${code:-unknown error}). It keeps costing money until it is: aws rds delete-db-instance --db-instance-identifier $NAME --skip-final-snapshot --delete-automated-backups" >&2
exit 1
