# ADR 0016: Web sessions: server-held tokens in httpOnly cookies, Cognito managed login

- **Status:** Proposed (implemented in M1 code; awaiting confirmation)
- **Date:** 2026-09-30
- **Extended by:** [ADR 0027](0027-web-session-and-browser-hardening.md) (CSP, cookie names, token checks and revocation)

## Context

The [build plan](../build-plan.md#decide-before-m0-starts) lists "web session handling" as a decision needed before M1. The web app (Next.js, [ADR 0002](0002-client-stack.md)) signs people in through Cognito ([ADR 0004](0004-auth-cognito.md), [ADR 0013](0013-sign-in-methods-at-launch.md)) and calls the NestJS API, which verifies Cognito JWTs.

The options are where the tokens live (browser JavaScript or the Next.js server) and who draws the sign-in screens (our pages or Cognito's managed login).

Development also has to work before any AWS account exists.

## Decision

- **Tokens never reach browser JavaScript.** The Next.js server keeps the Cognito ID token and refresh token in `httpOnly`, `SameSite=Lax` cookies (`Secure` on https). Server components and server actions read the cookie and call the API with `Authorization: Bearer <id token>`. The browser does not call the API directly.
- **Sign-in uses the OAuth 2.0 authorization code flow with PKCE** against the user pool's managed login. Route handlers do the work: `/auth/sign-in` redirects, `/auth/callback` exchanges the code, `/auth/sign-out` clears the cookies and calls Cognito's logout endpoint. Buttons can skip straight to Google or Apple with `identity_provider`.
- **`proxy.ts` refreshes the ID token** shortly before it expires and sends people without a session back to the welcome screen.
- **The API accepts ID tokens,** checked against the user pool's JWKS and the app client ID. The ID token carries the verified email that the first request needs to create the `users` row ([ADR 0011](0011-age-gate-in-the-api.md)).
- **Screens 1.2 and 1.3 use Cognito's managed login in M1,** with Outpost branding. Our own screens can replace it later through the `USER_AUTH` flow without changing the session model.
- **Local development runs without AWS.** With `AUTH_MODE=local`, the API signs its own short-lived test tokens and the web app shows a local email-only sign-in page. The API refuses to start in that mode unless `APP_ENV=local`, and a unit test covers that rule.

## Consequences

- A cross-site scripting bug cannot read a token, because no token is in JavaScript's reach.
- Everything that needs the API runs on the Next.js server, which suits server components and keeps the API's CORS surface small. Client-side data fetching (TanStack Query) will need a thin same-origin route that forwards the cookie, added when a screen needs it.
- `SameSite=Lax` plus POST-only sign-out and server actions (which check the origin) cover cross-site request forgery for M1.
- The managed login pages look less like Outpost than custom screens would. That is accepted for M1.
- Mobile (M3b) keeps tokens in the platform's secure storage and sends them directly. The API does not care which client sent the token.
- Email one-time codes in Cognito depend on SES being set up (see `infra/modules/cognito`). Until then the dev user pool allows passwords only. UNVERIFIED against the Cognito docs.

## Alternatives considered

- **Amplify Auth in the browser, tokens in local storage:** the default in many examples and quick to wire up, but any script injected into the page can read the tokens.
- **Custom sign-in screens from day one (`InitiateAuth` with `USER_AUTH` and `EMAIL_OTP`):** matches the screen inventory exactly, but it is more M1 work and puts the code exchange in our own code.
- **Access tokens to the API:** AWS's usual advice for resource servers. The access token has no email claim, so the API would need an extra Cognito call on first sign-in. Worth revisiting if third-party clients ever call the API.
