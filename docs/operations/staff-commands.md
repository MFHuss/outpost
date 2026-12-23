# Staff commands on AWS

*Written 2026-12-22. Not run against AWS yet: no account exists. Run each command once on dev and correct this page.*

Three jobs have no screen and no API route, on purpose ([ADR 0054](../adr/0054-staff-session-limits-and-recent-sign-in.md), "Grant role has no route"). An operator runs them as commands that need the database:

| Command | What it does | Decision |
|---|---|---|
| `grant-role` | Makes someone a moderator or an admin, or takes the role away. The first admin can only be made this way. | [ADR 0019](../adr/0019-reports-moderation-and-account-deletion.md) |
| `trust-host` | Marks a founding host as trusted for the early payout before they have finished two paid events. | [ADR 0033](../adr/0033-early-payout-implementation.md) |
| `settle-refund` | Records that an attendee was paid back outside the app after a refund failed. | [payments.md](../architecture/payments.md), "A refund can fail after it succeeded" |

On a developer machine they are `pnpm --filter @outpost/api admin:role` and so on. On AWS the database has no public address, so each runs as a one-off ECS task, the same way the deploy runs migrations: [`scripts/deploy/run-one-off-task.sh`](../../scripts/deploy/run-one-off-task.sh) with a command override.

## Before the first run

- The tools from [first-deploy.md, step 3](first-deploy.md#3-tools-on-your-pc): the AWS CLI, Terraform, `jq`, and Git Bash. The script is bash, so run everything on this page in **Git Bash**, not PowerShell.
- Administrator sign-in to the environment's account (`aws sso login --profile outpost-dev`). The pipeline's roles cannot do this and should not.
- At least one deploy has run, so the task definitions carry a real image.

In Git Bash, from the repository folder:

```bash
export AWS_PROFILE=outpost-dev
export MSYS_NO_PATHCONV=1
migrate_task="$(terraform -chdir=infra/envs/dev output -json migrate_task)"
worker_task="$(terraform -chdir=infra/envs/dev output -json worker_task)"
```

`MSYS_NO_PATHCONV=1` stops Git Bash rewriting values that start with `/` (the log group name) into Windows paths. For staging or prod, change the profile and the folder.

**Which task to run on.** Use `$worker_task` for all three commands. Each signs in to the database the way the worker does: with the master password while `db_auth` is `"master"`, and as the app's own database role with an IAM token once it is `"iam"` ([ADR 0022](../adr/0022-app-database-role-with-iam-auth.md)). `$migrate_task` also works for `grant-role` and `trust-host`, but it always signs in as the master user, which can change anything, so keep it for the one case where the worker's task definition will not start.

**Name people by `@username`, not by email address.** The command line of a one-off task is kept in the ECS task record and in CloudTrail. A username is public in the app; an email address is not. The commands themselves never print the address.

## How to tell a run worked

The script prints `Task <id> finished with exit code 0.` and the CloudWatch log group and stream. The command's own line is in that log. To see it in the terminal, put `PRINT_TASK_LOGS=true` in front of the command (fine on a laptop; the script's warning is about public Actions logs). Or read it afterwards:

```bash
aws logs tail /ecs/outpost-dev-worker --since 10m
```

(`/ecs/outpost-dev-migrate` for a run on `$migrate_task`.)

Exit code 1 means nothing was done, for one of two reasons. The command refused: the log has one line saying why (no such account, for example). Or it failed: the line starts with `Failed:` and names the error, such as the database not answering. Exit code 2 means the arguments were wrong, and nothing was changed.

## Make the first admin

The person must have signed up and finished onboarding first ([first-deploy.md, step 14](first-deploy.md#14-sign-up-then-make-yourself-an-admin)).

```bash
PRINT_TASK_LOGS=true scripts/deploy/run-one-off-task.sh "$worker_task" -- node dist/cli/grant-role.js @yourusername admin
```

- **Worked when:** the log shows `Granted admin to user <id>` and the security event `role.granted`. Open `/admin` on the web app; roles are read from the database on every request, so no new sign-in is needed.
- **If it fails:** `No active account matches that email address or username` means the username is wrong or the account is not active.
- **Undo:** the same command with `--revoke` at the end.

`moderator` in place of `admin` gives the smaller role. Every change is written to the audit log with no actor, which is how an operator's change is told apart from a staff member's.

## Trust a founding host

The host needs an active payout account first.

```bash
PRINT_TASK_LOGS=true scripts/deploy/run-one-off-task.sh "$worker_task" -- node dist/cli/trust-host.js @hostusername
```

- **Undo:** add `--revoke`.

## Settle a refund by hand

Read the command's own header in [`apps/api/src/cli/settle-refund.ts`](../../apps/api/src/cli/settle-refund.ts) and the alarm's runbook in [payments-alarms.md](payments-alarms.md) before using it. The refund id is in the log line that raised the alarm. Always run `--check-only` first, pay by hand only when it says to, then record it.

For a refund that is still `pending`, the command asks the payment provider first, which needs the worker's whole configuration and the Stripe secrets. The migrate task has only the database settings, so always use the worker's task definition. It works in both database sign-in modes:

```bash
PRINT_TASK_LOGS=true scripts/deploy/run-one-off-task.sh "$worker_task" -- node dist/cli/settle-refund.js <refund id> --check-only
PRINT_TASK_LOGS=true scripts/deploy/run-one-off-task.sh "$worker_task" -- node dist/cli/settle-refund.js <refund id> --paid-by outpost --reason "e-transfer sent 2026-12-22"
```

Keep names and bank details out of `--reason`: it is stored.

## What these commands can reach

On the worker's task a command can do what the worker can: read and write the app's tables, and read the secrets the worker reads. While `db_auth` is `"master"`, and on the migrate task always, it signs in as the master user and can change anything in the database. Run only the three commands above, exactly as written, and prefer a second person watching when it is prod. Each run is recorded by CloudTrail (`RunTask`, with the command line) and each change by the app's audit log.
