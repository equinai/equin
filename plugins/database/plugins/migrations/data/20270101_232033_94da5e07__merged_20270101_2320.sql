-- singularity:snapshot id=7d40188e-236a-4fac-bb43-843d70bd2295 parents=a9cec67b-8950-4d2d-842c-990c2a2c822c
-- singularity:supersedes cb821bf2
-- singularity:supersedes cb821bf2 <- c520b5bb
-- singularity:phase expand
ALTER TABLE "privileged_grants" ADD COLUMN "uses" text DEFAULT 'window' NOT NULL;
ALTER TABLE "privileged_grants" ADD COLUMN "verbatim" text;
ALTER TABLE "privileged_grants" ADD COLUMN "result" text;
-- singularity:phase contract
-- singularity:claims
