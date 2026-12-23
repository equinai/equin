-- Custom SQL migration file, put your code below! --
-- migration: 20261223_021609__resume_turns_are_events --
-- The app's resume after an API error (runtime-sdk's `resumeTurnText`) was
-- recorded as a `turn`, the kind of a message a person wrote; it is an `event`
-- now. Matched by the exact texts that function writes, whole. 17 rows on main
-- (2026-12-14 to 2026-12-20); no `tasks_ext_user_request` rests on one.
-- `typed_text` stays bare: that is what the agent was sent. Idempotent.
UPDATE "conversation_turns" SET "kind" = 'event'
WHERE "kind" = 'turn'
  AND "text" IN (
    'Continue from where you left off.',
    'Quota is back — the usage limit that stopped you no longer applies. Continue from where you left off.',
    'Your previous turn was cut off: the agent''s process ended in the middle of it (the computer crashed or restarted), so the last tool call may not have run or finished — check its effects before relying on it. Continue from where you left off.'
  );
