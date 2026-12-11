# github-oidc

GitHub Actions OIDC provider, the CI roles for Terraform, and the workload permissions boundary. Used by [`bootstrap`](../../bootstrap/), which a person applies. Reasons in [ADR 0025](../../../docs/adr/0025-ci-roles-detection-and-database-roles.md).

| Role | Who can assume it | Permissions |
|---|---|---|
| plan (dev only) | `sub` is `repo:<owner>/<repo>:pull_request` or `...:ref:refs/heads/main`, from `terraform.yml` | `ReadOnlyAccess`, the state lock file and key, and the listed secrets |
| apply | `sub` is `repo:<owner>/<repo>:environment:<env>` and `job_workflow_ref` is `deploy.yml@refs/heads/main` | Three scoped policies (`apply-policy*.tf`) plus a deny guard |

Every role Terraform creates in an environment carries the boundary `outpost-<env>-workload-boundary` (`boundary.tf`). The apply role cannot create a role, or give one permissions, without it.

## When something fails with AccessDenied

- **A deploy step:** the apply role is missing an action. Add it to `apply-policy*.tf`, then re-apply bootstrap.
- **A running task, although its own policy allows the action:** add it to `boundary.tf` too.

None of this has run against AWS yet (UNVERIFIED), so expect both on the first apply.

## Notes

- AWS evaluates `job_workflow_ref` in trust policies (IAM condition keys docs, checked 2026-12-11). GitHub documents the claim for reusable workflows; whether ordinary jobs carry it is UNVERIFIED. If they do not, assuming the role fails (it fails closed).
- `ReadOnlyAccess` lets the plan role read S3 objects in the dev account, including state.
- No thumbprint is set on the OIDC provider; AWS no longer requires one for GitHub (UNVERIFIED).
- GitHub settings this relies on: [infra/README.md](../../README.md#settings-to-make-by-hand).

Tests: `terraform test` in this folder.
