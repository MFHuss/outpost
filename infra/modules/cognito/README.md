# cognito

Cognito user pool and a public web app client ([ADR 0004](../../../docs/adr/0004-auth-cognito.md), [ADR 0011](../../../docs/adr/0011-age-gate-in-the-api.md), [ADR 0013](../../../docs/adr/0013-sign-in-methods-at-launch.md)).

- Email is the user name (case-insensitive) and is auto-verified.
- **Email one-time code** through choice-based sign-in: `sign_in_policy.allowed_first_auth_factors` includes `EMAIL_OTP` (supported by the pinned AWS provider). The pool uses the Essentials tier, which this needs.
- **Google** and **Sign in with Apple** are created only when `google` / `apple` are set. Their secrets are read from Secrets Manager secrets you create by hand (see the root README).
- **Public web client:** authorization code flow, no client secret, `ALLOW_USER_AUTH` and refresh tokens. Clients must use PKCE.
- **No Lambda triggers** (ADR 0011). The API creates the user row on the first authenticated request and the worker deletes the Cognito user if the 18+ check fails.
- Advanced security (threat protection) is off for cost.

## Email, and which SES Region

Checked 2026-12-22 against [Email settings for Amazon Cognito user pools](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html).

- Email one-time codes need the Essentials tier and the pool's own SES configuration (`DEVELOPER`), so `EMAIL_OTP` is only enabled when `ses_email` is set. Until then the pool uses Cognito's built-in sender (`no-reply@verificationemail.com`, a low daily limit, number UNVERIFIED) and allows `PASSWORD` only: people sign up on the hosted page with a password and get a verification code by email.
- **A pool in ca-west-1 is an "Alternate Region" pool: `ses_email.identity_arn` must be an identity in ca-central-1**, not ca-west-1. Terraform warns (`check "ses_identity_region"`) when it is not.
- That identity needs a sending authorization policy, added by hand in the SES console (ca-central-1, the identity, Authorization), that lets the service principal `cognito-idp.ca-west-1.amazonaws.com` call `ses:SendEmail` and `ses:SendRawEmail` on the identity, with `aws:SourceAccount` set to the account and `aws:SourceArn` to the user pool ARN. The AWS page above has the policy to copy. Nothing in Terraform creates it, because the SES identities are made by hand.
- SES in ca-central-1 has its own sandbox. Until production access is granted there, codes reach verified addresses only.

## Known gaps (UNVERIFIED)
- Cognito is believed to require `PASSWORD` in the allowed first factors, so it is always listed.
- Values read from Secrets Manager for Google and Apple end up in Terraform state. State is encrypted and private, but treat it as sensitive.
