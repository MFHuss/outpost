#!/usr/bin/env bash
# Runs the environment's one-off task definition (the migrate family) once on
# ECS Fargate, waits for it to stop and exits with the container's exit code.
# The deploy workflow uses it for database migrations and the reference-data
# seed; it also works from a laptop with the same AWS credentials.
#
# Usage:
#   run-one-off-task.sh TASK_JSON [NAME=VALUE ...] [-- COMMAND [ARGS ...]]
#
#   TASK_JSON   the `migrate_task` Terraform output, for example
#               "$(terraform -chdir=infra/envs/dev output -json migrate_task)"
#   NAME=VALUE  extra container environment variables (no newlines in values)
#   -- COMMAND  replaces the container command (default: the task definition's,
#               which runs the migrations)
#
# Environment:
#   TIMEOUT_SECONDS  how long to wait for the task to stop (default 1800)
#   PRINT_TASK_LOGS  "true" prints the container log here. Off by default
#                    because Actions logs of a public repository are public.
#
# Needs the AWS CLI v2 and jq. Region and credentials come from the usual AWS
# environment variables or profile.
set -euo pipefail

usage() {
  sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

[[ $# -ge 1 ]] || usage
task_json=$1
shift

env_pairs=()
command=()
while [[ $# -gt 0 ]]; do
  if [[ $1 == "--" ]]; then
    shift
    command=("$@")
    break
  fi
  [[ $1 == *=* ]] || { echo "Expected NAME=VALUE or --, got: $1" >&2; exit 2; }
  env_pairs+=("$1")
  shift
done

timeout_seconds=${TIMEOUT_SECONDS:-1800}

field() { jq -er "$1" <<<"$task_json"; }
cluster=$(field .cluster)
family=$(field .task_definition_family)
container=$(field .container_name)
log_group=$(field .log_group_name)
network=$(jq -c '{awsvpcConfiguration: {
    subnets: .subnet_ids,
    securityGroups: .security_group_ids,
    assignPublicIp: (if .assign_public_ip then "ENABLED" else "DISABLED" end)}}' <<<"$task_json")

# "${arr[@]+...}" keeps `set -u` happy with empty arrays on older bash.
env_json=$(printf '%s\n' "${env_pairs[@]+"${env_pairs[@]}"}" |
  jq -Rn '[inputs | select(length > 0) | capture("^(?<name>[^=]+)=(?<value>.*)$")]')
command_json=$(printf '%s\n' "${command[@]+"${command[@]}"}" |
  jq -Rn '[inputs | select(length > 0)]')
overrides=$(jq -cn --arg name "$container" --argjson env "$env_json" --argjson cmd "$command_json" '
  {containerOverrides: [
    {name: $name}
    + (if ($env | length) > 0 then {environment: $env} else {} end)
    + (if ($cmd | length) > 0 then {command: $cmd} else {} end)
  ]}')

echo "Starting one-off task: family=$family cluster=$cluster command=$(jq -c . <<<"$command_json")"
result=$(aws ecs run-task \
  --cluster "$cluster" \
  --task-definition "$family" \
  --launch-type FARGATE \
  --count 1 \
  --started-by github-actions \
  --network-configuration "$network" \
  --overrides "$overrides" \
  --output json)

task_arn=$(jq -r '.tasks[0].taskArn // empty' <<<"$result")
if [[ -z $task_arn ]]; then
  echo "::error::ECS did not start the task: $(jq -c '.failures' <<<"$result")"
  exit 1
fi
task_id=${task_arn##*/}
echo "Task $task_id started; waiting for it to stop (timeout ${timeout_seconds}s)."

# A polling loop rather than `aws ecs wait tasks-stopped`, whose fixed attempt
# limit is shorter than a slow migration may need.
deadline=$((SECONDS + timeout_seconds))
while :; do
  status=$(aws ecs describe-tasks --cluster "$cluster" --tasks "$task_arn" \
    --query 'tasks[0].lastStatus' --output text)
  [[ $status == "STOPPED" ]] && break
  if ((SECONDS > deadline)); then
    echo "::error::Task $task_id still $status after ${timeout_seconds}s; stopping it."
    aws ecs stop-task --cluster "$cluster" --task "$task_arn" --reason "deploy timeout" >/dev/null
    exit 1
  fi
  sleep 10
done

described=$(aws ecs describe-tasks --cluster "$cluster" --tasks "$task_arn" --output json)
exit_code=$(jq -r --arg name "$container" \
  '.tasks[0].containers[] | select(.name == $name) | .exitCode // empty' <<<"$described")
stopped_reason=$(jq -r '.tasks[0].stoppedReason // ""' <<<"$described")

# awslogs stream name: <stream prefix>/<container name>/<task id>; the module
# sets the prefix to the container name.
log_stream="$container/$container/$task_id"
echo "Logs: CloudWatch log group $log_group, stream $log_stream"
if [[ ${PRINT_TASK_LOGS:-false} == "true" ]]; then
  aws logs get-log-events --log-group-name "$log_group" --log-stream-name "$log_stream" \
    --start-from-head --output json | jq -r '.events[].message' || true
fi

if [[ -z $exit_code ]]; then
  echo "::error::Container $container never ran to completion: $stopped_reason"
  exit 1
fi
if [[ $exit_code != "0" ]]; then
  echo "::error::Task $task_id failed with exit code $exit_code ($stopped_reason)"
  exit "$exit_code"
fi
echo "Task $task_id finished with exit code 0."
