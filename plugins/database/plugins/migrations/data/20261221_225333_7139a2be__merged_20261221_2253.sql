-- singularity:snapshot id=8f577f00-eeb0-4e5c-8024-77d196ccf1ee parents=0a08e7d4-05a0-4167-b687-8eeda088d84b
-- singularity:supersedes 21655287
-- singularity:phase expand
ALTER TABLE "privileged_grants" DROP CONSTRAINT "privileged_grants_open_has_credential";
ALTER TABLE "privileged_grants" DROP CONSTRAINT "privileged_grants_box_scope_iff_box_window";
ALTER TABLE "privileged_grants" DROP CONSTRAINT "privileged_grants_account_write_has_no_token";
ALTER TABLE "privileged_grants" DROP CONSTRAINT "privileged_grants_account_scope_iff_account_write";
DROP INDEX "privileged_grants_live_per_conversation_kind_idx";
DROP INDEX "privileged_grants_account_window_idx";
ALTER TABLE "privileged_grants" ALTER COLUMN "kind" DROP NOT NULL;
ALTER TABLE "privileged_grants" ADD COLUMN "permission" text;
ALTER TABLE "privileged_grants" ADD COLUMN "scope" jsonb;
ALTER TABLE "privileged_grants" ADD COLUMN "level" text;
ALTER TABLE "privileged_grants" ADD COLUMN "title" text;
ALTER TABLE "privileged_grants" ADD COLUMN "subject" text;
ALTER TABLE "privileged_grants" ADD COLUMN "signed_scope" jsonb;
CREATE INDEX "privileged_grants_open_by_permission_idx" ON "privileged_grants" USING btree ("permission") WHERE "privileged_grants"."state" = 'open';
-- singularity:phase contract
ALTER TABLE "privileged_grants" ALTER COLUMN "permission" SET NOT NULL;
ALTER TABLE "privileged_grants" ALTER COLUMN "scope" SET NOT NULL;
ALTER TABLE "privileged_grants" ALTER COLUMN "level" SET NOT NULL;
ALTER TABLE "privileged_grants" ALTER COLUMN "title" SET NOT NULL;
ALTER TABLE "privileged_grants" ALTER COLUMN "subject" SET NOT NULL;
ALTER TABLE "privileged_grants" ALTER COLUMN "signed_scope" SET NOT NULL;
CREATE UNIQUE INDEX "privileged_grants_live_per_conversation_permission_idx" ON "privileged_grants" USING btree ("conversation_id","permission") WHERE "privileged_grants"."state" IN ('requested', 'open');
ALTER TABLE "privileged_grants" DROP COLUMN "box_server_id";
ALTER TABLE "privileged_grants" DROP COLUMN "box_site";
ALTER TABLE "privileged_grants" DROP COLUMN "box_tier";
ALTER TABLE "privileged_grants" DROP COLUMN "checkout";
ALTER TABLE "privileged_grants" DROP COLUMN "provider_id";
ALTER TABLE "privileged_grants" DROP COLUMN "box_server_name";
ALTER TABLE "privileged_grants" ADD CONSTRAINT "privileged_grants_open_has_proof" CHECK ("privileged_grants"."state" <> 'open' OR ("privileged_grants"."expires_at" IS NOT NULL AND num_nonnulls("privileged_grants"."token_sha256", "privileged_grants"."assertion") = 1));
-- singularity:claims
-- 20261221_190602__permission_registry_backfill
