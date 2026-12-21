-- singularity:snapshot id=27f63af9-2ab6-40f5-9b4b-2e490b845f87 parents=8f577f00-eeb0-4e5c-8024-77d196ccf1ee
-- singularity:supersedes fbba1252
-- singularity:phase expand
CREATE TABLE "privileged_permission_levels" (
	"permission" text PRIMARY KEY NOT NULL,
	"level" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "privileged_grants" DROP CONSTRAINT "privileged_grants_open_has_proof";
-- singularity:phase contract
ALTER TABLE "privileged_grants" DROP COLUMN "kind";
ALTER TABLE "privileged_grants" ADD CONSTRAINT "privileged_grants_open_has_proof" CHECK ("privileged_grants"."state" <> 'open' OR ("privileged_grants"."expires_at" IS NOT NULL AND CASE WHEN "privileged_grants"."level" = 'approved' THEN "privileged_grants"."assertion" IS NULL ELSE num_nonnulls("privileged_grants"."token_sha256", "privileged_grants"."assertion") = 1 END));
-- singularity:claims
