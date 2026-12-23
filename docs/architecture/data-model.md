# Data model

*Last updated 2026-12-16. Status: **mostly built** (see "Built so far" at the end). Brings together the entities from [vision.md](../product/vision.md), [social-model.md](../product/social-model.md), [identity-communities.md](../product/identity-communities.md), [payments.md](payments.md), [vendor-integrations.md](vendor-integrations.md) and ADRs 0005–0008. It replaces the v1 schema.*

## Conventions

| Rule | Detail |
|---|---|
| Database | PostgreSQL + PostGIS on RDS; Prisma schema and migrations ([ADR 0003](../adr/0003-backend-stack.md)); spatial columns via raw SQL |
| IDs | UUIDv7 (time-ordered), generated in the app. Public URLs use a short slug or ID, never a sequential number. |
| Time | `timestamptz` everywhere; each event also stores its IANA `timezone` (`America/Edmonton`, UTC-6 all year since 2026, [ADR 0035](../adr/0035-calgary-time-and-stale-time-zone-data.md)) |
| Money | Integer **cents** + ISO `currency` (`CAD`). Never floats. |
| Enums | Prisma enums backed by Postgres enums; every state machine below is one enum column |
| Audit columns | `created_at`, `updated_at` on every table; `deleted_at` only where soft delete is needed (noted) |
| Encryption | Columns marked 🔒 are encrypted at the application layer with a KMS data key ([ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md)) |
| Ownership | Each table belongs to one NestJS module. Modules read each other's data through services, not by joining across module tables in business logic (reporting views excepted). |
| Migrations | Expand, then contract (below). Each migration's header says how to roll it back. |

### Migrations: expand, then contract

*Added 2026-12-12 after the review of #49.* A deploy runs the migration first, then replaces API and worker tasks one at a time. For a few minutes the new schema serves the earlier code, so every migration must work with the code before it:
- **Expand in one release.** Add tables, nullable columns, or columns with a default; add enum values; add indexes. A new `NOT NULL` column needs a default (the earlier code doesn't write it), or it is added nullable and filled by the code first.
- **A new enum value ships one release before the code that writes it** (*added 2026-12-16, F015*). The earlier code still runs during the rollout and after an automatic rollback, and its Prisma client may fail on a value it doesn't know (ADR 0050 held recaps back for this reason). Release 1 adds the value and teaches readers what it means; release 2 starts writing it. The same applies to values in queue message payloads (below).
- **Contract in a later release,** once no running code uses the old shape. Drop or rename columns, tighten to `NOT NULL` without a default, remove enum values, or change a type.
- **A rename is an expand and a contract.** Add the new column, write both, backfill, switch reads, then drop the old column a release later.
- `20261212090000_payment_service_fee` broke the first rule (`NOT NULL` with no default), and `20261212110000_payment_service_fee_default` fixes it. Nothing had been deployed in between.

### When a migration times out

*Added 2026-12-16 (F014).* The migrate task opens its sessions with `lock_timeout=5s` and `statement_timeout=5min` (`apps/api/prisma.config.ts`). Without them, a migration that alters a busy table (`ALTER TABLE events ...`, a foreign key to `users`) waits behind the longest open transaction, such as a data export or a payment settle, and every later query on that table queues behind the migration: event pages, explore and joins hang for that long.

If the deploy stops at "Run database migrations" with `canceling statement due to lock timeout` or `statement timeout`:
1. Nothing new is running yet: the migration runs before the new image is applied, so the old tasks keep serving.
2. Each migration file runs as one transaction, so the failed one changed nothing (UNVERIFIED for every Prisma version: check `\d <table>` before going on). Prisma records it as failed in `_prisma_migrations`, and the next `migrate deploy` refuses to run until it is marked: `prisma migrate resolve --rolled-back <migration_name>` from the migrate task.
3. Find what held the lock (`pg_stat_activity`, `pg_locks`). A long transaction usually ends on its own; run the deploy again at a quiet moment.
4. A statement that really needs longer, such as an index on a large table, is run by hand as the migration's header describes (`CREATE INDEX CONCURRENTLY`), or with its own limits: a `DATABASE_URL` that already sets `options` is used as it is.

### Rolling deploys and the queues

*Added 2026-12-16 (F005, F013).* For a few minutes old and new workers read the same queues. A worker leaves for a newer one, hidden for two minutes and logged as a warning, anything it doesn't know: a message type, a value outside a list in a known type's payload (a new payment notice, say), or a scheduled job kind. Its job poller skips job kinds it doesn't know. After the queue's `max_receive_count` (5) receives, about ten minutes, an unknown message goes to the dead-letter queue and the DLQ alarm fires. A payload that is wrong in any other way is dropped at once with an error log, as before. So:
- Roll workers out fully within about ten minutes, or a message only the new build knows may reach the DLQ. Put it back once the new workers run ([DLQ runbook](../compliance/runbooks/dlq-redrive.md)). A job row stays `scheduled`, and the new workers' poller runs it.
- **Removing a job kind takes a release before it.** The poller never picks up a kind its build doesn't know, and nothing reports such a row, so a kind removed with rows still `scheduled` leaves them there for good. Release 1 stops scheduling the kind and keeps running it. Release 2 removes the kind from the code, and its migration cancels the rows of that kind still `scheduled` (their EventBridge schedules then fire into a job that is no longer `scheduled`, which is skipped). The cancel can't go in release 1: during its rollout the older API tasks still schedule the kind after its migration has run. If release 2 has no migration, check that no `scheduled` rows of the kind are left before deploying it.
- After a rollback, the same happens to messages and jobs only the rolled-back build knew: they end in the DLQ, or wait in `scheduled_jobs`, until it is deployed again.
- New optional payload fields are dropped by an older worker without notice. Code that must not act without a new field should use a new message type, which older workers leave alone.
- The payments queue is FIFO: a payments message left for a newer worker holds up the rest of its aggregate's group (`<aggregateType>:<aggregateId>`, a payment, a refund or a scheduled job, say) until it is handled or reaches the DLQ.

## Modules and tables at a glance

| Module | Tables |
|---|---|
| **identity** | `users`, `user_roles`, `consents` |
| **profiles** | `profiles`, `user_settings`, `user_interests`, `user_sensitive_interests` |
| **taxonomy** | `tags`, `tag_requests`, `cities` |
| **social** | `person_saves`, `friendships`, `crews`, `crew_members`, `blocks`, `invite_mutes` |
| **communities** | `communities`, `community_tags`, `community_members`, `community_announcements` |
| **events** | `event_series`, `events`, `event_tags`, `event_cohosts`, `venues` |
| **participation** | `participations`, `event_invites`, `eligibility_attestations`, `attendance_feedback` |
| **recaps** | `recaps`, `recap_takedowns`, `recap_report_photos`, `media` |
| **payments** | `payment_customers`, `payment_accounts`, `payments`, `refunds`, `transfers`, `disputes`, `ledger_transactions`, `ledger_entries`, `identity_verifications` |
| **vendors** | `vendors`, `vendor_connections`, `vendor_slots`, `vendor_bookings` |
| **notifications** | `notifications`, `push_tokens` |
| **moderation** | `reports`, `moderation_actions` |
| **platform** | `outbox_messages`, `webhook_inbox`, `scheduled_jobs`, `audit_log` |

## Core relationships

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ person_saves : saves
  users ||--o{ friendships : "is in"
  users ||--o{ crew_members : "belongs to"
  crews ||--o{ crew_members : has
  users ||--o{ community_members : follows
  communities ||--o{ community_members : has
  communities ||--o{ community_announcements : posts
  communities ||--o{ events : runs
  event_series ||--o{ events : generates
  users ||--o{ events : hosts
  venues ||--o{ events : "held at"
  events ||--o{ participations : has
  users ||--o{ participations : makes
  participations ||--o{ payments : "paid by"
  events ||--o{ event_invites : has
  events ||--o{ recaps : has
  events ||--o| vendor_bookings : "booked via"
  vendors ||--o{ vendor_bookings : fulfils
  vendors ||--o{ vendor_slots : offers
  tags ||--o{ event_tags : labels
  tags ||--o{ community_tags : labels
  ledger_transactions ||--|{ ledger_entries : "balanced by"
```

## Tables

### identity

**`users`**: the account. Kept separate from the public profile.

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| cognito_sub | text unique | Link to Cognito ([ADR 0004](../adr/0004-auth-cognito.md)) |
| email | citext unique | |
| phone_e164 🔒 | text | Optional; never shown |
| date_of_birth | date, nullable | Null until onboarding completes. The API enforces the 18+ gate ([ADR 0011](../adr/0011-age-gate-in-the-api.md)). Age is computed when needed, not stored. |
| status | enum `pending_onboarding, active, suspended, deleted` | A `pending_onboarding` user can call only the onboarding endpoints |
| locale | text | `en-CA` at launch; i18n-ready |
| home_city_id | fk cities | |
| deleted_at | timestamptz | Soft delete, then purge (see "Deletion and retention") |

**`user_roles`**: `user_id, role (moderator, admin), granted_by, granted_at`. Roles live in the database, not in Cognito ([ADR 0004](../adr/0004-auth-cognito.md)). Most users have no row. Every grant is written to the audit log.

**`consents`**: `id, user_id, purpose (enum: sensitive_interests, marketing_email, ...), policy_version, granted_at, withdrawn_at`.

**`policy_acceptances`** ([ADR 0052](../adr/0052-policy-acceptance-records.md)): `id, user_id, document (enum `policy_document`: terms, privacy_notice), version, content_sha256, accepted_at`. Unique on `(user_id, document, version)`. `version` is the publication date of the text; `content_sha256` is the hash of the text the person was shown. Empty until a notice is published. Deleted with the account (explicit `deleteMany`, listed in `ACCOUNT_DELETION_COVERAGE`); the audit row `policy.accepted` stays.

### profiles

**`profiles`** (1:1 with users)

| Column | Notes |
|---|---|
| user_id PK | |
| username | unique, URL-safe |
| display_name | First name or chosen name (required) |
| full_name | Optional |
| bio | ≤ 200 chars |
| avatar_media_id | fk media; required before first commit |
| neighbourhood | Free text or picked from a list of Calgary communities |
| pronouns | Optional |
| new_to_city_since | date, nullable ("New to Calgary" badge while recent) |
| verification_status | enum `none, pending, verified, failed`; mirrors `identity_verifications` |
| open_to_plans_text, open_to_plans_until | Status visible to all friends ([social-model.md](../product/social-model.md)) |

**`user_settings`**: `user_id PK`, plus:
- `default_attendance_visibility` (enum `friends, quiet, public`; default `friends`);
- `quiet_by_tag_category` (jsonb, e.g. `{"faith": true}`);
- `notification_prefs` (jsonb);
- `weekly_digest_opt_in` (bool, default false).

**`user_interests`**: `user_id, tag_id`. **Non-sensitive** tags only (activities, life stage). They can be shown on the profile.

**`user_sensitive_interests`** 🔒: `id, user_id, tag_ciphertext, consent_id, created_at`.
- For culture, faith, identity and language tags a user chose privately.
- Read only by the Explore ranking service; every read is audit-logged.
- Hard-deleted on removal ([ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md)).

### taxonomy

**`tags`**

| Column | Notes |
|---|---|
| id, slug | `nigerian`, `pottery`, `held-in-punjabi`, `beginner-friendly` |
| category | enum `activity, culture_heritage, faith, language, identity, life_stage, inclusion, practice` |
| parent_id | Hierarchy (Nigerian → African; Pickleball → Racket sports) |
| label_i18n | jsonb `{ "en": "Nigerian" }` |
| is_sensitive | true for culture, faith, identity and language. Drives privacy rules and the analytics scrubber. |
| eligibility_allowed | false until legal review clears the tag for "only for" use |
| status | enum `active, pending, retired` |

**`tag_requests`**: `id, requested_by, proposed_label, category, reason, status, reviewed_by`.

**`cities`**: `id, name, province, country, timezone, centre (geography point)`. Calgary only at launch; multi-city ready.

### social

**`person_saves`**: one-way "save this person".

| Column | Notes |
|---|---|
| saver_id, saved_id | PK together; check saver ≠ saved |
| met_at_event_id | Nullable: "You met Sam at Pottery Night" |
| created_at | |

When A saves B and B has saved A, the service creates a **`friendships`** row (`user_low_id, user_high_id, since`; the pair is ordered so each friendship appears once). If either removes their save, the friendship row is deleted. Saving someone from their profile notifies them. That's the "friend request".

**`crews`**: `id, owner_id, name`. **`crew_members`**: `crew_id, user_id, added_at` (members must be friends of the owner).

**`blocks`**: `blocker_id, blocked_id, created_at`. Blocking hides both users from each other everywhere, removes any friendship and prevents joining the same approval-required events.

**`invite_mutes`**: `user_id, muted_user_id`. Stops event invites from that person.

### communities

**`communities`**

| Column | Notes |
|---|---|
| id, slug, name, description | |
| city_id, neighbourhood | |
| cover_media_id | |
| join_policy | enum `open, request` |
| member_list_visibility | enum `public, members, hidden` |
| chat_link | Nullable `varchar(300)`. Members only. Since 2026-12-11 a link must pass the link type registry to be saved or shown; an older link that fails it is kept but not shown ([ADR 0047](../adr/0047-links-first-messaging-integrations.md)). |
| status | enum `active, suspended, archived` |
| created_by | |

**`community_tags`**: `community_id, tag_id` ("focused on" tags).

**`community_members`**

| Column | Notes |
|---|---|
| community_id, user_id | PK |
| role | enum `owner, host, member` |
| status | enum `active, pending, removed, declined`. `declined` is a request a host turned down; the person can ask again 30 days later (2026-12-16) |
| private_follow | bool: hides this membership from everyone but the user |
| joined_at | when the row took its status: joined, asked, or was declined |

"Regular" (3+ events attended) is **derived** from participations, not stored.

**`community_announcements`**: `id, community_id, author_id (must be owner or host), body (≤ 500), created_at, deleted_at`.

### events

**`venues`**: `id, name, address, city_id, location (geography point, GIST index), google_place_id, is_public_place, accessibility (jsonb: step_free, accessible_washroom, ...), vendor_id nullable`.

**`event_series`**: recurring events (≥ 60% of launch supply is meant to be recurring).
- Columns: `id, host_user_id, community_id, rrule (RFC 5545), template (jsonb of event fields), active_until`.
- The template holds the host's three texts (`host_note`, `arrival_note`, `day_plan` below) and each new date copies them. A template saved before 2026-12-23 has none.
- A scheduled job creates concrete `events` a few weeks ahead. Every occurrence is a normal event with its own spots, go/no-go and payments.

**`events`**

| Column | Notes |
|---|---|
| id, slug | |
| host_user_id, community_id (nullable), series_id (nullable) | |
| title (≤ 80), description (≤ 2,000), cover_media_id | |
| city_id | |
| venue_id **or** custom_location_name + custom_location 🔒 (point) + custom_address 🔒 | Exactly one of venue or custom (check constraint) |
| location_reveal | enum `public, after_approval, after_confirm`. Events with strangers must use a public venue until confirmed ([vision.md](../product/vision.md#trust-and-safety-launch)). |
| starts_at, ends_at, timezone | |
| min_spots, max_spots | check `1 ≤ min ≤ max` |
| go_no_go_at | Required for paid events with a minimum; optional for free |
| commit_mode | enum `threshold, immediate` ([payments.md](payments.md)) |
| price_cents, currency, fee_bps | `fee_bps` is the service fee in basis points |
| all_in_price_cents | Computed at publish and frozen: the only price users see (drip-pricing rules) |
| refund_policy | enum `none, half, full_until_48h` |
| visibility | enum `open, approval, invite_link` |
| invite_link_token | Random; rotating it invalidates old links |
| guests_can_invite | bool; default true for `open`, false otherwise |
| verified_only | bool |
| age_category | enum `adults, all_ages` (only `adults` usable at launch; `teens` added later) |
| eligibility_tag_id | Nullable fk tags; only usable when `tags.eligibility_allowed` ([ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md)) |
| status | See state machine below |
| committed_count | Kept in the same transaction as participation changes (see "Capacity") |
| published_at, confirmed_at, cancelled_at, cancel_reason | |
| chat_link | Nullable `varchar(300)`. The after-event group chat link ([ADR 0047](../adr/0047-links-first-messaging-integrations.md)). Returned only to hosts and co-hosts, and to people who attended once the event has ended; null for everyone else. Cleared on cancellation, moderation removal, and the suspension or account deletion of the host or of the person who set it (on every event, past ones included; lifting the suspension does not restore it). Attendees see it only while the host and the setter both have active accounts, the setter still hosts or co-hosts the event, and there is no block either way between the viewer and the setter (or the host). A WhatsApp link is stored without its query string. |
| chat_link_set_by_user_id | Nullable FK to users, `ON DELETE SET NULL`, indexed. Who set `chat_link` (the host or a co-host); null when there is no link. Set when a new link is saved, kept when the same link is saved again, cleared with the link. A link with no setter is shown to the hosts only. A co-host who stops being one no longer has their link shown; any route that removes a co-host must clear the link they set. |
| host_note | Nullable `varchar(80)`. The host's note, one line, as public as the title: on every card and the page ([ADR 0062](../adr/0062-your-week-and-plain-look.md)). Cleared when the host deletes their account, on past events too. |
| arrival_note | Nullable `varchar(280)`. It may describe a private place, so the event page returns it only where the exact place is returned (`canSeeExactPlace`: everyone for a venue shown publicly, otherwise hosts and people who are going or went), and to staff on a reported or removed event, audited as `admin.event_evidence_read`. Never in a list, search, calendar file, email, push message or a guest's data export. Stored as plain text, unlike the private address, which is encrypted ([data classification](../compliance/policies/data-classification-and-retention.md)). Cleared with the private place by `purgePrivatePlaces`: when the event is cancelled (by the host or with a suspension), when a paid event misses its go/no-go, and on every event of a host who deletes their account. Also cleared by an edit that replaces a private place (with a venue or another address), or shows a hidden place to everyone, without sending a note. A series edit does not put a note on a date shown to everyone when the series hides its place (`arrivalNoteKept` lists those dates). Kept, for staff, on a removal ([ADR 0056](../adr/0056-removing-a-reported-event.md)). |
| day_plan | Nullable `varchar(400)`. How the day goes: up to 6 lines of 60 characters joined by `\n`, returned as an array. As public as the title, and kept with the description on past events. |

**`event_tags`**: `event_id, tag_id` (activity, focus and inclusion tags).

**`event_cohosts`**: `event_id, user_id`. Co-hosts can manage the event; the payout still goes to the host.

### participation

**`participations`**: one row per person per event (unique `event_id, user_id`).

| Column | Notes |
|---|---|
| id, event_id, user_id | |
| status | See state machine below |
| invited_by_user_id | Nullable; host sees "Invited by Maya" |
| attendance_visibility | enum `friends, quiet, public`; defaults from `user_settings`, plus the tag-category quiet rule |
| waitlist_position, offer_expires_at | For waitlist offers |
| stripe_payment_method_id | Saved at commit (SetupIntent) |
| amount_cents | Frozen price at commit: all in, or the host's price alone on a rejoin that carries an earlier fee ([payments.md](payments.md#leaving-and-rejoining)) |
| requested_at, committed_at, cancelled_at | |

**`event_invites`**: `id, event_id, from_user_id, to_user_id, status (sent, accepted, dismissed), created_at`.
- Unique on `(event_id, from_user_id, to_user_id)`.
- The service enforces: sender is host or participant, `guests_can_invite` is on, the two are friends, no mute, and the daily cap.

**`eligibility_attestations`**: `id, user_id, event_id, tag_id, attested_at`. Written when committing to an "only for" event.

**`attendance_feedback`**: `participation_id PK, would_go_again (bool), private_note`. Private; feeds host quality signals, never shown publicly.

### recaps and media

**`media`**: `id, owner_id, s3_key, mime, width, height, thumbhash, moderation_status (pending, approved, rejected), created_at`. Every upload (avatar, cover, recap) is checked before anyone else can see it.

**`recaps`** (built 2026-12-16, [ADR 0050](../adr/0050-event-recap-photos.md)): `id, event_id, uploader_id, media_id (unique), audience (guests, community), held_at, reviewed_at, removed_at, removed_reason (uploader, host, person_in_photo, moderator), removed_by_user_id, uploader_deleted_at, files_purged_at, created_at, updated_at`. `uploader_deleted_at` records the uploader's deletion even when someone else took the photo down first; such a photo is never restored and is purged once no open report waits on it (the row goes with it, unless someone else removed it first: then only its files go and the row stays, still counted against her limit). `files_purged_at` is set when those files are queued for deletion; housekeeping queues the ones still empty (as of 2026-12-16). The uploader must have been there (or be on the host team). The state is derived: checking or rejected from the media row, then held, removed or visible. No captions. Files live privately under `recaps/` in the media bucket. `events` gains `photos_allowed` (null is the default for the event) and `photos_blocked_at` (set when staff remove the event).

**`recap_takedowns`** (replaces the planned `recap_hidden_people`; there is no untagging, a photo comes down instead): `recap_id, user_id (PK together), result (removed, held, reported), created_at`. Who asked for a photo to come down; restricted, no route returns it to anyone but staff (and the person, in their own data export). `result` is what the person was told, returned again on a repeat. Deleted with the person's account.

**`recap_report_photos`**: `report_id, recap_id (PK together), handled_at, created_at`. The photos an instant take-down removed, under the one low-priority staff report that covers the person's instant take-downs on that event, so staff can review and restore each. No person in it, so it outlives the requester's account. `handled_at` is set when staff act on the photo; the report closes when every photo has one, or when staff act on the report without `recapId`.

Recaps are deleted, not anonymised: a deleted account's photos go with its media (files deleted by the worker; storage keeps a deleted file's previous version up to 30 days, as for every photo), and its take-down requests are deleted (the photos stay down, and a staff report covering them keeps its `recap_report_photos`).

### payments ([payments.md](payments.md), [ADR 0005](../adr/0005-payments-model.md))

| Table | Columns / notes |
|---|---|
| `payment_customers` | `user_id PK, stripe_customer_id` |
| `payment_accounts` | `id, owner_type (user, vendor), owner_id, stripe_account_id, status (onboarding, restricted, active), payouts_enabled`. Stripe Connect Express accounts. |
| `payments` | `id, participation_id, stripe_payment_intent_id, amount_cents, currency, status (requires_action, held, captured, canceled, failed), hold_expires_at, idempotency_key, created_at`. A participation can have several (a failed hold, then a retry). |
| `refunds` | `id, payment_id, stripe_refund_id, amount_cents, reason, status` |
| `transfers` | `id, event_id, payment_account_id, stripe_transfer_id, part (early, final), amount_cents, status, created_at`. `early` is the capped payout to trusted hosts at confirmation ([ADR 0014](../adr/0014-host-payout-timing.md)). |
| `disputes` | `id, payment_id, stripe_dispute_id, amount_cents, status, reason, evidence_due_by` |
| `ledger_transactions` | `id, kind (capture, refund, transfer, early_transfer, transfer_recovery, fee, dispute, adjustment), event_id, occurred_at, idempotency_key unique` |
| `ledger_entries` | `id, transaction_id, account (text, e.g. payable:acct_123), amount_cents (signed), currency`. A deferred constraint trigger checks that each transaction's entries sum to zero. Append-only; corrections are new transactions. |
| `identity_verifications` | `id, user_id, stripe_verification_session_id, status, verified_at`. Store no ID images or document data; Stripe keeps those. |

### vendors ([vendor-integrations.md](vendor-integrations.md))

| Table | Columns / notes |
|---|---|
| `vendors` | `id, name, status, commission_bps, payment_account_id, contact_email, contact_phone 🔒` |
| `vendor_connections` | `id, vendor_id, connector_key (manual, square, bookeo, ...), credentials_secret_arn (Secrets Manager), status, last_synced_at` |
| `vendor_slots` | `id, vendor_id, venue_id, starts_at, ends_at, min_party, max_party, price_cents, status (open, held, booked, expired)`. Group slots venues post. |
| `vendor_bookings` | `id, event_id unique, vendor_id, connector_key, external_ref, status (requested, held, confirmed, declined, cancelled, mismatch), confirm_token_hash, last_reconciled_at` |

**As built for venue booking requests (2026-12-16, [ADR 0049](../adr/0049-venue-booking-requests.md), manual connector only).** The plan above stays the target; this is what exists:

| Table | Columns / notes |
|---|---|
| `vendors` | `id, name, status (active, paused, suspended), contact_email, check_method, check_note, checked_at, checked_by_user_id`. Staff check the contact before it is used. |
| `vendor_bookings` | One active booking per event (partial unique index). `status (requested, held, confirmed, declined, expired, cancelled, cancelled_by_venue), revision (at most 4), ask_at, respond_by, sent_at, event_title, host_note, party_min, party_max, starts_at, ends_at, ended_reason, flagged_at, told_title_hash`. A copy of what the venue was asked; `told_title_hash` is the name the venue was last sent, so a rename back to it sends nothing. |
| `vendor_booking_links` | `booking_id, revision, purpose (answer, withdraw), token_hash (sha256, never the token), contact_hash (emailHash of the address the email went to), flagged_kinds, expires_at, used_at, revoked_at`. A "Something wrong?" choice acts on `contact_hash`, not the current contact, and once per link and kind. |
| `vendor_emails` | `booking_id, revision, kind`, unique together: one notice per revision and kind. A rename can repeat within a revision, so its kind is `rn:<message hash>:<title hash>`; these rows also count renames against the daily cap. |
| `vendor_email_opt_outs` | `email_hash`. Only "stop emails" adds to it. |
| `vendor_muted_hosts` | `vendor_id, user_id`. Added by "bad request". |

### notifications

**`notifications`**: `id, user_id, kind, payload (jsonb), read_at, created_at`. This is the in-app inbox. Push, email and SMS sends go through the outbox.

**`push_tokens`**: `id, user_id, expo_push_token, platform, last_seen_at`.

### moderation

**`reports`**: `id, reporter_id, target_type (user, event, community, recap, announcement), target_id, reason (harassment, hate, spam, fraud, safety, tag_misuse, photo_consent, other), details, priority (derived; hate, safety and photo_consent first at 0; 3 for the report covering someone's instant recap take-downs, so it never crowds the queue), status (open, in_review, actioned, dismissed), assigned_to, resolved_at`.

**`moderation_actions`**: `id, target_type, target_id, action (warn, remove_content, suspend, ban, restore), actor_id, reason, created_at`.

### platform ([ADR 0006](../adr/0006-async-and-scheduling.md))

| Table | Columns / notes |
|---|---|
| `outbox_messages` | `id, aggregate_type, aggregate_id, message_type, payload, created_at, published_at, attempts`. Written in the same transaction as the change. |
| `webhook_inbox` | `id, provider (stripe, square, ...), external_event_id, payload, received_at, processed_at, error`. Unique on `(provider, external_event_id)`. |
| `scheduled_jobs` | `id, event_id, kind (hold_window, go_no_go, reminder_24h, reminder_2h, recap_prompt, early_payout, payout, series_materialize), schedule_name, run_at, status`. Mirrors EventBridge schedules so they can be updated or cancelled when a host edits times. |
| `audit_log` | `id, actor_id, action, subject_type, subject_id, metadata, at`. Records sensitive reads, admin actions and money movements. Append-only: UPDATE, DELETE and TRUNCATE are refused by triggers. |
| `audit_log_unshipped` | `audit_id (pk), queued_at`. One row per audit row not yet copied to the log stream, filled by a trigger on `audit_log` and emptied by the worker's audit shipper ([ADR 0057](../adr/0057-audit-log-copy-outside-the-database.md)). No foreign key, so the append-only table gains no dependent lock. Normally near empty; cleared by the shipper, not by a purge job. |
| `data_exports` | `id, user_id, status (queued, building, ready, failed, expired, deleted), include_addresses, requested_at, ready_at, expires_at, ended_at, json_bytes, html_bytes, counts (numbers only, never content), downloads` ([ADR 0051](../adr/0051-data-export.md)). One row per request for a copy of someone's data; the files themselves are in the private exports bucket under `exports/<id>/`. A partial unique index (`data_exports_one_active_per_user`) allows one `queued` or `building` row per person. Account deletion deletes the rows explicitly (not through the foreign key's cascade) and, in the same transaction, queues the files for deletion for copies that may still have some: queued, building or ready, or ended within the last 7 days. |

## State machines

**Event `status`**

```
draft ──publish──► open ──min met at go/no-go──► confirmed ──ends──► completed ──payouts done──► paid_out
                    │                              │
                    ├──min not met at go/no-go──► not_happening
                    └──host cancels──► cancelled_by_host ◄──host cancels──┘
```

Free events without a go/no-go go `open → completed`. Immediate-mode events publish straight to `confirmed`.

**Participation `status`**

```
requested ──host approves──► approved ──commit──► committed
    └──host declines──► declined
waitlisted ──spot offered and accepted──► committed

committed ──hold window opens──► hold_pending ──hold succeeds──► held ──go──► captured ──(refund)──► refunded / partially_refunded
                                     │                            └──no-go──► released
                                     └──hold fails──► hold_failed ──fixed in time──► held
                                                           └──not fixed──► released
committed / hold_pending / held ──attendee cancels before go/no-go──► cancelled

Free events: going ──► attended | cancelled | no_show
Paid events:  going ──event ends, payment captured──► attended
              going ──event ends, payment not captured──► stays going ──captured later──► attended
```

**Who went (OQ-21, decided 2026-12-16).** The completion job (`event_complete`) marks a person `attended` on a free event when they are `going`, and on a paid event only when their payment is `captured`. Someone whose payment was still open stays `going` on the finished event; the after-event job (`pay_after_event`, [payments.md](payments.md)) captures or closes it, and a capture that lands then marks them `attended`. A capture that fails leaves them `going` with `capture_failed`. Two rules in `apps/api/src/events/event-view.ts` read this, so no reader has to work it out: `wasThere` (strict: the event ended and wasn't called off, and the person attended a free event or holds a captured paid spot; it opens the chat link and the after-event panel, and the API returns it as `viewer.wasThere`) and `countsAsThere` (lists and totals: `going` or `attended`, plus a captured payment once a paid event has ended). A refund after the event ends both for that person; their status stays `attended`, so it still counts towards "regular".

This is the single source for both state machines; [payments.md](payments.md) refers here.

**Who may change state:**
- **Transitions a user starts** (request, approve, commit, cancel, publish) run in the request's database transaction and write an outbox message.
- **Transitions driven by time or by a provider** (hold, go/no-go, capture, release, payout, webhook results) run **only** in idempotent worker handlers keyed by `(aggregate_id, transition)`.
- Short-notice events are the one overlap: the hold is placed during the commit request, while the customer is present, and the worker confirms the result from the webhook.

**Go/no-go counts participants in `held`,** not `committed_count`. A person whose card failed does not count toward the minimum.

## Capacity and concurrency

- A commit runs in one transaction:
  1. `SELECT ... FOR UPDATE` on the event row;
  2. check capacity and status;
  3. insert or update the participation;
  4. increment `committed_count`;
  5. write the outbox message.

  This prevents overbooking without a distributed lock.
- Waitlist offers expire via `scheduled_jobs`; the next person is offered the spot in the same way.

## How Home and Explore are queried

- **Home** is computed **when read** at MVP scale (no stored feed table):
  - friends' participations in upcoming events, filtered by `attendance_visibility` and blocks;
  - plus events and announcements from followed communities;
  - ordered by time, cursor-paginated.

  If it gets slow, add a `feed_items` table filled when content is written. That's a documented later step.
- **Popular in Calgary this week** is a materialized view refreshed hourly: commits in the last 7 days plus repeat attendance, per city.
- **Related communities** is a materialized view of co-membership counts, refreshed nightly, **excluding private follows**.
- **Nearby** uses PostGIS `ST_DWithin` on venue or custom location, with a GIST index.

## Key indexes

- `events (city_id, status, starts_at)`
- GIST on `venues.location` and `events.custom_location`
- `participations (user_id, status)`
- `participations (event_id, status)`
- `community_members (user_id) WHERE status = 'active'`
- `friendships (user_low_id)`, `friendships (user_high_id)`
- `notifications (user_id, created_at DESC) WHERE read_at IS NULL`
- `outbox_messages (created_at) WHERE published_at IS NULL`

## Deletion and retention

- **Account deletion:**
  - the profile, sensitive interests, saves, friendships, crews, push tokens and media are purged;
  - participations are anonymized (user shown as "Former member"); recaps are deleted with the person's media, and the bucket keeps a previous version for up to 30 days;
  - the `age_waitlist` entry under their email (joined at 17) is deleted in the same transaction, before the email is replaced. It has no user id, so the schema check over user-id columns can't see it; it is listed in `ACCOUNT_DELETION_COVERAGE.clearedByEmail` (`apps/api/src/identity/account.ts`);
  - a community they ran alone is archived; a community that still has other active hosts stays, and if no other owner is left the longest-standing active host becomes owner (OQ-40);
  - saved cards are deleted here and detached at the payment provider by a worker, with retries ([payments.md](payments.md#key-rules); added 2026-12-22). Until then the card's `scheduled_jobs` row holds the provider's id for it. It is cleared once the card is detached; after the last failed try it stays until a person clears it ([payments-alarms.md](../operations/payments-alarms.md#card-detach-given-up));
  - **financial records** (payments, ledger, refunds, transfers) are kept with a pseudonymous reference for the legally required period. That's about 6 years for CRA records (UNVERIFIED; confirm with the accountant).
- **Data export and venue requests:** a host's own venue requests (their note, the venue's answer) are in their data export under `events.vendorRequests`. `vendor_muted_hosts` rows are removed on account deletion, and the export leaves out that table, `vendor_booking_links`, `vendor_emails` and the venue contact (`apps/api/src/data-rights/export-coverage.ts`).
- **Data export copies** are deleted by the app when their retention ends (`DATA_EXPORT_RETENTION_HOURS`, set by the owner, OQ-5), when the person deletes them, and on account deletion. The bucket's lifecycle rule is a backstop one day later. A copy whose deletion message is lost after the account is gone has no row left to retry from; the dead-letter alarm and the lifecycle rule cover that case ([operations/data-export.md](../operations/data-export.md)).
- **Sensitive interests** are hard-deleted immediately on removal or when consent is withdrawn.
- **Webhook inbox and outbox** rows older than 90 days are purged. Outbox rows that gave up after 20 attempts (about two hours of retries with backoff, as of 2026-12-16) are purged after 30 days (security review WRK-14). The **audit log** is kept for 2 years (to confirm).

## Open questions

- **Tax.** No table has tax columns yet. Once the accountant settles who charges GST, add nullable `tax_cents` to `events`, `participations`, `payments` and `refunds`, and a `tax` ledger account. Decide before the first M3 migration so payment tables are not migrated twice.
- Description length: 2,000 characters proposed.
- Should a community require its own `payment_account`, so money goes to the club rather than an individual host? Useful for associations; proposed for after the MVP.
- "No-show" tracking for free events: record it at all? It affects trust signals and could feel punitive.

## Built so far

*As of 2026-12-16.* The Prisma schema in `apps/api/prisma/schema.prisma` is the working copy. Differences from the design above:

- **identity, profiles, taxonomy, events, participation, social, communities, payments, notifications, moderation and platform** exist. **recaps**, **vendors** (the manual venue-booking connector, [ADR 0049](../adr/0049-venue-booking-requests.md)) and data exports ([ADR 0051](../adr/0051-data-export.md)) exist too. **Not built:** `eligibility_attestations` ("only for" eligibility waits on legal review, [ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md)) and `identity_verifications` (M5), so neither table exists. Tax columns wait on the accountant ([ADR 0030](../adr/0030-paid-participation-model.md)).
- **Private places** (2026-12-06, [ADR 0023](../adr/0023-private-places.md)): `events.venue_id` is nullable, and `event_private_places` (`event_id`, `address_enc` 🔒, `area_name`, `area_lat`, `area_lng` rounded to 2 decimals) holds a host's own address. This replaces the `custom_location` / `custom_address` columns sketched above. A recurring event can't use one yet.
- **`location_reveal`** is `public` or `after_approval` in the API; `after_confirm` needs paid events.
- **`scheduled_jobs`** gained `attempts` and `last_error`. Job kinds so far: `reminder_24h`, `reminder_2h`, `event_complete` ([ADR 0017](../adr/0017-scheduled-jobs.md)).
- **`processed_messages`** (new): message ids the worker has handled, so a second SQS delivery is skipped. Purge after 90 days, like the outbox. Since 2026-12-11 a row is a claim first (`done = false`) and is marked done when the handler finishes (security review WRK-3).
- **`notification_deliveries`** (2026-12-11): one row per message, recipient and kind of notice, so a message handled again doesn't notify anyone twice. Purged after 90 days; cleared on account deletion.
- **`event_series`** stores `first_starts_at`, `duration_minutes`, `paused_at` and `materialized_until` alongside the rule and template.
- **Payments (M3, 2026-12-11).** Migration `20261211150000_payments` adds the payment columns to `events` (price, fee, all-in price, refund policy, go/no-go, confirmed at) and the tables `payment_customers`, `payment_methods` (saved cards for screen 9.4: brand, last four digits, expiry, default), `payment_accounts` (with `trusted_override` for founding hosts), `payments`, `refunds`, `transfers`, `disputes`, `ledger_transactions`, `ledger_entries`, `webhook_inbox` and `reconciliation_runs`. Differences from the design above:
  - **The paid state machine lives in `participations.payment_state`,** not in `status` ([ADR 0030](../adr/0030-paid-participation-model.md)). `status` stays `going` for anyone with a spot, paid or free; the paid values in the `participation_status` enum are unused.
  - `participations` also gained `amount_cents`, `payment_method_id` (our `payment_methods` row, not Stripe's id), `waitlist_position`, `offer_expires_at` and `hold_fix_by`.
  - `payments` has `event_id`, `attempt`, `failure_code`, `fee_cents` (Stripe's processing fee), `service_fee_cents` (Outpost's fee inside the amount, added 2026-12-12 for the rejoin rule), the charge id and `capture_before`; `refunds` records the fee part of each refund and has an `awaiting_refill` status; `transfers` has `reversed_cents` and is unique per event and part.
  - The ledger is enforced in the database: entries must balance per transaction (deferred trigger), rows are append-only (triggers plus revoked grants), and each money movement has one idempotency key ([ADR 0031](../adr/0031-payments-ledger.md)).
  - `identity_verifications` is not built (screen 9.5 is M5).
  - **Transfers whose outcome is unknown** (2026-12-12, [ADR 0048](../adr/0048-transfer-outcome-unknown-and-sweeper.md)): `transfer_status` gained `sending` (a call may have been made) and `reversing` (a reversal of `reversal_cents` was asked for), and `transfers.reversal_cents` was added (`20261212100000_transfer_outcome_unknown`). `20261212120000_transfer_pending_rows_to_sending` moves rows left `pending` by the earlier code to `sending`, so they are asked about before anything else is done with them. `20261213090000_transfer_failed_unseen_at` adds `transfers.failed_unseen_at`, set when such a row is dropped because the provider had no record of it, so it is looked up once more a day later (PR #57).
  - **No tax columns,** on purpose: the accountant hasn't answered. They will be added as nullable columns, with a `tax` ledger account, without rewriting anything.
- **Chat links (2026-12-11, [ADR 0047](../adr/0047-links-first-messaging-integrations.md)).** Migration `20261212130000_event_chat_link` adds `events.chat_link` and `events.chat_link_set_by_user_id` (FK to users, `ON DELETE SET NULL`, indexed) and prints a count of community chat links on hosts outside the registry (a `NOTICE`; nothing is changed). The registry is `CHAT_LINK_TYPES` in `packages/validation/src/chat-links.ts`.
- **Removed identities (2026-12-16, PR #66).** Migration `20261216090000_removed_identities` adds `removed_identities` (`sub_hash` CHAR(64) primary key, `removed_at`, indexed on `removed_at`). Account deletion and the under-18 removal record a SHA-256 of the identity provider's subject and the time, and the API refuses a token for that subject issued before then, so a token from before the removal cannot create a new account with the same email. The worker's housekeeping deletes rows after `REMOVED_IDENTITY_RETENTION_DAYS` (15). Expand only.
- **Migrations in order since #66** (all expand only, so each works with the code before it): `20261216200000_vendor_bookings`, `20261217090000_data_exports`, `20261217100000_recap_enum_values` (new `report_target`, `report_reason` and `media_purpose` values, in a migration of their own because Postgres cannot use a new enum value in the transaction that adds it), `20261217100100_recaps`, `20261217110000_deletion_and_plans_indexes` (indexes only), `20261217120000_membership_declined` (the `declined` membership status), `20261217130000_recap_uploader_deleted` and `20261217140000_recap_files_purged`. The tables and columns are described in the sections above.
- **Removed events (2026-12-16, PR #66, [ADR 0056](../adr/0056-removing-a-reported-event.md), Proposed).** Migration `20261216091000_event_removed_at` adds nullable `events.removed_at`, set when a moderator removes an event whatever its status. Removed events are left out of a person's plans and the event page answers 404 to everyone but staff; a moderator's restore clears it. Expand only.
- **Audit integrity and policy acceptance (2026-12-22, PR #85, [ADR 0057](../adr/0057-audit-log-copy-outside-the-database.md), [ADR 0052](../adr/0052-policy-acceptance-records.md), both Proposed).** Migration `20261222090000_audit_integrity` adds `BEFORE TRUNCATE` triggers on `audit_log`, `ledger_transactions` and `ledger_entries`, the table `audit_log_unshipped` and an `AFTER INSERT` trigger on `audit_log` that queues each row (existing rows are backfilled). Migration `20261222090100_policy_acceptances` adds the `policy_document` enum and `policy_acceptances`. Both are additive. Retention of `audit_log` by age is not built.
- **Host texts (2026-12-23, [ADR 0062](../adr/0062-your-week-and-plain-look.md)).** Migration `20261223090000_event_notes` adds nullable `events.host_note`, `events.arrival_note` and `events.day_plan`: no default, index or backfill, so the table is not rewritten and the code before it keeps working. The limits and the refusal of links are in `packages/validation/src/events.ts`. Home gained `picks`, worked out on read and stored nowhere.
