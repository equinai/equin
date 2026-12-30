-- Custom SQL migration file, put your code below! --
-- migration: 20261230_174140__keep_not_held_marks --
-- "I don't use this" on a live meter moves from billing_manual_entries (which
-- goes, with every value typed by hand) into billing_not_held. The meters only
-- a person could fill in are gone, so their marks are not carried over: the
-- four declared ones, and the custom items.
--
-- A MOVE, not a copy, so it can run twice (boot, then again before the
-- deferred contract drops the table): a mark taken back since is not restored.
WITH moved AS (
  DELETE FROM billing_manual_entries
  WHERE reading->>'kind' = 'not-held'
    AND meter NOT IN (
      'google-ai-pro.plan',
      'google-cloud-credit.developer-program',
      'claude-max.plan',
      'anthropic-console.credits'
    )
    AND meter NOT LIKE 'custom.%'
  RETURNING meter, entered_at
)
INSERT INTO billing_not_held (meter, marked_at)
SELECT meter, max(entered_at)
FROM moved
GROUP BY meter
ON CONFLICT (meter) DO NOTHING;
