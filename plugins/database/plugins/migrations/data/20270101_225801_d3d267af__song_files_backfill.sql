-- Custom SQL migration file, put your code below! --
-- migration: 20270101_225801__song_files_backfill --
-- The watched-folder file a song mirrors (source_path, source_missing) moves
-- from the MIDI side-table to one of its own, shared by every song format.
-- Copied for every song that mirrors a file; idempotent (a song the new code
-- already wrote keeps its row).
INSERT INTO "sonata_songs_ext_file" ("parent_id", "source_path", "source_missing")
SELECT "parent_id", "source_path", "source_missing"
FROM "sonata_songs_ext_midi"
WHERE "source_path" IS NOT NULL
ON CONFLICT ("parent_id") DO NOTHING;
