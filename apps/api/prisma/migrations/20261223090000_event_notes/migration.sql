-- ADR 0062, section 4: three optional texts a host writes. Nullable, no default,
-- no index and no backfill, so the table is not rewritten and the code before
-- this one keeps working. Who may read the arrival note is enforced in the API
-- (canSeeArrivalNote): it can describe a private place (ADR 0023).
ALTER TABLE "events" ADD COLUMN "host_note" VARCHAR(80),
ADD COLUMN "arrival_note" VARCHAR(280),
ADD COLUMN "day_plan" VARCHAR(400);
