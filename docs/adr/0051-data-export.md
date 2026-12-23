# ADR 0051: Personal data export

- **Status:** Proposed (2026-12-16, awaiting Fahad's confirmation). Written from the code as built in PR 87; where it differs from the first design, the difference is listed under Decision.
- **Date:** 2026-12-16
- **Relates to:** [ADR 0008](0008-identity-tags-and-sensitive-data.md) (sensitive data), [ADR 0023](0023-private-places.md) (private places), [ADR 0043](0043-alarms-and-on-call-routing.md) (alarms). Closes the export half of SOC-APP-05 ([gaps.md](../compliance/gaps.md)) only once it is switched on, has a screen and is described in a published notice.

## Context

A person is entitled to a copy of what Outpost keeps about them (PIPEDA, normally within 30 days; UNVERIFIED). Until now that would be a manual database job. The copy must not give something away: it holds what Outpost keeps about the person plus what the app already shows them about other people, and nothing that lets them learn something the app hides (that someone blocked, muted or reported them, who invited them where the app shows no sender, the outcome of a report).

The file is itself sensitive. Every copy holds some Restricted data (blocks, reports the person filed, and optionally the street address of their private events). The classification policy asks for application-layer encryption of Restricted data; a file that a person downloads and opens cannot meet that.

Two things are not decided by engineering: how long a copy is kept (OQ-5) and whether the feature is on.

## Decision

**Requests.** `GET`, `POST`, `DELETE /v1/me/data-export` and `POST /v1/me/data-export/download`, all for a signed-in active account and all acting on the caller's own newest copy. No route takes an export id. A person gets one copy a day: a request is refused (429 `export_too_soon`, with `nextAllowedAt`) within 24 hours of one that did not fail, or after three requests of any kind in 24 hours. The refusal is checked before the old copy is touched, so a refused request never removes a ready copy. A new copy replaces the old one. A person's `data_exports` rows are locked through the user row (`FOR NO KEY UPDATE`), the same lock account deletion takes first, and a partial unique index allows one `queued` or `building` row per person, so two requests at once make one build.

**Build.** `platform.data_export_build` is handled by the worker. It claims the row only if it is `queued` or `building`, under an hour old, for an active account. It reads everything in one `RepeatableRead` transaction (30 s limit, explicit `select` lists, never a spread row), decrypts private addresses afterwards and only when the person ticked the box, renders the JSON and HTML in memory, uploads, then in one transaction marks the row `ready` (with expiry now plus the retention), queues the email and writes the audit row. If the row is gone by then (account deleted), the files are deleted. A section over 50,000 rows throws rather than send a short file. Long `IN` lists are read in chunks of 5,000 because Postgres allows 32,767 bind values in a statement. A build that gives up (45 s, a section too large, or the read transaction timing out) is marked `failed` at once, with its files deleted, instead of being retried by the queue; any other error is retried. A late message on a failed or deleted row uploads nothing and deletes anything an earlier try left.

**File.** `data.json` and `data.html`, with the same content. The contents are fixed in `apps/api/src/data-rights/export-content.ts`. Private interests are not in the file; it points to Settings. The file says in fixed sentences what it leaves out: other people's private notes, our team's notes on reports, private interests, staff lookups, secrets, and (in general words, the same in every file) who invited the person, the sender and status of invites, outcomes of reports they made, who helps host their events and what our team did about their photos. None of the sentences says that something specific was withheld about this person. Company names come from the vendor register (a unit test checks it).

**Proof of coverage.** `export-coverage.ts` lists every column of every table as exported to a section, withheld with a reason, or in a table that is left out whole. A CI test reads the live schema; a new table or column fails until someone decides. Whole tables that are withheld or not personal list their columns too, so a new column in one of them (for example a new `user_id`) also fails.

**Storage.** A private bucket, `exports/<id>/data.json` and `data.html`: AES256, no public access, TLS only, no versioning, no CDN, no CORS. The API presigns a 60-second `GET` link; the file carries `Content-Disposition: attachment` and `Cache-Control: private, no-store`. Neither the email, the notification, the audit row nor any log holds a link: they point at the page, which needs sign-in. Terraform module `infra/modules/s3-exports`; the API role can only `s3:GetObject` on `exports/*`, the worker only `s3:PutObject` and `s3:DeleteObject`; nobody can list the bucket.

**Deletion.** The app deletes a copy when its retention ends (housekeeping), when the person deletes it, and on account deletion (rows deleted after the user row update, files queued for purge for copies that are queued, building or ready, or ended within the last 7 days). Housekeeping deletes files first and changes the row only if that worked. With no bucket configured, deleting files throws, never reports success, so a copy that still exists is never marked gone. Housekeeping also deletes again, for seven days, the files of `deleted` and `failed` rows, in case a purge ended in the dead-letter queue. Once an account is deleted nothing points to its files, and Outpost keeps no personal data to find them; the dead-letter alarm and the bucket lifecycle rule are the backstops. The lifecycle rule is `ceil(retention_hours / 24) + 1` days, so it always runs after the app.

**Off until the owner decides.** The feature needs both `EXPORTS_BUCKET` and `DATA_EXPORT_RETENTION_HOURS`. The retention has no default, in the app or in Terraform. Without a retention the API answers 503 `export_retention_unset` (bucket or not), with a retention but no bucket 503 `feature_unavailable`, and `GET` says `available: false` with the reason. In Terraform one input, `data_export_retention_hours` (null by default), creates the bucket and sets both settings, and `data_export_paused` takes the retention away while keeping the bucket, as the first step of switching off ([runbook](../operations/data-export.md)). Only the export's own off code, `export_retention_unset`, is logged at warn, so switching off on purpose does not trip the error alarm. Any other 503 is still an error, `feature_unavailable` and `payments_off` included, because each also means a deploy lost a setting a live feature needs. Until the "Your data" screen shipped, a Terraform validation refused any retention value (`data_export_screen_shipped`); PR 113, which ships the screen, removed it.

**Exception to the classification policy.** Because every copy holds some Restricted data and a person downloads it, application-layer encryption is replaced by: a private bucket, AES256, TLS only, 60-second links (only a signed-in person can get a link to their own copy, but the link itself works for anyone who has it until it expires), and deletion at the end of the retention. If private interests are ever included, they must be re-encrypted for a new purpose `data_export` in the API, not by widening the worker's access to the field key.

**Departures from the first design**

- The retention is an environment setting chosen by the owner, not a fixed 48 hours; the lifecycle period follows from it. The first design had the bucket expire everything after 3 days.
- The state response carries `unavailableReason`, and a second off-state code, `export_retention_unset`.
- Suspended accounts cannot ask for a copy (the same refusals as the auth guard).
- The in-app notification text is `inbox.dataExportReady`, next to the other inbox kinds.
- The inbox row for this kind had no link until the Your data screen existed. Since PR 113 (2026-12-16) it opens `/you/settings/your-data` on the web and the app's own Your data screen on mobile, as do the push and the "ready" email.
- **The screen (PR 113).** Web `/you/settings/your-data`, mobile `your-data`. What the file holds and leaves out comes from `GET /v1/me/data-export` (`contents`: the file's section headings and its own not-included sentences), so the screen and the file cannot drift. While the feature is off the Settings entry is hidden in both apps and the page says copies aren't available yet. The download asks for the 60-second link on a tap and sends the browser straight to it (web: the same tab; mobile: the in-app browser); the link is never rendered, stored, logged or put in a page address, and the file comes as an attachment so no page opens at it. No fresh sign-in is asked for before a download: this ADR does not require one, and the link only ever reaches a signed-in person.
- A purge retry for `deleted` and `failed` rows, a gave-up build failing at once, chunked reads and the per-table column check were added after the privacy review.

## Consequences

- Nobody can use the feature yet: it is off everywhere until the owner sets the retention. The screen exists since PR 113. SOC-APP-05 stays open.
- Switching it on is a deliberate step: the owner's retention, then one Terraform input, then a manual end-to-end check (presigned `GET`, the stored attachment header and the full flow are UNVERIFIED on S3 and SeaweedFS).
- Builds run on the worker's existing `platform` queue in a 60 s visibility window. If the build time p95 passes 20 s (it is logged), exports move to their own queue.
- Every new table or column forces a decision in `export-coverage.ts`. This is the point, and it is also work for each schema change.
- A copy whose purge is lost after account deletion can stay in the bucket until the lifecycle rule removes it.
- Pending: `data_export.*` audit actions need entries in `audit-meta.ts` when that file lands from the audit-policy work; columns of tables added by other branches need entries in `export-coverage.ts`.

## Alternatives

- **Email the file.** Rejected: email is not private and the file holds Restricted data.
- **Encrypt the file for the person.** Rejected: no key the person holds, and a password they must keep is a worse failure than a short-lived link.
- **A dedicated export queue and service now.** Deferred until measured build times need it.
- **Keep a deletion record for deleted accounts.** Rejected: it would be personal data kept only to delete other personal data. The lifecycle rule is the backstop.
