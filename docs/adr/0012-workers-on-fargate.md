# ADR 0012: Workers run on Fargate; Lambda only for work with no database access

- **Status:** Accepted
- **Date:** 2026-09-29
- **Refines:** [ADR 0003](0003-backend-stack.md) and [ADR 0006](0006-async-and-scheduling.md)

## Context

ADR 0003 allows workers on Lambda or Fargate. The [architecture overview](../architecture/overview.md) avoids a NAT gateway to save about US$32 a month per environment.

Those two conflict. Workers need Postgres (inside the VPC) and Stripe, the SMS provider and Expo push (on the internet). A Lambda function attached to a VPC has no public IP and reaches the internet only through a NAT gateway.

No doc says where the outbox relay runs.

## Decision

- The **worker is a second ECS Fargate service**, built from the same image as the API with a different entry point. It runs in a public subnet with a public IP and a security group that allows no inbound traffic.
- The worker service hosts:
  - the SQS consumers (payments, notifications, vendors);
  - the **outbox relay**, as a polling loop that publishes unpublished rows to SQS.
- **Lambda is used only for work that needs no database connection,** such as image resizing triggered by S3.
- RDS stays in private subnets, reachable only from the API and worker security groups.

## Consequences

- No NAT gateway in any environment.
- One more always-on Fargate task per environment (about US$10 to 20 a month, UNVERIFIED).
- API and worker deploy together from one image, so their code never drifts apart.
- Workers do not scale to zero. At MVP volume a single small task is enough.

## Alternatives considered

- **Lambda workers behind a NAT gateway:** the standard pattern, but it costs more than the Fargate task it replaces.
- **A self-managed NAT instance:** cheap, but one more machine to patch and a single point of failure.
- **Lambda with IPv6 egress:** avoids NAT only if every external provider is reachable over IPv6. UNVERIFIED, and fragile.
