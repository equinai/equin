-- Custom SQL migration file, put your code below! --
-- migration: 20261221_190602__permission_registry_backfill --
-- privileged_grants: the three hard-coded kinds become declared permissions.
-- Every row asked before the registry (its `kind` and per-kind scope columns)
-- gets the registry's columns: the permission's id, its scope and what its
-- statement signed (as the per-kind code built them), and its words (as
-- grantTitle / grantSubject spelled them). All three kinds were signed.
-- Idempotent: only rows not yet filled (it runs at boot and again before the
-- old columns are dropped, to take rows the draining code wrote meanwhile).
-- An unknown kind leaves NULLs, which the contract's SET NOT NULL refuses.
UPDATE "privileged_grants" SET
  "permission" = "kind",
  "level" = 'signed',
  "scope" = CASE "kind"
    WHEN 'main.write' THEN '{}'::jsonb
    WHEN 'account.write' THEN jsonb_build_object('checkout', "checkout", 'providerId', "provider_id")
    WHEN 'box.window' THEN jsonb_strip_nulls(jsonb_build_object('server', "box_server_id", 'serverName', "box_server_name", 'site', "box_site", 'tier', "box_tier"))
  END,
  "signed_scope" = CASE "kind"
    WHEN 'main.write' THEN jsonb_build_object('conversationId', "conversation_id")
    WHEN 'account.write' THEN jsonb_build_object('checkout', "checkout", 'providerId', "provider_id")
    WHEN 'box.window' THEN jsonb_strip_nulls(jsonb_build_object('server', "box_server_id", 'site', "box_site", 'tier', "box_tier", 'taskId', "task_id"))
  END,
  "title" = CASE "kind"
    WHEN 'main.write' THEN 'Main write'
    WHEN 'account.write' THEN 'Live writes to ' || coalesce("provider_id", '?')
    WHEN 'box.window' THEN 'Tier ' || coalesce("box_tier"::text, '?') || ' on ' || coalesce("box_site", "box_server_name", "box_server_id", '?')
  END,
  "subject" = CASE "kind"
    WHEN 'main.write' THEN 'change main'
    WHEN 'account.write' THEN 'write live to the user''s ' || "provider_id" || ' account from ' || "checkout"
    WHEN 'box.window' THEN CASE
      WHEN "box_site" IS NULL THEN 'run commands as root on ' || coalesce("box_server_name", "box_server_id", '?') || ' (tier 3)'
      ELSE 'run commands on ' || "box_site" || '''s box as tier ' || "box_tier"::text || ' (' || CASE WHEN "box_tier" = 3 THEN 'root' ELSE 'the site''s run user' END || ')'
    END
  END
WHERE "permission" IS NULL;
