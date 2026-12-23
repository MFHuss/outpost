-- Audit log integrity (ADR 0057, SOC-APP-07, security review API-16).
--
-- 1. TRUNCATE is refused on the append-only tables. The row triggers already
--    refuse UPDATE and DELETE, but TRUNCATE fires no row triggers. Both trigger
--    functions raise unconditionally, so they work as statement triggers too.
-- 2. Every new audit row is queued for the worker's audit shipper, which copies
--    it to the log stream and then removes it from the queue. Additive: during a
--    rolling deploy, old tasks keep inserting audit rows and the rows wait here.

CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON "audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
CREATE TRIGGER ledger_transactions_no_truncate BEFORE TRUNCATE ON "ledger_transactions"
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only();
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON "ledger_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only();

-- CreateTable
CREATE TABLE "audit_log_unshipped" (
    "audit_id" UUID NOT NULL,
    "queued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_unshipped_pkey" PRIMARY KEY ("audit_id")
);

-- CreateIndex
CREATE INDEX "audit_log_unshipped_queued_at_idx" ON "audit_log_unshipped"("queued_at");

-- Runs with the caller's rights: the app role inserts into the queue through
-- the default privileges in scripts/deploy/ensure-app-role.sql.
CREATE FUNCTION audit_log_queue_shipping() RETURNS trigger AS $$
BEGIN
  INSERT INTO "audit_log_unshipped" ("audit_id") VALUES (NEW."id");
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_queue_shipping AFTER INSERT ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION audit_log_queue_shipping();

-- Rows written before this migration are shipped too, oldest first. Each keeps its
-- own time: with one time for all of them, every batch would sort the whole backlog.
INSERT INTO "audit_log_unshipped" ("audit_id", "queued_at") SELECT "id", "at" FROM "audit_log"
  ON CONFLICT DO NOTHING;
