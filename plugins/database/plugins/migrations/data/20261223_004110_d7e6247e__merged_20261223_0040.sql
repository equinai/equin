-- singularity:snapshot id=69d3bc67-0e24-4666-b0fb-1f43a5f0b24b parents=6194d77b-2032-4625-82ab-2f9e74061807
-- singularity:supersedes 6daf7347
-- singularity:phase expand
ALTER TABLE "op_log_ops" ADD COLUMN "started_by" text;
ALTER TABLE "op_log_ops" ADD COLUMN "parent_id" text;
ALTER TABLE "op_log_ops" ADD COLUMN "subject" text;
-- singularity:phase contract
-- singularity:claims
