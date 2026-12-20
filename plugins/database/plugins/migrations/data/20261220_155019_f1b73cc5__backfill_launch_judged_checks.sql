-- Custom SQL migration file, put your code below! --
-- migration: 20261220_155019__backfill_launch_judged_checks --
-- A launch record made before slow-launch's claim column has filed no
-- judgement: its judged_checks is the empty list. Idempotent (only NULLs).
UPDATE "conversations_ext_launch"
   SET "judged_checks" = '[]'::jsonb
 WHERE "judged_checks" IS NULL;
