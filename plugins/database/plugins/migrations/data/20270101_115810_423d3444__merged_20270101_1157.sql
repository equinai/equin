-- singularity:snapshot id=35f2263f-a8ef-4a87-b70b-40a3fbe71706 parents=2ee22f7d-f9e1-4647-a930-5a98f3550b78
-- singularity:supersedes 15d80802
-- singularity:phase expand
ALTER TABLE "place_tags" ADD COLUMN "smart" text;
ALTER TABLE "place_tags" ADD COLUMN "on_pin" boolean DEFAULT true NOT NULL;
ALTER TABLE "places" ADD COLUMN "price_level" integer;
ALTER TABLE "places" ADD COLUMN "price_checked_at" timestamp with time zone;
ALTER TABLE "places" ADD COLUMN "smart_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL;
-- singularity:phase contract
CREATE UNIQUE INDEX "place_tags_smart_idx" ON "place_tags" USING btree ("smart") WHERE "place_tags"."smart" IS NOT NULL;
-- singularity:claims
-- 20261231_105245__places_smart_tags_adopt
