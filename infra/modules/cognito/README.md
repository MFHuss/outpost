# cognito

Cognito user pool and a public web app client ([ADR 0004](../../../docs/adr/0004-auth-cognito.md), [ADR 0011](../../../docs/adr/0011-age-gate-in-the-api.md), [ADR 0013](../../../docs/adr/0013-sign-in-methods-at-launch.md)).

- Email is the user name (case-insensitive) and is auto-verified.
- **Email one-time code** through choice-based sign-in: `sign_in_policy.allowed_first_auth_factors` includes `EMAIL_OTP` (supported by the pinned AWS provider). The pool uses the Essentials tier, which this needs.
- **Google** and **Sign in with Apple** are created only when `google` / `apple` are set. Their secrets are read from Secrets Manager secrets you create by hand (see the root README).
- **Public web client:** authorization code flow, no client secret, `ALLOW_USER_AUTH` and refresh tokens. Clients must use PKCE.
- **No Lambda triggers** (ADR 0011). The API creates the user row on the first authenticated request and the worker deletes the Cognito user if the 18+ check fails.
- Advanced security (threat protection) is off for cost.

## Known gaps (UNVERIFIED)

- `EMAIL_OTP` is believed to require the pool to send through SES (`DEVELOPER` mode). SES is not verified in ca-west-1 yet, so `EMAIL_OTP` is only enabled when `ses_email` is set. Until then the pool uses Cognito's built-in sender and only allows `PASSWORD`, which the app does not expose.
- Cognito is believed to require `PASSWORD` in the allowed first factors, so it is always listed.
- Values read from Secrets Manager for Google and Apple end up in Terraform state. State is encrypted and private, but treat it as sensitive.
