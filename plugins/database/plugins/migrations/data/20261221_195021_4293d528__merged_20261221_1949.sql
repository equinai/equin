-- singularity:snapshot id=0a08e7d4-05a0-4167-b687-8eeda088d84b parents=003a6d84-7e6e-4d9b-88b6-aa57b0079549
-- singularity:supersedes 269ef1a0
-- singularity:phase expand
CREATE TABLE "privileged_noted" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"permission" text NOT NULL,
	"call" text NOT NULL,
	"subject" text NOT NULL,
	"reason" text NOT NULL,
	"scope" text NOT NULL,
	"conversation_id" text,
	"session_id" text NOT NULL,
	"agent_id" text,
	"checkout" text NOT NULL
);
CREATE INDEX "privileged_noted_at_idx" ON "privileged_noted" USING btree ("at" DESC NULLS LAST,"id");
CREATE INDEX "privileged_noted_permission_idx" ON "privileged_noted" USING btree ("permission","at" DESC NULLS LAST);
-- singularity:phase contract
CREATE UNIQUE INDEX "privileged_noted_once_idx" ON "privileged_noted" USING btree ("session_id","call","at");
-- singularity:claims
