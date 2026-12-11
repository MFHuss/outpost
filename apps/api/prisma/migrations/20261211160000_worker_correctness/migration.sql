-- Security review T15 (WRK-2, WRK-3): relay leases, message claims, per-recipient delivery keys.
-- AlterTable
ALTER TABLE "outbox_messages" ADD COLUMN     "locked_until" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "processed_messages" ADD COLUMN     "done" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "message_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("message_id","user_id","kind")
);

-- CreateIndex
CREATE INDEX "notification_deliveries_created_at_idx" ON "notification_deliveries"("created_at");

