# ADR 0054: Staff session limits: console idle timeout and a recent sign-in for destructive actions

- **Status:** Proposed
- **Date:** 2026-12-16
- **Related:** extends [ADR 0016](0016-web-session-handling.md) and [ADR 0027](0027-web-session-and-browser-hardening.md); closes SOC-APP-18 in [gaps.md](../compliance/gaps.md#soc-app-18-p2-admin-console-session-limits); risk R05 in the [risk register](../compliance/risk-register.md)

## Context

Moderators and admins use the same web session as everyone else: a one-hour ID token kept fresh by a 30-day refresh token (ADR 0016). A staff member who leaves a laptop unlocked, or whose refresh token leaks, keeps the moderation tools for up to a month. SOC-APP-18 asks for a shorter idle timeout for staff sessions and a fresh sign-in before destructive actions. The second check has to hold at the API: the web console is one client, and anyone holding a staff token can call `/v1/admin/*` directly.

Roles live in the database, not in Cognito ([ADR 0004](0004-auth-cognito.md)), so the token itself does not say who is staff. Staff MFA is a separate ticket (SOC-APP-04).

## Decision

**The API learns how recent the sign-in is from the ID token's `auth_time` claim.** OpenID Connect defines `auth_time` as the time the person authenticated, as opposed to `iat`, when this token was issued. Cognito ID tokens carry it, and a token from the refresh grant keeps the original value (UNVERIFIED against a live pool: see Consequences). The verifier passes it on as `authTime` only when it is a positive whole number. Local development tokens carry it too, set when the local sign-in issues the token.

**`RolesGuard` checks it after the role, on every staff route:**

| Route | Sign-in must be within | Constant |
|---|---|---|
| Any `/v1/admin/*` route | 12 hours | `STAFF_SESSION_MAX_SECONDS` |
| `POST /v1/admin/users/:id/suspend` | 10 minutes | `RECENT_SIGN_IN_SECONDS` |
| `POST /v1/admin/reports/:id/actions` with any action except `dismiss`, `warn` or `restore` (today `suspend` and `remove_content`, which also cancels an event) | 10 minutes | `RECENT_SIGN_IN_SECONDS` |

A route opts in with `@RecentSignIn()`, optionally with a test on the request body. The report-action test names the routine actions, so an action added later needs a recent sign-in until someone decides otherwise.

**It fails closed.** A missing, malformed or future (more than a minute of clock skew) `auth_time` counts as too old. The refusal is `403 { code: 'recent_sign_in_required', maxAgeSeconds }` and writes an `authz.reauth_required` security event. The role is checked first, so someone who is not staff still gets `forbidden` and learns nothing about the session rules.

**The web console locks after 15 minutes without use, on the Next.js server.** `proxy.ts` handles every request to `/admin`, including server-action posts, which go to the page's own path. It lets the request through when the `op_staff_seen` cookie (httpOnly, `__Host-` on https, value the Unix time of the last console request, `Max-Age` 15 minutes) is less than 15 minutes old, or when the person signed in less than 15 minutes ago, and in both cases only when the sign-in is less than 12 hours old (matching the API). Each admitted request renews the cookie, except Next.js prefetches (a `next-router-prefetch` or `next-router-segment-prefetch` header, or a browser `sec-purpose`/`purpose` of prefetch), so a tab left open still goes idle. A full link prefetch sends none of those headers and cannot be told from a visit (checked against Next 16.5.1). Otherwise the proxy redirects to `/admin/sign-in-again` and clears the cookie. That page never redirects on its own, so a sign-in that comes back stale cannot loop. It answers a plain 404 to anyone who is not a moderator or admin, because the proxy locks by path and cannot tell a member from staff. Sign-out and every other session end clear the cookie with the session cookies.

**The idle cookie is not tamper proof.** `op_staff_seen` is an unsigned timestamp. Someone at an unlocked browser could edit it and keep the console open past 15 minutes. That is accepted: the idle timeout only covers a person who walks away, and the API's own limits still apply in that case (any staff call needs a sign-in from the last 12 hours, and suspending or removing needs one from the last 10 minutes).

**A locked action post is let through, not redirected.** A redirect makes the Next.js client throw "An unexpected response was received from the server", so the moderator would see a crash. The proxy lets a `POST` that carries a `next-action` header through to the action when the console is locked, without renewing the cookie, and the action refuses it with the locked message and a sign-in link. Any other locked request is redirected as before. Checked on a local production build with valid sign-in cookies and a stale idle cookie: a post to `/admin` with the id of a console action got only the locked message back (no page data, no API call); an unknown id got "Server Action unavailable" (409); an empty `next-action` header got "Invalid Server Action request" (400); a post with no such header at all is redirected (303). The admin page also checks the lock when it renders and redirects to sign-in-again before it reads anything, so a page render triggered by some other action's `revalidatePath` returns no console data either.

**The proxy is not the only lock.** A server action can be posted to any page whose bundle includes it (seen on a local production build, 2026-12-16: a moderation action posted to a member page ran while the console was locked). The four console actions live in `apps/web/src/app/(app)/admin/actions.ts`, which only the admin page imports, and each one checks the same cookies itself and refuses when the console is locked. The API still checks the role and sign-in age on every call.

**Signing in again asks Cognito for a new sign-in.** `/auth/sign-in?fresh=1` adds `prompt=login` to the authorize request, so Cognito should not reuse its own session cookie and the new token's `auth_time` is now. The console shows a "Sign in again" link when the API refuses an action with `recent_sign_in_required` or a locked console refuses it. The link returns to `/admin` or one of its tabs (`people`, `tags`) from a fixed list, never a URL taken from the request, and nothing typed in a form is kept.

**Grant role has no route.** Roles are granted with the `grant-role` command, run by an operator with database access, so there is nothing for this check to cover there. A future role route would take `@RecentSignIn()`.

## Consequences

- A stolen staff refresh token gives at most 12 hours of staff access through the API, and no destructive action unless the thief can also complete a sign-in. The idle timeout covers the unattended-laptop case in the console. The API does not see idleness; the 12-hour cap is its backstop.
- Moderators sign in again before suspending someone or removing content if their last sign-in was more than 10 minutes ago. Reading the queue, warning, dismissing, restoring and deciding tag requests do not ask.
- Mobile has no staff screens, so nothing changes there. Mobile tokens carry the same claim, so the rule would apply if staff screens are added.
- **UNVERIFIED, to check against the dev user pool before staff use it:**
  1. That Cognito ID tokens include `auth_time`. If they do not, every staff route refuses (fail closed) and the console locks on every visit; that would show up the first time anyone opens it.
  2. That a refreshed ID token keeps the original `auth_time`. If Cognito sets it to the refresh time, the 12-hour cap and the 10-minute window become "since the last refresh", which is weaker. The fix then is for the web to ask Cognito only for `prompt=login` tokens before a destructive action and for the API to also compare `iat`; record it in a new ADR.
  3. That managed login honours `prompt=login`. If it does not, a staff member with a live Cognito session gets a token with the old `auth_time` back and stays on the sign-in-again page; signing out first works around it.
- Federated sign-in (Google, Apple) sets `auth_time` at the Cognito sign-in, not at the provider's own sign-in. UNVERIFIED.
- The windows (15 minutes idle, 10 minutes recent, 12 hours cap) are defaults chosen here, not settled policy. They are constants in `apps/api/src/auth/recent-sign-in.ts` and `apps/web/src/lib/staff-session.ts`.

## Alternatives considered

- **Track last activity in the database and let the API enforce idleness.** Exact and client independent, but it needs a schema change and a write on every staff request. Possible later if staff use more than one client.
- **A short refresh-token lifetime for staff.** Cognito sets refresh-token lifetime per app client, not per user (UNVERIFIED), so it would need a separate staff app client and a separate sign-in path.
- **Check the timeout only in the console.** Simpler, but a staff token used directly against the API would skip it, which is what the ticket rules out.
- **`iat` instead of `auth_time`.** A refresh issues a new `iat` every hour, so it says nothing about when the person last signed in.
