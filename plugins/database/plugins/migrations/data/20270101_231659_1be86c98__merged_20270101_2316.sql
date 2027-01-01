-- singularity:snapshot id=a9cec67b-8950-4d2d-842c-990c2a2c822c parents=35f2263f-a8ef-4a87-b70b-40a3fbe71706
-- singularity:supersedes 77f39c27
-- singularity:phase expand
CREATE TABLE "sonata_refused_song_files" (
	"path" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"content_hash" text NOT NULL,
	"dismissed" boolean DEFAULT false NOT NULL,
	"refused_at" timestamp with time zone NOT NULL
);
CREATE TABLE "sonata_songs_ext_file" (
	"parent_id" text PRIMARY KEY NOT NULL,
	"source_path" text NOT NULL,
	"source_missing" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
-- singularity:phase contract
ALTER TABLE "sonata_songs_ext_file" ADD CONSTRAINT "sonata_songs_ext_file_parent_id_sonata_songs_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."sonata_songs"("id") ON DELETE cascade ON UPDATE cascade;
ALTER TABLE "sonata_songs_ext_midi" DROP COLUMN "source_path";
ALTER TABLE "sonata_songs_ext_midi" DROP COLUMN "source_missing";
-- singularity:claims
-- 20270101_225801__song_files_backfill
