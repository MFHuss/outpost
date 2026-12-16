-- SOC-APP-05, ADR 0051: a person can ask for a copy of their data. One row per request;
-- the files themselves live in the private exports bucket, never in the database.
-- Expand only: a new table and type that the earlier code never reads, so a rolling
-- deploy needs nothing. An earlier worker that receives one of the new message types
-- fails it and SQS retries it on a newer worker.
--
-- Rollback: deploy the earlier code first, empty the exports bucket, then:
--   DROP TABLE "data_exports";
--   DROP TYPE "data_export_status";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261217090000_data_exports';

-- CreateEnum
CREATE TYPE "data_export_status" AS ENUM ('queued', 'building', 'ready', 'failed', 'expired', 'deleted');

-- CreateTable
CREATE TABLE "data_exports" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "data_export_status" NOT NULL DEFAULT 'queued',
    "include_addresses" BOOLEAN NOT NULL DEFAULT false,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ready_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "ended_at" TIMESTAMPTZ(6),
    "json_bytes" INTEGER,
    "html_bytes" INTEGER,
    "counts" JSONB,
    "downloads" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "data_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "data_exports_user_id_requested_at_idx" ON "data_exports"("user_id", "requested_at" DESC);

-- CreateIndex
CREATE INDEX "data_exports_status_expires_at_idx" ON "data_exports"("status", "expires_at");

-- At most one copy being made per person at a time. The POST also locks the users row
-- first, so two requests at once queue one build; this index is the backstop.
CREATE UNIQUE INDEX "data_exports_one_active_per_user" ON "data_exports"("user_id")
  WHERE "status" IN ('queued', 'building');

-- AddForeignKey
ALTER TABLE "data_exports" ADD CONSTRAINT "data_exports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
