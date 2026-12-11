# ADR 0027: Web hardening: nonce CSP, prefixed cookies, verified and revocable sessions

- **Status:** Proposed (implemented 2026-12-11; awaiting Fahad's confirmation)
- **Date:** 2026-12-11
- **Related:** extends [ADR 0016](0016-web-session-handling.md); answers the web findings in the [security review](../security/review-2026-12.md#5-web-app-asvs-v3-v42-v5-v14)

## Context

ADR 0016 keeps tokens in httpOnly cookies. The security review found no Content-Security-Policy or HSTS, refresh tokens that outlived sign-out, an ID token the web stored without checking, and a proxy that let expired sessions through.

## Decision

- **CSP from `proxy.ts` on every request,** with a fresh script nonce and `'strict-dynamic'`. Styles allow `'unsafe-inline'` because React Aria and MapLibre set style attributes. `img-src` and `connect-src` list the media, upload and map origins.
- **Every page renders per request.** A prerendered page cannot carry a nonce.
- **HSTS** (two years, subdomains, no preload) whenever `APP_URL` is https.
- **Cookies are `__Host-` prefixed** on https. The sign-in state cookie is `__Secure-`, one per attempt, limited to `/auth/callback`.
- **The callback verifies the ID token** (signature, issuer, audience, expiry, nonce) before setting any cookie.
- **Sign-out, account deletion and the under-18 removal revoke the refresh token.** Revocation is best effort and never blocks signing out.
- **A session that cannot be refreshed ends.** The proxy redirects to the welcome page. If Cognito refused the refresh token, all session cookies are cleared; if Cognito was unreachable, the refresh token is kept for another try.
- **Route handlers that change something require a same-origin request.**
- **The API still gets the ID token.** `API_TOKEN_USE=access` switches the web to the access token, so the API can move without a web change (open question OQ-8).

## Consequences

- New web setting `COGNITO_USER_POOL_ID`, required with `AUTH_MODE=cognito`. Optional `MEDIA_ORIGIN`, `UPLOAD_ORIGIN` and `API_TOKEN_USE`. Without the first two, an https deployment allows `*.cloudfront.net` for photos and `*.s3.ca-west-1.amazonaws.com` for uploads; set them to the exact hosts once they exist (the S3 host format is UNVERIFIED).
- The web refuses to start with `AUTH_MODE=local` or a plain http `APP_URL` anywhere but localhost.
- No static pages, so `/help` and similar cost a server render.
- Adding a third-party script, image host or API called from the browser means adding it to `lib/csp.ts`.
- Cookie names changed on https. Nothing is deployed, so no one is signed out by it.
- Revocation, the `nonce` parameter and token verification are UNVERIFIED against a live Cognito pool.
- Invite tokens still travel in URLs and can reach access logs. Not changed here.

## Alternatives considered

- **Hash-based CSP (Next.js SRI):** keeps static pages, but experimental.
- **`'unsafe-inline'` scripts:** simpler, and gives up most of the protection.
