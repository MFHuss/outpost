-- B034, ADR 0056: "Remove" on a reported event left its title and text public, and did
-- nothing to an event that had already ended. `removed_at` marks an event a moderator
-- removed, whatever its status; the event page answers 404 to everyone but staff.
-- Expand only: nullable with no default, so existing rows need nothing and the earlier
-- code, which never reads it, keeps working during a rolling deploy.
--
-- Rollback: deploy the earlier code first, then, if the column should go too:
--   ALTER TABLE "events" DROP COLUMN "removed_at";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261216091000_event_removed_at';
-- Events removed by then show again (those still to come stay cancelled): list them first with
--   SELECT id, slug FROM events WHERE removed_at IS NOT NULL;

-- AlterTable
ALTER TABLE "events" ADD COLUMN "removed_at" TIMESTAMPTZ(6);
