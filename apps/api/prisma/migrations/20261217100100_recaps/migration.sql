-- Event recaps (ADR 0050), part 2: photos added after an event, and who asked for
-- one to come down. Additive: the release before this one ignores the new columns
-- and tables. Tables get the app role's grants from the default privileges set by
-- scripts/deploy/ensure-app-role.sql; no grant is needed.

-- CreateEnum
CREATE TYPE "recap_audience" AS ENUM ('guests', 'community');

-- CreateEnum
CREATE TYPE "recap_removed_reason" AS ENUM ('uploader', 'host', 'person_in_photo', 'moderator');

-- CreateEnum
CREATE TYPE "recap_takedown_result" AS ENUM ('removed', 'held', 'reported');

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "photos_allowed" BOOLEAN,
ADD COLUMN     "photos_blocked_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "recaps" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "uploader_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "audience" "recap_audience" NOT NULL DEFAULT 'guests',
    "held_at" TIMESTAMPTZ(6),
    "reviewed_at" TIMESTAMPTZ(6),
    "removed_at" TIMESTAMPTZ(6),
    "removed_reason" "recap_removed_reason",
    "removed_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "recaps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recap_takedowns" (
    "recap_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "result" "recap_takedown_result" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recap_takedowns_pkey" PRIMARY KEY ("recap_id","user_id")
);

-- CreateTable
CREATE TABLE "recap_report_photos" (
    "report_id" UUID NOT NULL,
    "recap_id" UUID NOT NULL,
    "handled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recap_report_photos_pkey" PRIMARY KEY ("report_id","recap_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recaps_media_id_key" ON "recaps"("media_id");

-- CreateIndex
CREATE INDEX "recaps_event_id_created_at_idx" ON "recaps"("event_id", "created_at");

-- CreateIndex
CREATE INDEX "recaps_uploader_id_idx" ON "recaps"("uploader_id");

-- CreateIndex
CREATE INDEX "recaps_removed_at_idx" ON "recaps"("removed_at");

-- CreateIndex
CREATE INDEX "recaps_removed_by_user_id_idx" ON "recaps"("removed_by_user_id");

-- CreateIndex
CREATE INDEX "recap_takedowns_user_id_created_at_idx" ON "recap_takedowns"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "recap_report_photos_recap_id_idx" ON "recap_report_photos"("recap_id");

-- AddForeignKey
ALTER TABLE "recaps" ADD CONSTRAINT "recaps_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recaps" ADD CONSTRAINT "recaps_uploader_id_fkey" FOREIGN KEY ("uploader_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recaps" ADD CONSTRAINT "recaps_removed_by_user_id_fkey" FOREIGN KEY ("removed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recaps" ADD CONSTRAINT "recaps_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recap_takedowns" ADD CONSTRAINT "recap_takedowns_recap_id_fkey" FOREIGN KEY ("recap_id") REFERENCES "recaps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recap_takedowns" ADD CONSTRAINT "recap_takedowns_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recap_report_photos" ADD CONSTRAINT "recap_report_photos_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recap_report_photos" ADD CONSTRAINT "recap_report_photos_recap_id_fkey" FOREIGN KEY ("recap_id") REFERENCES "recaps"("id") ON DELETE CASCADE ON UPDATE CASCADE;
