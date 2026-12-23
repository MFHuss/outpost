-- When the files of a recap photo its uploader deleted were queued for deletion
-- (ADR 0050). Additive: a nullable column, no backfill. Existing rows stay empty,
-- so housekeeping queues their files once more; deleting a missing file succeeds.
ALTER TABLE "recaps" ADD COLUMN "files_purged_at" TIMESTAMPTZ(6);
