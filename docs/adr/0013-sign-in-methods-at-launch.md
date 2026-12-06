# ADR 0013: Sign-in methods at launch: email code, Google, Apple; no phone sign-in

- **Status:** Accepted
- **Date:** 2026-09-29
- **Supersedes in part:** the sign-in method list in [ADR 0004](0004-auth-cognito.md). Cognito remains the identity provider.

## Context

ADR 0004 listed phone sign-in by SMS code. The architecture overview listed Twilio for "SMS and phone verification". Cognito sends its codes through AWS's own SMS service, not Twilio, so the plan had two SMS paths. Phone sign-in also brings per-message cost, sender registration and SMS-pumping abuse.

## Decision

- Sign-in methods at launch:
  - **email with a one-time code**;
  - **Google**;
  - **Sign in with Apple**.
- **No phone sign-in at launch.** It can be added later without a schema change.
- A phone number stays an optional profile field, used only for transactional texts.
- **One SMS provider** sends the few time-critical texts (hold failed, waitlist offer, venue booking request). Push and email are always sent as well. The provider is chosen in M3, when the first text is needed.

## Consequences

- M1 has no SMS dependency.
- Screen 1.2 drops the phone option, and screen 1.3 covers email codes only.
- Users without email access on their phone have a slightly harder first sign-in. Google and Apple cover most of them.
- A phone number used for texts must be confirmed by a code before the first text is sent. That check moves to M3.

## Alternatives considered

- **Keep phone sign-in through Cognito:** familiar to some users, but adds cost and a second SMS path from day one.
- **No SMS at all:** cheapest, but a missed "fix your card" alert costs someone their spot.
