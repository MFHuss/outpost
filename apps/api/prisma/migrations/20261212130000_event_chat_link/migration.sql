-- ADR 0047, phase 1: the after-event group chat link on an event. Optional, no
-- default, so existing rows need nothing. Who may see it is enforced in the API.

-- AlterTable
ALTER TABLE "events" ADD COLUMN "chat_link" VARCHAR(300),
ADD COLUMN "chat_link_set_by_user_id" UUID;

-- Who set the link (the host or a co-host). Attendees see it only while that
-- account is active and still manages the event; suspension and account deletion
-- clear every link the person set (second review of PR #52).
-- CreateIndex
CREATE INDEX "events_chat_link_set_by_user_id_idx" ON "events"("chat_link_set_by_user_id");

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_chat_link_set_by_user_id_fkey" FOREIGN KEY ("chat_link_set_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Migration report: community chat links saved before the known-host check.
-- They stay as stored; the API stops showing them until the host saves a valid
-- link (messaging-platform-integrations.md, phase 1 spec, section 1). This is a
-- rough host check for the count only; the rule itself is chatLinkType() in
-- packages/validation.
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM "communities"
  WHERE "chat_link" IS NOT NULL
    AND lower("chat_link") !~ '^https://(chat\.whatsapp\.com|discord\.gg|discord\.com|t\.me|telegram\.me|signal\.group|signal\.me)/';
  RAISE NOTICE 'community chat links on hosts outside the registry (kept, not shown): %', n;
END $$;
