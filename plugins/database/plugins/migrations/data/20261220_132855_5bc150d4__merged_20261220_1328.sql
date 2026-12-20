-- singularity:snapshot id=5c7c9c35-261b-4c59-b15e-ab1529d85f57 parents=028b5530-ec84-4888-b3b1-f9fbe2426244
-- singularity:supersedes 551b69bd
-- singularity:phase expand
CREATE TABLE "jukebox_youtube_lists" (
	"list_id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"list" jsonb,
	"error" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone
);
-- singularity:phase contract
-- singularity:claims
