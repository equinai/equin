-- singularity:snapshot id=2ee22f7d-f9e1-4647-a930-5a98f3550b78 parents=f4d20fdc-fe8f-49d1-87c7-a6104977b1ff
-- singularity:supersedes 98563ad9
-- singularity:phase expand
CREATE TABLE "chord_catalog" (
	"id" integer PRIMARY KEY NOT NULL,
	"index_key" text NOT NULL,
	"code_digest" text NOT NULL,
	"catalog" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
-- singularity:phase contract
-- singularity:claims
