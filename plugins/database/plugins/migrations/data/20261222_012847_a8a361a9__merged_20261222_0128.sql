-- singularity:snapshot id=1f49e7fc-4c2d-43d9-a828-90ec798caf1e parents=27f63af9-2ab6-40f5-9b4b-2e490b845f87
-- singularity:supersedes 9c09fcd9
-- singularity:phase expand
ALTER TABLE "op_log_ops" ADD COLUMN "open_steps" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "op_log_ops" ADD COLUMN "progress" jsonb;
ALTER TABLE "supervised_job_runs" ADD COLUMN "title" text;
ALTER TABLE "supervised_job_runs" ADD COLUMN "doing" text;
-- singularity:phase contract
-- singularity:claims
