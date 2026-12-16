-- B009: a still-valid ID token from before an account was deleted (or refused at
-- the age check) recreated the account with the person's email. The deletion and
-- the under-18 removal now record a SHA-256 of the token subject and the time;
-- the API refuses tokens for that subject issued before then. Housekeeping deletes
-- rows once every token from before the removal has expired.
-- Expand only: a new table nothing else references, so the earlier code is unaffected.
--
-- Rollback: deploy the earlier code first (it never reads the table), then:
--   DROP TABLE "removed_identities";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261216090000_removed_identities';

-- CreateTable
CREATE TABLE "removed_identities" (
    "sub_hash" CHAR(64) NOT NULL,
    "removed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "removed_identities_pkey" PRIMARY KEY ("sub_hash")
);

-- CreateIndex
CREATE INDEX "removed_identities_removed_at_idx" ON "removed_identities"("removed_at");
