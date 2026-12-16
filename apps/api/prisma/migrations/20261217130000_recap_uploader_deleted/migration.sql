-- The uploader deleted a recap photo (ADR 0050, E002). Recorded even when someone
-- else took the photo down first, so staff can't restore it and it is purged once
-- no open report waits on it. Additive: a nullable column, then a backfill of the
-- photos already marked as the uploader's own deletion.
ALTER TABLE "recaps" ADD COLUMN "uploader_deleted_at" TIMESTAMPTZ(6);

UPDATE "recaps" SET "uploader_deleted_at" = "removed_at"
WHERE "removed_reason" = 'uploader' AND "uploader_deleted_at" IS NULL;
