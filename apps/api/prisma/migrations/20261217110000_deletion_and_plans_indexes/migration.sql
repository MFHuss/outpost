-- Additive only: indexes, no table or data changes.
--
-- Account deletion (D022) runs in one time-limited transaction. Without these,
-- clearing participations.invited_by_user_id, the ON DELETE SET NULL from a
-- deleted saved card and from each deleted photo, and the inbox clean-up each
-- read a whole table, so the time grew with the site rather than the person.
-- Plans, Hosting and Past (D023) look up the events a person co-hosts by user.
--
-- Plain CREATE INDEX: Prisma runs a migration in a transaction, where
-- CONCURRENTLY is not allowed. Nothing is deployed yet (2026-12-16); on a large
-- live database, build these CONCURRENTLY by hand first, then mark the migration
-- applied.

CREATE INDEX "participations_invited_by_user_id_idx" ON "participations" ("invited_by_user_id");
CREATE INDEX "participations_payment_method_id_idx" ON "participations" ("payment_method_id");
CREATE INDEX "events_cover_media_id_idx" ON "events" ("cover_media_id");
CREATE INDEX "communities_cover_media_id_idx" ON "communities" ("cover_media_id");
CREATE INDEX "profiles_avatar_media_id_idx" ON "profiles" ("avatar_media_id");
CREATE INDEX "event_cohosts_user_id_idx" ON "event_cohosts" ("user_id");

-- Other people's inbox rows that name a deleted person (identity/account.ts).
-- Partial: only the few kinds that name someone carry these keys. The queries
-- compare with `=`, which implies IS NOT NULL, so the planner can use them.
-- Prisma can't describe expression indexes, so they live here only.
CREATE INDEX "notifications_person_id_idx" ON "notifications" ((payload->>'personId'))
  WHERE (payload->>'personId') IS NOT NULL;
CREATE INDEX "notifications_person_username_idx" ON "notifications" ((payload->>'personUsername'))
  WHERE (payload->>'personUsername') IS NOT NULL;
