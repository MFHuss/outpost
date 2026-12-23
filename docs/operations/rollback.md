# Rolling back

*Written 2026-12-22. Nothing here has been done on AWS yet. The rules come from [change management](../compliance/policies/change-management.md) and the recovery targets from [business continuity](../compliance/policies/business-continuity.md) and [ADR 0042](../adr/0042-log-retention-immutability-and-backups.md); this page is the how.*

Commands are for Windows PowerShell from `infra\envs\<env>`, with the quoting rules in [first-deploy.md](first-deploy.md#three-powershell-rules-that-will-save-an-hour).

## Pick the row first

| What went wrong | Roll back | Time | Data lost |
|---|---|---|---|
| A release misbehaves (API, worker or web) | [Code](#code) | Minutes to an hour | None |
| A release will not start | Nothing: the circuit breaker already kept the old one. Fix forward | None | None |
| A migration fails part way | [Migration, case 1](#1-the-migration-failed) | Minutes | None |
| A migration ran and the new shape is wrong, but nothing was dropped | [Migration, case 2](#2-the-migration-ran-and-the-new-shape-is-wrong) | One release | None |
| A migration or a bug destroyed data | [Migration, case 3](#3-data-was-destroyed) | Hours | Everything after the restore point |
| A setting or a secret is wrong | [Configuration](#configuration) | Minutes | None |
| An infrastructure change is wrong | [Infrastructure](#infrastructure) | Minutes to an hour | Depends on the resource |

When in doubt, stop the damage before choosing. There are two switches, both set in `<env>.tfvars` and followed by a deploy, and both undone by setting the value back. Neither is free once people have paid, so read [Stopping payments or the worker](#stopping-payments-or-the-worker) first:

- `worker_desired_count = 0` stops background work: payment captures and payouts, emails, deletions.
- `payments = "created"` stops taking payments. Change that one line only; `stripe_connect_webhook` can stay as it is.

## Code

**The normal way: revert on `main` and deploy.** A release is a commit, so the rollback is too, and it passes the same checks.

```powershell
git switch main
git pull
git switch -c revert-<sha>
git revert --no-commit <sha>
git checkout HEAD -- apps/api/prisma
git commit -m "Revert <sha>"
git push -u origin revert-<sha>
gh pr create --fill
```

The `git checkout` line keeps the database schema and the migrations as they are; it does nothing if the release had no migration. A migration that has run is never deleted ([Migrations](#migrations)), and `ci` fails when the schema file and the migrations disagree. If the old code does not compile against the kept schema, the release broke the expand-then-contract rule: fix forward instead. `gh pr create --fill` needs the local branch it is run from, which is why the branch is made first. (The git lines were run in Windows PowerShell 5.1 on a scratch repository on 2026-12-23.)

Merge when `ci` is green. Dev deploys by itself when `AUTO_DEPLOY_ENVIRONMENT` is `dev`; otherwise `gh workflow run deploy -f environment=<env>`.

**What already happens without you.** Each ECS service has the deployment circuit breaker on with rollback. A release whose tasks never become healthy is replaced by the previous task definition, and the deploy job then fails because the running image tag is not the new one. Nothing needs rolling back; the pipeline is red and the old release is serving.

**The fast way, for an outage: put the previous image back by hand.** The pipeline can only deploy the head of `main`, so this is done from a laptop with administrator sign-in. It skips review, so it is an emergency change: open the revert pull request straight after ([change management](../compliance/policies/change-management.md)).

```powershell
terraform init "-backend-config=backend.hcl"
terraform apply "-var-file=<env>.tfvars" "-var=image_tag=<previous sha>"
```

- The previous SHA is the earlier `deploy-<env>-<sha>` git tag in staging and prod, or the image tag before the newest in ECR.
- Your `<env>.tfvars` must match the `TFVARS` secret in GitHub, or the apply changes more than the image. GitHub cannot show a secret, so the file is the only copy: read the plan before answering `yes`, and stop if it lists more than the task definitions and services.
- ECR keeps the last 60 images, two per release, so about 30 releases back.
- The next pipeline deploy puts the head of `main` back. Merge the revert before that, or turn automatic deploys off (`gh variable delete AUTO_DEPLOY_ENVIRONMENT`).

**The web app.** Dev and staging: point the host back at the earlier deployment (its address is in the earlier deploy run's summary): `npx vercel alias set <earlier deployment url> <host>`. Prod: promote the earlier production deployment in the Vercel dashboard (UNVERIFIED). The web and the API are released together, so roll both back or neither, unless the fault is plainly in one.

**Old code on the new schema.** A code rollback does not touch the database. It is safe only because of the next section's rule: every migration must work with the release before it.

## Migrations

Prisma has no down migrations here and none are written. The rule that replaces them is **expand, then contract** ([data-model.md](../architecture/data-model.md#migrations-expand-then-contract)): a release may add to the schema, and removing or tightening comes in a later release, once no running code uses the old shape. That is what makes a code rollback possible at all, so a pull request that breaks the rule is not rolled back later; it is refused in review.

### 1. The migration failed

The deploy stops at "Run database migrations" and the old release keeps serving, because migrations run before the rollout.

- A lock or statement timeout: follow [When a migration times out](../architecture/data-model.md#when-a-migration-times-out).
- A failed statement: Postgres rolls back a migration that runs in one transaction, and Prisma records it as failed. Fix the migration in a new commit. If Prisma then refuses to continue because of the failed record, it must be marked rolled back with `prisma migrate resolve --rolled-back <name>` (UNVERIFIED on this setup; it would run as a one-off task on the migrate task definition, like the commands in [staff-commands.md](staff-commands.md)).

### 2. The migration ran and the new shape is wrong

Nothing was dropped, so no data is lost. Roll the **code** back (above); the extra table or column is ignored by the old code. Then ship a new migration that corrects the shape. Do not edit or delete a migration that has run anywhere.

### 3. Data was destroyed

A contract migration dropped something still needed, or a bug overwrote rows. Only a restore brings it back, and a restore loses everything written after the point restored to. Decide with that in mind: if the lost data can be rebuilt (from Stripe, from logs, from the provider), rebuilding is usually better.

Restore points:

- staging and prod: the manual snapshot `deploy-<env>-<sha12>-<run>-<attempt>` taken before each deploy's migration, with the git tag `deploy-<env>-<sha>`;
- any second in the last 35 days in staging and prod (7 in dev), by point-in-time recovery;
- before a risky migration run by hand, take one yourself ([infra/README.md](../../infra/README.md#before-risky-migrations)).

Steps:

1. Stop writes: `api_desired_count = 0` and `worker_desired_count = 0`, deploy. Tell users ([breach or incident notice](../compliance/runbooks/breach-notification.md) if personal data is involved).
2. Roll the code back to the release that matches the restore point.
3. Restore to a **new** instance. RDS never restores over an existing one. The scripted [restore drill](../compliance/runbooks/restore-drill.md) does exactly this and runs the data checks; use the same commands with a non-drill name.
4. Point the environment at the restored instance.
5. Start the API, check `/health/ready`, start the worker.
6. Payments: the provider did not roll back, so the restored ledger is behind it. The nightly reconciliation reports the differences; run the windows since the restore point again as described under `reconciliation-failed` in [payments-alarms.md](payments-alarms.md), and work through what it reports ([ADR 0032](../adr/0032-nightly-payments-reconciliation.md)).

**Step 4 has never been rehearsed and has no prepared path (gap, 2026-12-22).** The database module creates an instance by name and has no input for "create from this snapshot". Done by hand it means renaming the damaged instance, restoring under the original name with the same subnet group, security groups and parameter group, then `terraform state rm` and `terraform import` for the instance, and an apply to pick up the new master secret and the new resource id in the IAM sign-in policy. The 4 hour recovery target in ADR 0042 assumes this works. It is ticket [SOC-INF-11](../compliance/gaps.md#infrastructure-and-ci-tickets).

## Configuration

**A value in `TFVARS`** (counts, origins, feature switches such as `payments`, `places`, `db_auth`): set the old value, update the secret, deploy.

```powershell
Get-Content -Raw <env>.tfvars | gh secret set TFVARS --env <env>
gh workflow run deploy -f environment=<env>
```

GitHub keeps no history of a secret and cannot show its value. Keep `<env>.tfvars` somewhere with history that is not this public repository.

**A three-step secret switch** (`payments`, `stripe_connect_webhook`, `places`, `visitor_address_secret`): go back one step, to `created`. Never to `off`: that deletes the secret, and its name stays taken for the recovery window (7 days in dev, 30 in staging and prod), so creating it again fails until then ([envs/dev](../../infra/envs/dev/README.md)). For `payments`, read the next part first.

### Stopping payments or the worker

Both switches stop new harm at once. Both leave work behind when people have already paid, so use them for minutes or hours, not days, and clean up after.

**`payments = "created"`** sets `PAYMENTS_PROVIDER=none` on the API and the worker. It is the only line to change: with `stripe_connect_webhook = "on"` that secret simply stops being read until `payments` is `stripe` again.

- New paid sign-ups are refused. Free events carry on.
- The webhook address answers 404. Stripe retries a failed delivery for up to three days in live mode (UNVERIFIED), so a short stop loses nothing; a longer one does.
- Payment jobs that come due and need Stripe (holds, captures, refunds, payouts) fail in the worker, and after 5 tries each lands in `outpost-<env>-payments-dlq.fifo`, which raises the dead-letter alarm. They are not lost: the dead-letter queue keeps them for 14 days.

After setting it back to `stripe` and deploying:

1. Put the dead-lettered jobs back: [dlq-redrive runbook](../compliance/runbooks/dlq-redrive.md), step 3.
2. In the Stripe dashboard, open the webhook endpoint and resend the deliveries that failed while it was off.
3. Check the next morning that the nightly reconciliation raised neither `reconciliation-mismatch` nor `reconciliation-failed` ([payments-alarms.md](payments-alarms.md)). To check sooner, run the window again as described there.

**`worker_desired_count = 0`** stops every background job, not only payments.

- Timed jobs and outgoing messages stay in the database, because the worker is also what hands them to the queues; they run when it returns. A message already in a queue waits there for up to 4 days, then SQS drops it. Nothing is dead-lettered, so no alarm says a message waited too long.
- A capture that waits is a card hold that stays open. A hold that is not captured in time is released by the card network (about 7 days, UNVERIFIED), and the money can then no longer be collected.
- Emails, deletions and photo checks wait as well.

After setting it back: watch the queue depths fall to zero, then do step 3 above.

**A secret's value.** Secrets Manager keeps the previous version. Put it back, then restart the tasks, which read secrets only when they start:

```powershell
aws secretsmanager list-secret-version-ids --secret-id outpost/<env>/app/<name>
aws secretsmanager update-secret-version-stage --secret-id outpost/<env>/app/<name> --version-stage AWSCURRENT --move-to-version-id <previous id> --remove-from-version-id <current id>
aws ecs update-service --cluster <cluster> --service <service> --force-new-deployment
```

If the old value was leaked, do not go back to it: rotate at the vendor and store a new one.

**A Vercel variable.** Change it back in the project, then deploy the web again: a variable applies only to a new deployment.

**`db_auth`.** `iam` back to `master` is a normal `TFVARS` change. Both ways restart the tasks.

## Infrastructure

A Terraform change is rolled back like code: revert the commit and deploy, and read the plan in the run before it applies. Terraform then changes the resources back, which for some resources means replacing them. Check the plan for `must be replaced` or `destroy` on the database, the user pool, the KMS key or a bucket, and stop if you see one: those are in the list below.

The state file itself is versioned in S3. Restoring an earlier version is a last resort for a corrupted state, not a way to undo an apply: the resources stay as they are and only Terraform's record changes.

Changes to the pipeline's own roles (`infra/modules/github-oidc`) are applied by hand from `infra\bootstrap` and rolled back the same way.

## What cannot be rolled back

| Thing | Why | What to do instead |
|---|---|---|
| Emails and push notifications already sent | They have left | Send a correction |
| A captured payment | The money moved at the provider | Refund it; a refund is a new movement with its own failure cases ([payments.md](../architecture/payments.md)) |
| A payout or transfer to a host | Same; a reversal can be refused | [payments-alarms.md](payments-alarms.md), `reversal-refused` |
| A deleted account | The Cognito user and the personal data are erased on purpose ([ADR 0019](../adr/0019-reports-moderation-and-account-deletion.md)) | Only a database restore, which also undoes every other change since |
| A purged photo | The object is deleted from S3 and the CDN | Ask for it again |
| Rows or columns dropped by a contract migration | No down migrations | Restore (case 3), or rebuild from another source |
| Writes made after a restore point, once restored | That is what a restore is | Keep the damaged instance until the gap is understood, and copy rows across by hand where it matters |
| The field encryption key, after its deletion window (7 days in dev and staging, 30 in prod) | Data encrypted with it is unreadable for good | Cancel the deletion inside the window |
| The Cognito user pool | Destroying it deletes every sign-in; accounts cannot be recreated with the same ids | Deletion protection is on outside dev. Never accept a plan that replaces it |
| A secret removed with `off` | Deleted, with a recovery window that blocks the name | Go back to `created` instead |
| CloudTrail and audit records | Object Lock and the append-only audit log exist so that they cannot be undone | Nothing; this is intended |
| Webhooks the API missed while it was down | Stripe retries for a limited time (how long is UNVERIFIED) | The nightly reconciliation finds the differences |

## After any rollback

Write down what happened, when, what was rolled back and what was lost, in the pull request that reverts or in an incident note ([change management](../compliance/policies/change-management.md), emergency changes). If the rollback path itself did not work as this page says, fix the page.
