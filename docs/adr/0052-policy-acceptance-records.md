# ADR 0052: Policy acceptance records, dormant until a policy is published

- **Status:** Proposed
- **Date:** 2026-12-16
- **Relates to:** SOC-APP-06 in [gaps.md](../compliance/gaps.md), OQ-12 (legal text) in [open-questions.md](../open-questions.md), [ADR 0011](0011-age-gate-in-the-api.md) (age step), [ADR 0019](0019-reports-moderation-and-account-deletion.md) (deletion), [ADR 0057](0057-audit-log-copy-outside-the-database.md) (audit copy).

## Context

There is no record of which version of the terms of use or the privacy notice a person agreed to. The legal text does not exist yet (OQ-12): `/help/terms` and `/help/privacy` show draft notices. The mechanism has to exist before the text, so that publishing a version is a content change and not a feature build, and it must do nothing at all until then.

## Decision

- **Registry.** `POLICY_VERSIONS` in `packages/validation/src/policies.ts` lists the published versions of `terms` and `privacy_notice`, oldest first, each with its version (the publication date), the sha256 of the published text and a short summary of what changed. Both lists are empty. The API reads it through the `POLICY_REGISTRY` provider, so tests can publish fake versions.
- **Records.** `policy_acceptances` stores one row per person, document and version, with the hash of the text they were shown. Each new row also writes audit `policy.accepted` `{document, version}`. Repeats are harmless.
- **API.** `GET /v1/me` gains `policies`, one entry per published document with the version agreed to; `[]` while nothing is published. `GET /v1/me/policies` returns that plus the history; `POST /v1/me/policies` records agreement to current versions and answers 409 `policy_changed` for anything else.
- **Sign-up.** `POST /v1/onboarding/date-of-birth` takes an optional `acceptedPolicies`. Once something is published, a missing or stale list is refused with 409 `policy_changed` before the age is looked at, and nothing is stored, not even the date. In the 18+ branch the status change and the acceptance rows are one transaction. The under-18 branch stores no acceptance. While nothing is published the field is ignored, so every existing client keeps working.
- **Never blocking for people who already have an account.** Someone who has not agreed to a newer version is asked again at each sign-in and can say "Not now". Nothing is locked (owner question in open-questions.md). **Sign-up does need it:** once something is published, `POST /v1/onboarding/date-of-birth` answers 409 `policy_changed` to a request with no `acceptedPolicies` (`requireAll: true` in `identity.service.ts`), so someone on an app version that does not send the list cannot finish sign-up.
- **Deletion.** Rows are deleted with the account; the audit log keeps `policy.accepted` with the account id (owner question in open-questions.md).
- **Data export (2026-12-22).** A person's copy of their data ([ADR 0051](0051-data-export.md)) lists what they agreed to among their consents: the document, the version and the time, without the checksum.

### Publishing a version

1. Get the text from a lawyer (OQ-12).
2. Add the content file and the registry entry, with the text's sha256.
3. Deploy the web before the API, so the page exists before anyone is asked.
4. Do not publish until the mobile build that sends `acceptedPolicies` (the one with the checkbox) is in the stores, and older builds are dealt with (for example a forced update, or accepting that new sign-ups on them fail). Until then an older build gets a 409 at sign-up and cannot finish. That build is in the second pull request and does not exist yet.

## Consequences

- With empty lists nobody is asked and nothing is stored; an e2e test proves it, including that sign-up, settings and the rest still work and nobody is asked.
- Publishing is a reviewed code change, which gives the version history for free.
- SOC-APP-06 stays open until a notice is published.
- As of 2026-12-16 the API, the records and the tests are built. The screens (age-step checkbox, the agree screen, the reminder card and the history in Settings) are not; see the pull request.

## Alternatives

- **Versions in a database table.** Editable without a deploy, but the text and its hash would then live apart from the reviewed content; rejected.
- **Blocking use until the person agrees.** Stronger proof, but locks people out of plans they already made; left as an owner question.
- **Keeping acceptance rows after deletion as proof.** The audit row already records the fact with the account id; left as an owner question.
