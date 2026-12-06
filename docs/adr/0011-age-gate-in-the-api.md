# ADR 0011: The 18+ gate is enforced in the API during onboarding

- **Status:** Accepted
- **Date:** 2026-09-29
- **Supersedes:** the enforcement mechanism in [ADR 0007](0007-launch-scope.md). The 18+ launch scope itself is unchanged.

## Context

ADR 0007 enforces the age check in a Cognito pre-sign-up trigger. That cannot work as written:
- Google and Sign in with Apple do not supply a date of birth, so the trigger has nothing to check for those users.
- The [screen inventory](../product/screen-inventory.md) asks for the date of birth (1.4) after sign-up (1.2) and code verification (1.3).

## Decision

- On first sign-in the API creates the `users` row with status **`pending_onboarding`**.
- A `pending_onboarding` user can call only the onboarding endpoints. The API policy layer rejects everything else.
- Submitting a date of birth that passes the 18+ check moves the user to `active`.
- A failed check shows the "not yet" screen (1.4), then deletes the `users` row and the Cognito user. The optional waitlist email is stored separately with its own consent.
- The Cognito post-confirmation trigger is no longer needed to create the user row. The API does it on the first authenticated request.

## Consequences

- One rule covers email, Google and Apple sign-ins.
- `users.status` gains the value `pending_onboarding`, and `date_of_birth` becomes nullable until onboarding completes.
- No Lambda triggers are needed for sign-up, which removes a moving part from M1.
- A date of birth is self-declared. That matches ADR 0007's intent; ID verification stays optional.

## Alternatives considered

- **Collect the date of birth as a Cognito attribute at sign-up:** works for email sign-up only, and splits the rule across two code paths.
- **Block federated sign-in:** removes the two most convenient sign-in methods to keep a trigger.
