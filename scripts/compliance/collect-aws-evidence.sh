#!/usr/bin/env bash
# Point-in-time evidence from one AWS account (ADR 0044, docs/compliance/evidence.md).
#
#   scripts/compliance/collect-aws-evidence.sh <environment> <out-dir>
#
# Run with the read-only evidence role (AWS managed SecurityAudit policy) or
# any credentials that can read configuration. It reads configuration and
# metadata only: no secret values, no table data, no object contents. SNS
# endpoints are left out because an on-call URL can carry a key.
#
# Also runs the encryption-at-rest and retention checks the controls promise
# and writes one line per check to checks.tsv (pass, FAIL or info).
set -uo pipefail

ENVIRONMENT="${1:?usage: collect-aws-evidence.sh <environment> <out-dir>}"
OUT="${2:?out-dir}"
NAME="outpost-$ENVIRONMENT"
A="$OUT/aws-$ENVIRONMENT"
CHECKS="$OUT/checks.tsv"
mkdir -p "$A"
touch "$CHECKS"

check() { printf 'aws-%s\t%s\t%s\t%s\n' "$ENVIRONMENT" "$1" "$2" "${3:-}" >> "$CHECKS"; }
pass_if() { # name, condition (true/false), detail
  if [ "$2" = true ]; then check "$1" pass "${3:-}"; else check "$1" FAIL "${3:-}"; fi
}

# save <file> <aws args...>: saves JSON output, or records why not.
save() {
  local file="$1"
  shift
  if aws "$@" --output json > "$A/$file.json" 2> "$A/$file.err"; then
    rm -f "$A/$file.err"
    return 0
  fi
  echo "not collected: $(head -c 300 "$A/$file.err")" > "$A/$file.missing"
  rm -f "$A/$file.json" "$A/$file.err"
  return 1
}

save caller sts get-caller-identity
save iam-account-summary iam get-account-summary
save iam-password-policy iam get-account-password-policy
save iam-roles iam list-roles --query 'Roles[].{name:RoleName,created:CreateDate,last_used:RoleLastUsed.LastUsedDate,trust:AssumeRolePolicyDocument}'
save iam-users iam list-users --query 'Users[].{name:UserName,created:CreateDate,password_last_used:PasswordLastUsed}'
aws iam generate-credential-report > /dev/null 2>&1 && sleep 5
if aws iam get-credential-report --query Content --output text 2> /dev/null | base64 -d > "$A/iam-credential-report.csv"; then :; else rm -f "$A/iam-credential-report.csv"; fi
save sso-instances sso-admin list-instances

save cloudtrail-trails cloudtrail describe-trails
save guardduty-detectors guardduty list-detectors
save s3-account-public-access s3control get-public-access-block --account-id "$(jq -r .Account "$A/caller.json" 2> /dev/null)"
save ebs-default-encryption ec2 get-ebs-encryption-by-default
save rds-instances rds describe-db-instances --query 'DBInstances[].{id:DBInstanceIdentifier,engine:Engine,version:EngineVersion,encrypted:StorageEncrypted,kms:KmsKeyId,backup_days:BackupRetentionPeriod,deletion_protection:DeletionProtection,multi_az:MultiAZ,public:PubliclyAccessible,iam_auth:IAMDatabaseAuthenticationEnabled,latest_restorable:LatestRestorableTime,ca:CACertificateIdentifier}'
save rds-manual-snapshots rds describe-db-snapshots --snapshot-type manual --query 'DBSnapshots[].{id:DBSnapshotIdentifier,instance:DBInstanceIdentifier,created:SnapshotCreateTime,encrypted:Encrypted}'
save kms-aliases kms list-aliases
save log-groups logs describe-log-groups --query 'logGroups[].{name:logGroupName,retention_days:retentionInDays,kms:kmsKeyId,stored_bytes:storedBytes}'
save alarms cloudwatch describe-alarms --query 'MetricAlarms[].{name:AlarmName,state:StateValue,actions:AlarmActions,metric:MetricName,threshold:Threshold}'
save sns-subscriptions sns list-subscriptions --query 'Subscriptions[].{topic:TopicArn,protocol:Protocol,confirmed:SubscriptionArn}'
save event-rules events list-rules --query 'Rules[].{name:Name,state:State}'
save secrets secretsmanager list-secrets --query 'SecretList[].{name:Name,rotation:RotationEnabled,last_rotated:LastRotatedDate,last_changed:LastChangedDate}'
save ecr-repositories ecr describe-repositories --query 'repositories[].{name:repositoryName,tag_mutability:imageTagMutability,scan_on_push:imageScanningConfiguration.scanOnPush,encryption:encryptionConfiguration}'
save waf-web-acls wafv2 list-web-acls --scope REGIONAL
save security-groups ec2 describe-security-groups --query 'SecurityGroups[].{id:GroupId,name:GroupName,ingress:IpPermissions}'
save cognito-pools cognito-idp list-user-pools --max-results 20

# ---------------------------------------------------------------------------
# Per-resource detail and checks
# ---------------------------------------------------------------------------

# CloudTrail: logging on, multi-region, log file validation.
for trail in $(jq -r '.trailList[]?.Name' "$A/cloudtrail-trails.json" 2> /dev/null); do
  save "cloudtrail-status-$trail" cloudtrail get-trail-status --name "$trail"
  pass_if "CloudTrail $trail is logging" "$(jq '.IsLogging' "$A/cloudtrail-status-$trail.json" 2> /dev/null || echo false)"
  pass_if "CloudTrail $trail validates log files" "$(jq --arg t "$trail" '[.trailList[] | select(.Name == $t)][0].LogFileValidationEnabled' "$A/cloudtrail-trails.json")"
  pass_if "CloudTrail $trail is multi-region" "$(jq --arg t "$trail" '[.trailList[] | select(.Name == $t)][0].IsMultiRegionTrail' "$A/cloudtrail-trails.json")"
done
[ -n "$(jq -r '.trailList[]?.Name' "$A/cloudtrail-trails.json" 2> /dev/null)" ] || check "a CloudTrail trail exists" FAIL

pass_if "GuardDuty detector exists" "$(jq '(.DetectorIds // []) | length > 0' "$A/guardduty-detectors.json" 2> /dev/null || echo false)"
pass_if "S3 account-level public access block" "$(jq '.PublicAccessBlockConfiguration | .BlockPublicAcls and .BlockPublicPolicy and .IgnorePublicAcls and .RestrictPublicBuckets' "$A/s3-account-public-access.json" 2> /dev/null || echo false)"
pass_if "EBS encryption by default" "$(jq '.EbsEncryptionByDefault' "$A/ebs-default-encryption.json" 2> /dev/null || echo false)"

# RDS: encryption, backups, deletion protection, not public.
if [ -f "$A/rds-instances.json" ]; then
  for id in $(jq -r '.[] | select(.id | test("-drill-") | not) | .id' "$A/rds-instances.json"); do
    row=$(jq --arg id "$id" '.[] | select(.id == $id)' "$A/rds-instances.json")
    pass_if "RDS $id storage encrypted" "$(jq '.encrypted' <<< "$row")"
    pass_if "RDS $id not publicly accessible" "$(jq '.public == false' <<< "$row")"
    if [ "$ENVIRONMENT" = dev ]; then
      check "RDS $id backup retention" info "$(jq '.backup_days' <<< "$row") days"
    else
      pass_if "RDS $id keeps 14 or more days of backups" "$(jq '.backup_days >= 14' <<< "$row")" "$(jq '.backup_days' <<< "$row") days"
      pass_if "RDS $id deletion protection" "$(jq '.deletion_protection' <<< "$row")"
    fi
  done
fi

# S3: default encryption, public access block, versioning, object lock.
mkdir -p "$A/s3"
for b in $(aws s3api list-buckets --query 'Buckets[].Name' --output text 2> /dev/null | tr '\t' '\n' | grep -E "^(outpost-|$NAME)" || true); do
  enc=$(aws s3api get-bucket-encryption --bucket "$b" --output json 2> /dev/null || echo '{}')
  pab=$(aws s3api get-public-access-block --bucket "$b" --output json 2> /dev/null || echo '{}')
  ver=$(aws s3api get-bucket-versioning --bucket "$b" --output json 2> /dev/null || echo '{}')
  lock=$(aws s3api get-object-lock-configuration --bucket "$b" --output json 2> /dev/null || echo '{}')
  jq -n --arg b "$b" --argjson enc "$enc" --argjson pab "$pab" --argjson ver "$ver" --argjson lock "$lock" \
    '{bucket:$b, encryption:$enc, public_access_block:$pab, versioning:$ver, object_lock:$lock}' > "$A/s3/$b.json"
  pass_if "S3 $b default encryption" "$(jq '(.ServerSideEncryptionConfiguration.Rules // []) | length > 0' <<< "$enc")"
  pass_if "S3 $b blocks public access" "$(jq '.PublicAccessBlockConfiguration // {} | .BlockPublicAcls and .BlockPublicPolicy and .IgnorePublicAcls and .RestrictPublicBuckets' <<< "$pab")"
  if [[ "$b" == *-trail-* ]]; then
    pass_if "S3 $b (CloudTrail) has Object Lock" "$(jq '.ObjectLockConfiguration.ObjectLockEnabled == "Enabled"' <<< "$lock")"
  fi
done

# KMS: rotation on every customer managed key.
mkdir -p "$A/kms"
for key in $(aws kms list-keys --query 'Keys[].KeyId' --output text 2> /dev/null | tr '\t' '\n'); do
  meta=$(aws kms describe-key --key-id "$key" --query KeyMetadata --output json 2> /dev/null || echo '{}')
  [ "$(jq -r '.KeyManager' <<< "$meta")" = CUSTOMER ] || continue
  [ "$(jq -r '.KeyState' <<< "$meta")" = Enabled ] || continue
  rot=$(aws kms get-key-rotation-status --key-id "$key" --query KeyRotationEnabled --output text 2> /dev/null || echo False)
  jq -n --argjson meta "$meta" --arg rot "$rot" '{key: $meta.KeyId, description: $meta.Description, created: $meta.CreationDate, rotation: ($rot == "True")}' > "$A/kms/$key.json"
  pass_if "KMS key '$(jq -r '.Description' <<< "$meta")' rotates" "$([ "$rot" = True ] && echo true || echo false)"
done

# Log groups: every outpost log group has a retention period.
if [ -f "$A/log-groups.json" ]; then
  unset_retention=$(jq '[.[] | select(.retention_days == null)] | length' "$A/log-groups.json")
  pass_if "every log group has a retention period" "$([ "$unset_retention" -eq 0 ] && echo true || echo false)" "$unset_retention without one"
fi

# Alarms: each one notifies someone.
if [ -f "$A/alarms.json" ]; then
  silent=$(jq '[.[] | select((.actions // []) | length == 0)] | length' "$A/alarms.json")
  pass_if "every alarm has an action" "$([ "$silent" -eq 0 ] && echo true || echo false)" "$silent without one"
  check "alarms in ALARM state" info "$(jq '[.[] | select(.state == "ALARM")] | length' "$A/alarms.json")"
fi

echo "AWS evidence for $ENVIRONMENT written to $A"
