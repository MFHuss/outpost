-- `payments.service_fee_cents` gets a default of 0 (review of #49). The column was added
-- NOT NULL without one, so during a rolling deploy an API or worker task still running the
-- earlier code (which does not know the column) would fail every insert into `payments`.
-- With the default those inserts succeed. The current code always writes the column, so
-- the default only covers rows written by the earlier code in the deploy window. Such a
-- row reads as carrying no fee, so a refund of it returns the fee too (in the attendee's
-- favour, never the other way); nothing is deployed yet, so no such row exists.
-- See "Migrations: expand, then contract" in docs/architecture/data-model.md.
-- Rollback: ALTER TABLE "payments" ALTER COLUMN "service_fee_cents" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payments" ALTER COLUMN "service_fee_cents" SET DEFAULT 0;
