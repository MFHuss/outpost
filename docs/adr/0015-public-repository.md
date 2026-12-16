# ADR 0015: The repository is public, all rights reserved

- **Status:** Accepted
- **Date:** 2026-09-29

## Context

Outpost is built in the open. Readers trust code and commit history they can read more than write-ups alone. Some material (business planning, legal advice, customer notes) must still stay private.

## Decision

- One **public GitHub repository** holds the application code, Terraform, docs and ADRs.
- **No open-source licence.** A `LICENSE` file states that all rights are reserved, so the code can be read but not reused.
- **Secret hygiene from the first commit:**
  - secrets live only in AWS Secrets Manager and GitHub's encrypted settings;
  - `.env` files are ignored, with a committed `.env.example` holding names only;
  - secret scanning and push protection are turned on in GitHub;
  - a secret-scanning step runs in CI and before the first push.
- **Kept out of the repository:** Terraform state, AWS account IDs where avoidable, legal advice, host and venue contact details, and notes from customer conversations that name people.
- **A separate private repository** holds that material. It is cloned into `private/` inside the public checkout, and the public `.gitignore` excludes that folder. Public docs never link to, quote or restate its contents.

## Consequences

- The commit history is public, so commits should be small and clearly described.
- Two repositories must be kept in step by hand. The private one links into the public docs; never the reverse.
- Anyone can read the payment and moderation logic. Security must not depend on the code being hidden.
- Security issues need a private reporting route (a `SECURITY.md` with a contact address).
- A future investor or partner may ask for the repository to go private. That stays possible at any time.

## Alternatives considered

- **Private with public write-ups:** protects the product, but reviewers cannot verify the work.
- **Public infrastructure and docs, private application:** shows the architecture while hiding product logic, at the cost of two repositories and a split history.
