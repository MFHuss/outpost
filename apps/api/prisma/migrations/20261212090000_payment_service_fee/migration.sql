-- Rejoin pays the service fee once (payments.md, "Leaving and rejoining"; decided 2026-12-11).
-- Each payment records the service fee inside its amount, so a rejoin charged the host's
-- price alone carries a fee of zero. Rows written before this migration all charged the
-- event's all-in price, so their fee is the event's all-in price minus its price, capped
-- at the amount (the rule refunds.ts used until now).
-- Rollback: ALTER TABLE "payments" DROP COLUMN "service_fee_cents"; (the constraint goes with
-- it), then deploy the earlier code. Payments written in between keep their amounts; a rejoin
-- charged the host's price alone would then be read by the earlier code as carrying the fee.

-- AlterTable
ALTER TABLE "payments" ADD COLUMN "service_fee_cents" INTEGER;

UPDATE "payments" p
SET "service_fee_cents" = LEAST(p."amount_cents", GREATEST(0, e."all_in_price_cents" - e."price_cents"))
FROM "events" e
WHERE e."id" = p."event_id";

ALTER TABLE "payments" ALTER COLUMN "service_fee_cents" SET NOT NULL;
-- Not visible to Prisma (no drift): the fee is part of the amount, never more.
ALTER TABLE "payments" ADD CONSTRAINT "payments_service_fee_within_amount"
  CHECK ("service_fee_cents" >= 0 AND "service_fee_cents" <= "amount_cents");
