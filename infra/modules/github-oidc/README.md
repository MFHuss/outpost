# github-oidc

GitHub Actions OIDC provider plus two IAM roles for Terraform in CI. Used by [`bootstrap`](../../bootstrap/).

| Role | Who can assume it | Permissions |
|---|---|---|
| plan | `repo:<owner>/<repo>:pull_request` and `repo:<owner>/<repo>:ref:refs/heads/main` | `ReadOnlyAccess`, write the state lock file, and read the listed secrets |
| apply | `repo:<owner>/<repo>:environment:<env>` only | `AdministratorAccess` by default, with a deny guard on the CI roles, the OIDC provider and the state bucket |

## GitHub settings this relies on

- Create GitHub environments `dev`, `staging` and `prod`, each limited to deployments from `main`. Add required reviewers on `staging` and `prod`. The trust policy only sees the environment name, so these settings are what restrict apply to `main`.
- Pull request workflows from forks do not receive OIDC tokens, so outside contributors cannot assume the plan role.

## Review points

- `ReadOnlyAccess` lets the plan role read S3 objects in the account (including state). Narrow it with a custom policy once the resource set settles.
- `AdministratorAccess` on the apply role is the usual starting point for Terraform, but should be replaced with a scoped policy or a permissions boundary before prod holds real data.
- No thumbprint is set on the OIDC provider; AWS no longer requires one for GitHub (UNVERIFIED).
