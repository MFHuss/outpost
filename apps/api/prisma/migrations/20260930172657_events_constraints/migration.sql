-- Spatial indexes for "near me" queries (data-model.md, Key indexes).
CREATE INDEX "venues_location_gist" ON "venues" USING GIST ("location");

-- Capacity rules. 1 <= min <= max, and the count can never pass max.
ALTER TABLE "events" ADD CONSTRAINT "events_spots_check" CHECK ("min_spots" >= 1 AND "min_spots" <= "max_spots");
ALTER TABLE "events" ADD CONSTRAINT "events_committed_count_check" CHECK ("committed_count" >= 0 AND "committed_count" <= "max_spots");
ALTER TABLE "events" ADD CONSTRAINT "events_time_check" CHECK ("ends_at" > "starts_at");

-- Unread notifications, newest first (data-model.md, Key indexes).
CREATE INDEX "notifications_unread_idx" ON "notifications" ("user_id", "created_at" DESC) WHERE "read_at" IS NULL;

-- The scheduler polls due rows only.
CREATE INDEX "scheduled_jobs_due_idx" ON "scheduled_jobs" ("run_at") WHERE "status" = 'scheduled';
