-- Event recaps (ADR 0050), part 1: the new values of existing enums, alone in
-- this migration. Postgres can't use an enum value in the transaction that adds
-- it, so the tables that use them come in the next migration (precedent:
-- 20261212100000_transfer_outcome_unknown).
ALTER TYPE "media_purpose" ADD VALUE 'recap';
ALTER TYPE "report_target" ADD VALUE 'recap';
ALTER TYPE "report_reason" ADD VALUE 'photo_consent';
