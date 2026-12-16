# 0050: Event recap photos

- **Status:** Proposed (2026-12-16). Refines [0018](0018-photo-uploads-and-moderation.md) and [0029](0029-photo-checks-in-the-worker.md); relates to [0019](0019-reports-moderation-and-account-deletion.md), [0047](0047-links-first-messaging-integrations.md) and [0056](0056-removing-a-reported-event.md).
- **Scope:** the API, worker and schema (recaps PR 2). The member screens come in a separate release.

## Context

People who went to an event want to share photos from it afterwards (screen 4.14). Photos of people at a meetup can say something personal about who was there, and the people in them did not post them. The existing photo pipeline (ADR 0018, 0029) checks each upload in the worker, strips camera and location metadata, and publishes approved files under the public `public/` prefix behind the CDN. That is right for covers and avatars, which are public by design, and wrong for photos meant only for the people who were there.

## Decision

1. **Audience.** A recap photo is seen by the event's hosts and co-hosts and by the people who were there by the strict rule `wasThere` (on a paid event, only once the payment was captured). The page rule `mayViewEvent` applies first, so blocks with the host, invite-only events and drafts hold, and removed events (ADR 0056) show no photos. The uploader may also share a photo with active members of the event's community, shown 48 hours after posting, only for open events at a public venue, adults only, with no sensitive tag on the event or community. When any of that stops being true the photo falls back to guests only. All rules are pure functions in `apps/api/src/recaps/recap-policy.ts`, used by the routes and the notifier on every read.
2. **Private storage.** Approved recap files go under `recaps/<media id>.<ext>`, outside the CDN's `public/` origin path, and are read only through signed links valid for 15 minutes. The signing time is rounded down to 5 minutes so a browser can reuse a cached link. Links are never logged and never put in page metadata. The worker writes and deletes them; a purge deletes both prefixes.
3. **Take-down instead of tagging.** There are no tags, captions or face matching. Anyone who can see a photo can say "I'm in this photo": someone who was there removes it at once for their first 10 requests on an event; past that, or for a community member, it is hidden until a moderator looks, through a `photo_consent` report. A photo a moderator has already kept is only reported. The uploader learns that someone asked, never who. A person's requests are handled one at a time (an advisory lock on the person, taken before any row lock), so parallel requests can't pass the limits; their account deletion takes the same lock first, so a request in flight finishes before the account goes and one that waited is refused. Plain reports (`POST /v1/reports`) take a lock per reporter the same way, so parallel reports can't pass the daily cap of 20, each hiding a photo.
   - **Instant take-downs are reviewable.** The first one a person makes on an event files one staff report at the lowest priority (3), with no email to staff; their later instant take-downs there link to it until it is handled. The link is its own table, `recap_report_photos` (report, photo, when staff acted on it), with no person in it, so it outlives the requester's account: after an account deletion staff can still review and restore each photo. Staff see every covered photo in the queue, open each through the audited route and can restore any of them (`recapId`, `confirmAbuse`). The report stays open until staff have acted on every photo it lists, or close it with an action without `recapId`. Only staff see who filed it. (The first version of this ADR said moderators could restore a take-down; with no report filed, nobody could. Corrected 2026-12-16, before acceptance.)
   - **Requests that need a moderator are capped** at 10 per person per day (`takedown_cap_reached`); the normal report stays open to anyone in a photo.
   - **A host or co-host** who says they are in a photo removes it as a host removal: audited, and the uploader is told the host removed it.
4. **Names follow the attendance choice.** A guest's or member's view names the uploader only where `SocialGraph.canSeeAttendance` would show that the person went, so "go quietly" and friends-only hold on photos too. Hosts see names except across a block; host-team uploaders are named to everyone who can see the photo, except across a block.
5. **Moderation through the existing reports.** `recap` is a report target with its own effects for each action (dismiss, remove, warn, suspend, restore). A `photo_consent` or `safety` report hides a photo at once unless a moderator kept it. Staff see a reported photo only on request, through an audited route.
6. **Notices are inbox only.** "New photos" (at most once a day per event and person) and "your photo was taken down" go through the notifier's delivery keys, with no push or email, and are skipped for removed events.

## Consequences

- The private prefix needs its own IAM grants: the API signs reads, the worker writes and deletes (`infra/modules/environment`).
- Photos over 2^26 pixels (about 67 megapixels) are rejected for every upload, before the paid check; a 50-megapixel phone photo fits.
- A suspended uploader's photos are hidden and come back when they are restored; a deleted account's photo rows go at once and their files follow in the worker. The bucket is versioned, so storage keeps the deleted file's previous version for up to 30 days, as for every photo (the "Deleted photo versions" rule in the retention policy; how long is OQ-5). The record of who asked for a take-down goes with the account; the staff report covering their instant take-downs is kept like any other report, with its photos.
- How long removed photos and old recaps are kept is not decided (open-questions.md, OQ-5): nothing deletes them on a timer yet.
- The old release ignores the new columns, but an old Prisma client can't read the new enum values, so member screens ship as a later release than this one.

## Alternatives

- **Public files behind the CDN with unguessable names.** Simpler, but a link once shared is readable forever and can't be withdrawn when someone asks for a photo to come down.
- **Tagging people and "untag myself".** Builds a record of who was where that the people in the photos never agreed to, and untagging leaves the photo up.
- **Every take-down to a moderator first.** Safer against abuse, but leaves a photo of someone up against their wishes until staff look; the per-event limit and review of later requests cover the abuse case.
