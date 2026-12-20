-- singularity:snapshot id=552a7dce-8d37-4cde-bdb1-98121c74213d parents=5c7c9c35-261b-4c59-b15e-ab1529d85f57
-- singularity:supersedes 308908fa
-- singularity:supersedes 308908fa <- befd0f3a 48335853
-- singularity:phase expand
CREATE TABLE "conversations_launchMarked_triggers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_name" text NOT NULL,
	"job_with" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"one_shot" boolean DEFAULT true NOT NULL,
	"declared" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conversation_id" text,
	"instant" text
);
ALTER TABLE "conversations_ext_launch" ADD COLUMN "judged_checks" jsonb;
CREATE INDEX "conversations_launchMarked_triggers_conversationId_idx" ON "conversations_launchMarked_triggers" USING btree ("conversation_id") WHERE enabled;
CREATE INDEX "conversations_launchMarked_triggers_instant_idx" ON "conversations_launchMarked_triggers" USING btree ("instant") WHERE enabled;
-- singularity:phase contract
ALTER TABLE "conversations_ext_launch" ALTER COLUMN "judged_checks" SET NOT NULL;
-- singularity:claims
-- 20261220_155019__backfill_launch_judged_checks
