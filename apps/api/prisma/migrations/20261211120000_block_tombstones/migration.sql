-- Security review T07 (WRK-15): a block survives the blocked person deleting
-- their account and signing up again with the same email. Only a SHA-256 of
-- the normalised email is stored.

-- CreateTable
CREATE TABLE "block_tombstones" (
    "blocker_id" UUID NOT NULL,
    "blocked_email_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "block_tombstones_pkey" PRIMARY KEY ("blocker_id","blocked_email_hash")
);

-- CreateIndex
CREATE INDEX "block_tombstones_blocked_email_hash_idx" ON "block_tombstones"("blocked_email_hash");
