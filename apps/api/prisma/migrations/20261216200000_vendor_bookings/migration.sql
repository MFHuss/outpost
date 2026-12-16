-- ADR 0049: asking a venue to hold the space for an event (manual connector only).
-- New tables `vendors`, `vendor_bookings`, `vendor_booking_links`, `vendor_emails`,
-- `vendor_email_opt_outs`, `vendor_muted_hosts`, their enum types, and a nullable
-- `venues.vendor_id`.
--
-- Expand only: new tables, types and one nullable column with no default, so existing
-- rows need nothing and old API and worker tasks keep working. The index on `venues` is
-- built inside the migration, which is fine while that table is small.
-- The app role reaches the new tables through the default privileges in
-- scripts/deploy/ensure-app-role.sql; no grant is needed.
--
-- Rolling-deploy hazard: an old worker deletes a message type it doesn't know
-- (sqs-consumer.ts) and marks an unknown job kind done without running it
-- (JobRunner.run). The feature therefore ships behind VENUE_REQUESTS, off outside
-- APP_ENV=local; turn it on in a later deploy, once no old worker is left. The hourly
-- sweep re-queues a request that was lost anyway.
--
-- Restore point: tag git before deploying (the deploy takes a DB snapshot).
-- Rollback: deploy the old image; the extra tables do no harm. To drop them (this
-- loses booking history):
--   ALTER TABLE "venues" DROP COLUMN "vendor_id";
--   DROP TABLE "vendor_muted_hosts", "vendor_email_opt_outs", "vendor_emails",
--     "vendor_booking_links", "vendor_bookings", "vendors";
--   DROP TYPE "vendor_link_purpose", "vendor_decline_reason", "vendor_answered_via",
--     "vendor_booking_status", "vendor_check_method", "vendor_status";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261216200000_vendor_bookings';

-- CreateEnum
CREATE TYPE "vendor_status" AS ENUM ('active', 'paused', 'suspended');

-- CreateEnum
CREATE TYPE "vendor_check_method" AS ENUM ('phone_callback', 'in_person', 'published_email');

-- CreateEnum
CREATE TYPE "vendor_booking_status" AS ENUM ('requested', 'held', 'confirmed', 'declined', 'expired', 'cancelled', 'cancelled_by_venue');

-- CreateEnum
CREATE TYPE "vendor_answered_via" AS ENUM ('link', 'dashboard');

-- CreateEnum
CREATE TYPE "vendor_decline_reason" AS ENUM ('fully_booked', 'too_big', 'closed', 'other');

-- CreateEnum
CREATE TYPE "vendor_link_purpose" AS ENUM ('answer', 'withdraw');

-- AlterTable
ALTER TABLE "venues" ADD COLUMN     "vendor_id" UUID;

-- CreateTable
CREATE TABLE "vendors" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" "vendor_status" NOT NULL DEFAULT 'active',
    "contact_email" CITEXT,
    "check_method" "vendor_check_method" NOT NULL,
    "checked_at" TIMESTAMPTZ(6) NOT NULL,
    "checked_by_user_id" UUID,
    "check_note" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_bookings" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "connector_key" VARCHAR(40) NOT NULL DEFAULT 'manual',
    "external_ref" VARCHAR(200),
    "status" "vendor_booking_status" NOT NULL DEFAULT 'requested',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "event_title" VARCHAR(80) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "party_min" INTEGER NOT NULL,
    "party_max" INTEGER NOT NULL,
    "host_note" VARCHAR(280),
    "share_host_email" BOOLEAN NOT NULL DEFAULT false,
    "ask_at" TIMESTAMPTZ(6) NOT NULL,
    "respond_by" TIMESTAMPTZ(6) NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "told_title_hash" CHAR(64),
    "send_failed_at" TIMESTAMPTZ(6),
    "answered_at" TIMESTAMPTZ(6),
    "answered_via" "vendor_answered_via",
    "decline_reason" "vendor_decline_reason",
    "venue_note" VARCHAR(280),
    "ended_reason" VARCHAR(40),
    "flagged_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendor_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_booking_links" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "purpose" "vendor_link_purpose" NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "contact_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "flagged_kinds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_booking_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_emails" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_emails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_email_opt_outs" (
    "email_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_email_opt_outs_pkey" PRIMARY KEY ("email_hash")
);

-- CreateTable
CREATE TABLE "vendor_muted_hosts" (
    "vendor_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_muted_hosts_pkey" PRIMARY KEY ("vendor_id","user_id")
);

-- CreateIndex
CREATE INDEX "vendor_bookings_vendor_id_status_starts_at_idx" ON "vendor_bookings"("vendor_id", "status", "starts_at");

-- CreateIndex
CREATE INDEX "vendor_bookings_vendor_id_created_at_idx" ON "vendor_bookings"("vendor_id", "created_at");

-- CreateIndex
CREATE INDEX "vendor_bookings_event_id_created_at_idx" ON "vendor_bookings"("event_id", "created_at");

-- CreateIndex
CREATE INDEX "vendor_bookings_venue_id_idx" ON "vendor_bookings"("venue_id");

-- CreateIndex
CREATE INDEX "vendor_bookings_status_respond_by_idx" ON "vendor_bookings"("status", "respond_by");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_booking_links_token_hash_key" ON "vendor_booking_links"("token_hash");

-- CreateIndex
CREATE INDEX "vendor_booking_links_booking_id_idx" ON "vendor_booking_links"("booking_id");

-- CreateIndex
CREATE INDEX "vendor_booking_links_expires_at_idx" ON "vendor_booking_links"("expires_at");

-- CreateIndex
CREATE INDEX "vendor_emails_sent_at_idx" ON "vendor_emails"("sent_at");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_emails_booking_id_revision_kind_key" ON "vendor_emails"("booking_id", "revision", "kind");

-- CreateIndex
CREATE INDEX "vendor_muted_hosts_user_id_idx" ON "vendor_muted_hosts"("user_id");

-- CreateIndex
CREATE INDEX "venues_vendor_id_idx" ON "venues"("vendor_id");

-- AddForeignKey
ALTER TABLE "venues" ADD CONSTRAINT "venues_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_bookings" ADD CONSTRAINT "vendor_bookings_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_bookings" ADD CONSTRAINT "vendor_bookings_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_bookings" ADD CONSTRAINT "vendor_bookings_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_booking_links" ADD CONSTRAINT "vendor_booking_links_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "vendor_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_emails" ADD CONSTRAINT "vendor_emails_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "vendor_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_muted_hosts" ADD CONSTRAINT "vendor_muted_hosts_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Written by hand (Prisma has no partial indexes or CHECK constraints).
-- At most one active booking per event: two concurrent asks cannot both win.
CREATE UNIQUE INDEX "vendor_bookings_one_active_per_event" ON "vendor_bookings" ("event_id")
  WHERE "status" IN ('requested', 'held', 'confirmed');
ALTER TABLE "vendor_bookings" ADD CONSTRAINT "vendor_bookings_party_check"
  CHECK ("party_min" >= 1 AND "party_max" >= "party_min");

