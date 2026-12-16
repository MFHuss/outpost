# ADR 0001: AWS as the cloud, Terraform for infrastructure as code

- **Status:** Accepted
- **Date:** 2026-09-29

## Context

The v1 spec used Supabase + Vercel, which hides the infrastructure work. The founder is aiming for FDE and cloud architect roles and already has Azure + Pulumi experience from Taggr. AWS has the largest market share and the most job demand, and Terraform is the most widely used IaC tool.

## Decision

- **AWS** hosts all backend infrastructure. The preferred region is **ca-west-1 (Calgary)**, with ca-central-1 as the fallback; service availability must be verified.
- **Terraform** (or the OpenTofu fork, which is compatible) manages every AWS resource:
  - remote state in S3 with native lock files;
  - reusable modules in `infra/modules`;
  - one root per environment in `infra/envs/{dev,staging,prod}`.
- **AWS Organizations** with separate dev, staging and prod accounts; **IAM Identity Center** for people; **GitHub Actions OIDC** for CI. No long-lived access keys.
- Web hosting stays on **Vercel** (the standard home for Next.js). DNS for the API is in Route 53.

## Consequences

- More setup than Supabase: networking, IAM and a database to run. That's accepted in return for the industry-standard, portable stack.
- Portable pieces (Postgres, containers, OpenAPI, OpenTelemetry) keep the core cloud-agnostic, in line with Taggr's no-lock-in lesson. Only managed services with standard equivalents are used.
- `terraform plan` runs on PRs; `apply` needs approval for staging and prod.

## Alternatives considered

- **Pulumi on AWS:** already known from Taggr, so it adds less new experience.
- **AWS CDK:** AWS-only and less common in job postings than Terraform.
- **Supabase / Firebase:** fastest to ship, but little infrastructure learning, and it caused the v1 auth/RLS mismatch.
