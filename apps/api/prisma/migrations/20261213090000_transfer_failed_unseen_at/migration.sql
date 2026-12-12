-- ADR 0048, its open item: a `sending` transfer dropped as `failed` because the
-- provider's transfer list did not show it within the grace period is asked about
-- once more, 24 hours later, in case the list lagged and the transfer did land.
-- `failed_unseen_at` is written when such a row is dropped. The hourly sweeper asks
-- about rows whose value is over 24 hours old: found, the transfer is recorded and
-- taken back; not found, the value is cleared, so no row is asked about twice.
-- Expand only: nullable with no default, so existing rows need nothing. Rows dropped
-- before this migration are not marked and are not asked about again.
--
-- Rollback: the earlier code never reads the column, so deploy it first; then, if the
-- column should go too:
--   ALTER TABLE "transfers" DROP COLUMN "failed_unseen_at";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261213090000_transfer_failed_unseen_at';
-- Rows still marked at that point lose their second lookup: list them first with
--   SELECT id, event_id FROM transfers WHERE failed_unseen_at IS NOT NULL;

-- AlterTable
ALTER TABLE "transfers" ADD COLUMN "failed_unseen_at" TIMESTAMPTZ(6);
