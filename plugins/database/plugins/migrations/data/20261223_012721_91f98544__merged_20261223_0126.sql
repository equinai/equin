-- singularity:snapshot id=f57db9e1-760a-412b-b54e-976800c933f6 parents=69d3bc67-0e24-4666-b0fb-1f43a5f0b24b
-- singularity:supersedes a298aa7f
-- singularity:phase expand
CREATE TABLE "sonata_piano_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"duration_ms" double precision NOT NULL,
	"note_count" integer NOT NULL,
	"pedal_changes" integer NOT NULL,
	"source" text NOT NULL,
	"end_reason" text NOT NULL,
	"pitch_low" integer NOT NULL,
	"pitch_high" integer NOT NULL,
	"path" text NOT NULL
);
CREATE INDEX "sonata_piano_sessions_started_idx" ON "sonata_piano_sessions" USING btree ("started_at" DESC NULLS LAST,"id");
-- singularity:phase contract
-- singularity:claims
