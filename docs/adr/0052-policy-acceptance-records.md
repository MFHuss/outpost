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
- **Web screens (2026-12-22).** A signed-in person with a current version they haven't agreed to sees the question in place of the page they opened. The address does not change, so answering leaves them where they were going (an invite link keeps its token). They can open the full text, choose "I agree" or "Not now", open Settings, or sign out. "Not now" is a cookie with the versions it was said to: a newer version, signing out and signing in each end it. Settings and everything under it (data export, account deletion) never show the question; Settings lists what waits and what was agreed to. A page that is already open is not replaced, so a half-filled form is safe: a version published meanwhile is asked about at the next page, once the web has checked again (at most every five minutes, or on a reload). If the API can't be read, nobody is asked and nothing is recorded; if agreeing fails, the page says so and "Not now" still works. The web never asks about a version it has no text for.
- **Web sign-up (2026-12-22).** The age step shows the links and one empty box. The versions sent are the ones the page showed.
- **Deletion.** Rows are deleted with the account; the audit log keeps `policy.accepted` with the account id (owner question in open-questions.md).
- **Data export (2026-12-22).** A person's copy of their data ([ADR 0051](0051-data-export.md)) lists what they agreed to among their consents: the document, the version and the time, without the checksum.

### Publishing a version

**What the owner supplies**, for each of the two documents:

- the text, as headings with paragraphs, from a lawyer (OQ-12). The page shows plain paragraphs: no lists, links or tables yet;
- the publication date, which is the version (for example `2027-01-15`);
- from the second version on, one or two plain sentences that say what changed. Everyone who agreed to an earlier version sees them. For the first version it is an empty string;
- a yes or a correction, ideally from the same lawyer, on the sentences people agree with. They are the `policies.*` strings in `packages/i18n/locales/en.json`, mainly `statementTerms`, `statementPrivacy` and `statementBoth` ("I agree to the Terms of use and have read the Privacy notice.").

**Steps**

1. Add the text as `apps/web/src/content/policies/terms/<version>.ts` (or `privacy_notice/<version>.ts`):

   ```ts
   import type { PolicyText } from '..';

   export const text: PolicyText = {
     version: '2027-01-15',
     sections: [{ heading: '...', paragraphs: ['...', '...'] }],
   };
   ```

   and list it, last, in `POLICY_TEXTS` in `apps/web/src/content/policies/index.ts`.
2. Add `{ version, sha256, summary }`, last, to the same document in `POLICY_VERSIONS` (`packages/validation/src/policies.ts`). Put any value in `sha256` and run `pnpm --filter @outpost/web test src/content`: the failing test prints the right one.
3. Never edit or remove a version that has been published, not even a typo: add a new one.
4. Deploy the web before the API, so the page exists before anyone is asked. From the web deploy on, `/help/terms` and `/help/privacy` show the new text; people are asked once the API is out.
5. Do not publish until the mobile build that sends `acceptedPolicies` (the one with the checkbox) is in the stores, and older builds are dealt with (for example a forced update, or accepting that new sign-ups on them fail). Until then an older build gets a 409 at sign-up and cannot finish.

## Consequences

- With empty lists nobody is asked and nothing is stored; an e2e test proves it, including that sign-up, settings and the rest still work and nobody is asked.
- Publishing is a reviewed code change, which gives the version history for free.
- SOC-APP-06 stays open until a notice is published.
- The API and the records were built on 2026-12-16, the web screens on 2026-12-22. The mobile screens are a pull request of their own.
- Reminder cards on Home are not built: Settings holds what waits.

## Alternatives

- **Versions in a database table.** Editable without a deploy, but the text and its hash would then live apart from the reviewed content; rejected.
- **Blocking use until the person agrees.** Stronger proof, but locks people out of plans they already made; left as an owner question.
- **Keeping acceptance rows after deletion as proof.** The audit row already records the fact with the account id; left as an owner question.
