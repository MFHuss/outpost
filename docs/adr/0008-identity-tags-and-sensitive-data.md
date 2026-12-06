# ADR 0008: Identity tags, eligibility rules and sensitive data handling

- **Status:** Accepted (design). "Only for" eligibility is gated on legal review.
- **Date:** 2026-09-29

## Context

Finding cultural, faith, language and identity communities (e.g. a Nigerian event, a Muslim women's event) is a core use case. It raises two technical concerns:
1. **Human-rights exposure** from events restricted to protected groups.
2. **Sensitive personal information:** religion, ethnicity, gender identity and orientation, under Alberta PIPA / PIPEDA.

Product design: [../product/identity-communities.md](../product/identity-communities.md).

## Decision

**Tag model.** A managed `tags` table with `id`, `category`, `label_i18n`, `status`, and `eligibility_allowed` (bool, set only after legal review). Hosts pick tags; they can't type free text. Events and communities have separate link tables for:
- `focus_tags` (descriptive);
- `eligibility_tag` (at most one, nullable; the feature flag is off until cleared).

**No exclusion semantics** exist anywhere in the model.

**Eligibility is enforced by self-attestation.** Committing to an "only for" event records an `eligibility_attestation` (user, event, tag, timestamp). The API never reads identity data to decide eligibility, and Outpost never verifies or infers it.

**A user's own identity interests are stored apart:**
- They live in their own table `user_sensitive_interests`, separate from the profile.
- Values are encrypted at the application layer with a dedicated KMS key.
- Only the Explore ranking path can read them, through a narrow service interface.
- Every read writes an audit event.
- Each value has a consent record (purpose, time, policy version).
- Deleting a value hard-deletes it; deleting the account purges everything.

**They're kept out of analytics:** no sensitive tags, community follows of sensitive communities, or eligibility attestations are sent to PostHog, Sentry or logs. A test enforces this: a denylist of fields in the telemetry scrubber.

**Visibility controls:**
- A per-community member-list setting: `public | members | hidden`.
- A per-follow `private` flag.
- A per-user default of "go quietly" by tag category.

## Consequences

- The legally riskier feature (eligibility) can launch later by flipping `eligibility_allowed` per tag once cleared, with no schema change.
- The sensitive-data design gives a clear story for a privacy review, a potential acquirer or investor diligence. It's also a good architecture write-up.
- Explore ranking has to work with or without sensitive interests (they're optional), so it relies on public signals first.

## Alternatives considered

- **Free-text eligibility rules:** impossible to moderate, and invites exclusionary wording.
- **Verifying identity attributes** (e.g. gender from ID): invasive, legally risky and unnecessary; rejected.
- **Hiding "only for" events from ineligible users:** would require knowing everyone's identity attributes; rejected by default, pending the lawyer's view.
