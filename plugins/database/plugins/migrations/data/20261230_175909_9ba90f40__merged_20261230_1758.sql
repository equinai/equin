-- singularity:snapshot id=f4d20fdc-fe8f-49d1-87c7-a6104977b1ff parents=f57db9e1-760a-412b-b54e-976800c933f6
-- singularity:supersedes 6adcd812
-- singularity:phase expand
CREATE TABLE "billing_not_held" (
	"meter" text PRIMARY KEY NOT NULL,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL
);
-- singularity:phase contract
DROP TABLE "billing_custom_meters" CASCADE;
DROP TABLE "billing_manual_entries" CASCADE;
-- singularity:claims
-- 20261230_174140__keep_not_held_marks
