-- Transfers whose outcome at the provider is unknown (ADR 0048).
-- `sending`: a call may have reached the provider and its answer is not recorded.
-- `reversing`: a reversal of `reversal_cents` was asked for and its answer is not recorded.
-- Rows in either state are settled by asking the provider (the worker, then the
-- `pay_transfer_sweep` job), never by calling it inside a transaction.
-- Expand only: earlier code never writes the new values or the column.
--
-- Rollback (Postgres cannot drop an enum value):
--   1. stop the worker and let the sweeper settle every `sending` and `reversing` row
--      (SELECT count(*) FROM transfers WHERE status IN ('sending', 'reversing') must be 0);
--   2. DROP INDEX "transfers_status_updated_at_idx";
--      ALTER TABLE "transfers" DROP COLUMN "reversal_cents";
--      ALTER TYPE "transfer_status" RENAME TO "transfer_status_old";
--      CREATE TYPE "transfer_status" AS ENUM ('pending', 'paid', 'failed', 'reversed');
--      ALTER TABLE "transfers" ALTER COLUMN "status" DROP DEFAULT,
--        ALTER COLUMN "status" TYPE "transfer_status" USING "status"::text::"transfer_status",
--        ALTER COLUMN "status" SET DEFAULT 'pending';
--      DROP TYPE "transfer_status_old";
--      DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261212100000_transfer_outcome_unknown';
--   3. deploy the earlier code. It would reverse again a transfer that netting already
--      recovered (`reversal_cents` = 0) if a recover message were redelivered: check that no
--      `payments.recover_transfer` message is queued or in the dead-letter queue.

-- AlterEnum
ALTER TYPE "transfer_status" ADD VALUE 'sending';
ALTER TYPE "transfer_status" ADD VALUE 'reversing';

-- AlterTable
ALTER TABLE "transfers" ADD COLUMN "reversal_cents" INTEGER;

-- CreateIndex
CREATE INDEX "transfers_status_updated_at_idx" ON "transfers"("status", "updated_at");
