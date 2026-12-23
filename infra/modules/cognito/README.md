# cognito

Cognito user pool and a public web app client ([ADR 0004](../../../docs/adr/0004-auth-cognito.md), [ADR 0011](../../../docs/adr/0011-age-gate-in-the-api.md), [ADR 0013](../../../docs/adr/0013-sign-in-methods-at-launch.md)).

- Email is the user name (case-insensitive) and is auto-verified.
- **Email one-time code** through choice-based sign-in: `sign_in_policy.allowed_first_auth_factors` includes `EMAIL_OTP` (supported by the pinned AWS provider). The pool uses the Essentials tier, which this needs.
- **Google** and **Sign in with Apple** are created only when `google` / `apple` are set. Their secrets are read from Secrets Manager secrets you create by hand (see the root README).
- **Public web client:** authorization code flow, no client secret, `ALLOW_USER_AUTH` and refresh tokens. Clients must use PKCE.
- **No Lambda triggers** (ADR 0011). The API creates the user row on the first authenticated request and the worker deletes the Cognito user if the 18+ check fails.
- Advanced security (threat protection) is off for cost.

## Sign-in pages (managed login)

Checked 2026-12-22 against [User pool managed login](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-managed-login.html).

- The web and mobile apps do not draw a sign-in form. Both send people to the hosted domain (`/oauth2/authorize`), so `domain_prefix` is needed in every environment.
- The domain uses **managed login** (`managed_login_version = 2`). The classic hosted UI (1) cannot ask for an email code, so with it nobody could sign in by email once `EMAIL_OTP` is on.
- Managed login serves no pages for an app client created through the API until the client has a branding style. `aws_cognito_managed_login_branding.web` creates one with Cognito's default look. Outpost's own colours and logo are not set yet.
- Managed login needs the Essentials or Plus tier. Do not set `user_pool_tier = "LITE"`.

Still to check on the first real pool (UNVERIFIED):

- that managed login is offered in ca-west-1. If the branding resource is refused there, set `managed_login_version` back to 1 and remove the branding resource: sign-in then works with a password only;
- whether the sign-up page asks a new person for a password even when the email code is allowed. If it does, [ADR 0013](../../../docs/adr/0013-sign-in-methods-at-launch.md) is not met by the hosted pages alone and the apps need their own two screens (email, then code);
- that `prompt=login` is honoured (staff console, [ADR 0054](../../../docs/adr/0054-staff-session-limits-and-recent-sign-in.md)) and that the mobile callback `outpost://auth/callback` is accepted.

## Email, and which SES Region

Checked 2026-12-22 against [Email settings for Amazon Cognito user pools](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html).

- Email one-time codes need the Essentials tier and the pool's own SES configuration (`DEVELOPER`), so `EMAIL_OTP` is only enabled when `ses_email` is set. Until then the pool uses Cognito's built-in sender (`no-reply@verificationemail.com`, a low daily limit, number UNVERIFIED) and allows `PASSWORD` only: people sign up on the hosted page with a password and get a verification code by email.
- **A pool in ca-west-1 is an "Alternate Region" pool: `ses_email.identity_arn` must be an identity in ca-central-1**, not ca-west-1. Terraform warns (`check "ses_identity_region"`) when it is not.
- That identity needs a sending authorization policy, added by hand in the SES console (ca-central-1, the identity, Authorization), that lets the service principal `cognito-idp.ca-west-1.amazonaws.com` call `ses:SendEmail` and `ses:SendRawEmail` on the identity, with `aws:SourceAccount` set to the account and `aws:SourceArn` to the user pool ARN. The AWS page above has the policy to copy. Nothing in Terraform creates it, because the SES identities are made by hand.
- SES in ca-central-1 has its own sandbox. Until production access is granted there, codes reach verified addresses only.

## Known gaps (UNVERIFIED)
- Cognito is believed to require `PASSWORD` in the allowed first factors, so it is always listed.
- Values read from Secrets Manager for Google and Apple end up in Terraform state. State is encrypted and private, but treat it as sensitive.
