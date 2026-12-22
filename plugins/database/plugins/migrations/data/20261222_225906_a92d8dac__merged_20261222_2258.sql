-- singularity:snapshot id=6194d77b-2032-4625-82ab-2f9e74061807 parents=1f49e7fc-4c2d-43d9-a828-90ec798caf1e
-- singularity:supersedes aeaa6743
-- singularity:phase expand
ALTER TABLE "deploy_servers_ext_os" ADD COLUMN "failing" jsonb;
-- singularity:phase contract
-- singularity:claims
