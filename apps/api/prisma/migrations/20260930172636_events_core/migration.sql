-- CreateEnum
CREATE TYPE "attendance_visibility" AS ENUM ('friends', 'quiet', 'public');

-- CreateEnum
CREATE TYPE "tag_category" AS ENUM ('activity', 'culture_heritage', 'faith', 'language', 'identity', 'life_stage', 'inclusion', 'practice');

-- CreateEnum
CREATE TYPE "tag_status" AS ENUM ('active', 'pending', 'retired');

-- CreateEnum
CREATE TYPE "event_status" AS ENUM ('draft', 'open', 'confirmed', 'not_happening', 'cancelled_by_host', 'completed', 'paid_out');

-- CreateEnum
CREATE TYPE "commit_mode" AS ENUM ('threshold', 'immediate');

-- CreateEnum
CREATE TYPE "event_visibility" AS ENUM ('open', 'approval', 'invite_link');

-- CreateEnum
CREATE TYPE "location_reveal" AS ENUM ('public', 'after_approval', 'after_confirm');

-- CreateEnum
CREATE TYPE "age_category" AS ENUM ('adults', 'all_ages');

-- CreateEnum
CREATE TYPE "participation_status" AS ENUM ('requested', 'approved', 'declined', 'waitlisted', 'committed', 'hold_pending', 'held', 'hold_failed', 'captured', 'released', 'refunded', 'partially_refunded', 'cancelled', 'going', 'attended', 'no_show');

-- CreateEnum
CREATE TYPE "scheduled_job_status" AS ENUM ('scheduled', 'done', 'cancelled', 'failed');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "home_city_id" UUID;

-- CreateTable
CREATE TABLE "user_settings" (
    "user_id" UUID NOT NULL,
    "default_attendance_visibility" "attendance_visibility" NOT NULL DEFAULT 'friends',
    "quiet_by_tag_category" JSONB NOT NULL DEFAULT '{}',
    "notification_prefs" JSONB NOT NULL DEFAULT '{}',
    "weekly_digest_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_settings_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "user_interests" (
    "user_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,

    CONSTRAINT "user_interests_pkey" PRIMARY KEY ("user_id","tag_id")
);

-- CreateTable
CREATE TABLE "tags" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "category" "tag_category" NOT NULL,
    "parent_id" UUID,
    "label_i18n" JSONB NOT NULL,
    "is_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "eligibility_allowed" BOOLEAN NOT NULL DEFAULT false,
    "status" "tag_status" NOT NULL DEFAULT 'active',
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cities" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "centre" geography(Point, 4326),

    CONSTRAINT "cities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venues" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city_id" UUID NOT NULL,
    "location" geography(Point, 4326) NOT NULL,
    "google_place_id" TEXT,
    "is_public_place" BOOLEAN NOT NULL DEFAULT true,
    "accessibility" JSONB NOT NULL DEFAULT '{}',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "venues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_series" (
    "id" UUID NOT NULL,
    "host_user_id" UUID NOT NULL,
    "rrule" TEXT NOT NULL,
    "template" JSONB NOT NULL,
    "timezone" TEXT NOT NULL,
    "first_starts_at" TIMESTAMPTZ(6) NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "active_until" TIMESTAMPTZ(6),
    "paused_at" TIMESTAMPTZ(6),
    "materialized_until" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "event_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "events" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "host_user_id" UUID NOT NULL,
    "series_id" UUID,
    "title" VARCHAR(80) NOT NULL,
    "description" VARCHAR(2000) NOT NULL DEFAULT '',
    "city_id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "location_reveal" "location_reveal" NOT NULL DEFAULT 'public',
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "timezone" TEXT NOT NULL,
    "min_spots" INTEGER NOT NULL DEFAULT 1,
    "max_spots" INTEGER NOT NULL,
    "commit_mode" "commit_mode" NOT NULL DEFAULT 'threshold',
    "visibility" "event_visibility" NOT NULL DEFAULT 'open',
    "invite_link_token" TEXT,
    "guests_can_invite" BOOLEAN NOT NULL DEFAULT true,
    "verified_only" BOOLEAN NOT NULL DEFAULT false,
    "age_category" "age_category" NOT NULL DEFAULT 'adults',
    "status" "event_status" NOT NULL DEFAULT 'draft',
    "committed_count" INTEGER NOT NULL DEFAULT 0,
    "published_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_tags" (
    "event_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,

    CONSTRAINT "event_tags_pkey" PRIMARY KEY ("event_id","tag_id")
);

-- CreateTable
CREATE TABLE "event_cohosts" (
    "event_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,

    CONSTRAINT "event_cohosts_pkey" PRIMARY KEY ("event_id","user_id")
);

-- CreateTable
CREATE TABLE "participations" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "participation_status" NOT NULL,
    "invited_by_user_id" UUID,
    "attendance_visibility" "attendance_visibility" NOT NULL DEFAULT 'friends',
    "request_note" VARCHAR(280),
    "requested_at" TIMESTAMPTZ(6),
    "decided_at" TIMESTAMPTZ(6),
    "committed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "participations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_jobs" (
    "id" UUID NOT NULL,
    "event_id" UUID,
    "kind" TEXT NOT NULL,
    "schedule_name" TEXT NOT NULL,
    "run_at" TIMESTAMPTZ(6) NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "scheduled_job_status" NOT NULL DEFAULT 'scheduled',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "scheduled_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tags_slug_key" ON "tags"("slug");

-- CreateIndex
CREATE INDEX "tags_category_status_idx" ON "tags"("category", "status");

-- CreateIndex
CREATE UNIQUE INDEX "cities_slug_key" ON "cities"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "venues_google_place_id_key" ON "venues"("google_place_id");

-- CreateIndex
CREATE UNIQUE INDEX "events_slug_key" ON "events"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "events_invite_link_token_key" ON "events"("invite_link_token");

-- CreateIndex
CREATE INDEX "events_city_id_status_starts_at_idx" ON "events"("city_id", "status", "starts_at");

-- CreateIndex
CREATE INDEX "events_host_user_id_starts_at_idx" ON "events"("host_user_id", "starts_at");

-- CreateIndex
CREATE INDEX "events_series_id_starts_at_idx" ON "events"("series_id", "starts_at");

-- CreateIndex
CREATE INDEX "event_tags_tag_id_idx" ON "event_tags"("tag_id");

-- CreateIndex
CREATE INDEX "participations_user_id_status_idx" ON "participations"("user_id", "status");

-- CreateIndex
CREATE INDEX "participations_event_id_status_idx" ON "participations"("event_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "participations_event_id_user_id_key" ON "participations"("event_id", "user_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "scheduled_jobs_schedule_name_key" ON "scheduled_jobs"("schedule_name");

-- CreateIndex
CREATE INDEX "scheduled_jobs_status_run_at_idx" ON "scheduled_jobs"("status", "run_at");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_home_city_id_fkey" FOREIGN KEY ("home_city_id") REFERENCES "cities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_interests" ADD CONSTRAINT "user_interests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_interests" ADD CONSTRAINT "user_interests_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tags" ADD CONSTRAINT "tags_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "tags"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venues" ADD CONSTRAINT "venues_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_host_user_id_fkey" FOREIGN KEY ("host_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "event_series"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_tags" ADD CONSTRAINT "event_tags_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_tags" ADD CONSTRAINT "event_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "tags"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_cohosts" ADD CONSTRAINT "event_cohosts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participations" ADD CONSTRAINT "participations_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participations" ADD CONSTRAINT "participations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
