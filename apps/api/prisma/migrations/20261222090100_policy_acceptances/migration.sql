-- Policy acceptance records (ADR 0052, SOC-APP-06). Additive. Nothing writes
-- here until a policy version is published in packages/validation/src/policies.ts.

-- CreateEnum
CREATE TYPE "policy_document" AS ENUM ('terms', 'privacy_notice');

-- CreateTable
CREATE TABLE "policy_acceptances" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "document" "policy_document" NOT NULL,
    "version" TEXT NOT NULL,
    "content_sha256" TEXT NOT NULL,
    "accepted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "policy_acceptances_user_id_document_version_key" ON "policy_acceptances"("user_id", "document", "version");

-- AddForeignKey
ALTER TABLE "policy_acceptances" ADD CONSTRAINT "policy_acceptances_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
