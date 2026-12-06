# ADR 0004: Amazon Cognito for authentication

- **Status:** Accepted. The sign-in method list is superseded by [ADR 0013](0013-sign-in-methods-at-launch.md) (no phone sign-in at launch). The Lambda triggers are superseded by [ADR 0011](0011-age-gate-in-the-api.md).
- **Date:** 2026-09-29

## Context

The founder wants the industry-standard option. The standard managed identity choices are **Auth0 (Okta)**, **Amazon Cognito**, Firebase Auth, Clerk and Descope. With AWS as the platform (ADR 0001), Cognito is the AWS-native standard and the one AWS architect roles expect. The v1 plan's Clerk + Supabase setup caused an ID mismatch in database rules.

## Decision

- **Cognito user pools** handle sign-up and sign-in:
  - email + password;
  - phone (SMS OTP);
  - **Google**;
  - **Sign in with Apple** (required by Apple when other social logins are offered on iOS).
- Clients use Cognito through **AWS Amplify's Auth library** (web and React Native) or a thin custom client with PKCE.
- The **NestJS API verifies Cognito JWTs** (JWKS) and maps `sub` to `users.id` on first sign-in. **All authorization happens in the API.**
- Account data such as profile and roles lives in Postgres, not in Cognito attributes (the Taggr pattern: roles in the DB).
- **Lambda triggers** handle pre-sign-up checks (the 18+ gate) and post-confirmation (create the user row).

## Consequences

- AWS-native, cheap at consumer scale, and managed in Terraform like everything else.
- Cognito's developer experience and hosted UI are weaker than Clerk's. Budget time for custom sign-in screens.
- **Standard claims and OIDC keep an exit open:** migrating to Auth0 or similar later means re-pointing JWT verification, not rewriting authorization.

## Alternatives considered

- **Auth0:** the most recognized standalone identity platform with excellent developer experience. Costs more per MAU at consumer scale; not AWS-native.
- **Clerk:** great developer experience, popular with startups, less "enterprise standard".
- **Descope:** used in Taggr; adds no new experience.
- **Firebase Auth:** Google-platform-centric.
