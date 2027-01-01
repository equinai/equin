# Sonata: MusicXML in the watched folders, `.mxl`, and rounded tuplets

## Context

The user saved `chopin-ballade1.mxl` (MuseScore 4) in a watched folder and it never
showed in the library. Three independent causes:

1. The folder watcher matches `.mid` / `.midi` only.
2. `.mxl` (zipped MusicXML) is read nowhere, the import button included.
3. Unzipped, the document is refused: `<backup> in measure 246, part P1: moves
   before the start of the measure`.

Outcome: the file appears by itself, and the next song file format is one contribution.

## 1. Exact tuplet time (`sources/musicxml/shared/parse.ts`)

MuseScore writes whole ticks: 29 eighths in the time of 16 are written 132 ticks each
(exact: 132.41), so they sum to 3828 while the `<backup>` is 3840.

- **Exact length.** A note with `<time-modification>` has a written length: type, dots,
  normal / actual. When `<duration>` is within one division of it, use the exact
  value; otherwise `<duration>` stays trusted, as today.
- **Landing.** The bar's *slack* is the total its tuplet notes were corrected by. A
  `<backup>` / `<forward>` landing within the slack of the bar's start or nominal end
  lands on it. A bar with no corrected tuplet has zero slack, so a really broken
  `<backup>` still throws.

Measured on the user's file: 166 notes become exact, none is off by a tick or more, no
bar goes negative. Measure 253 needs the landing rule: MuseScore adds a 2-tick
`<forward>` after 28:16 tuplets, which would otherwise lengthen the bar.

## 2. `.mxl`

- New `packages/unzip` (core, no dependency): `readZip(bytes)` reads the central
  directory and inflates with `DecompressionStream("deflate-raw")` (present in Bun
  1.5; confirm with the browser-floor lint). Size-capped; typed errors for not-a-zip,
  encrypted and unsupported methods.
- `musicxml/shared/document.ts`: `readMusicXmlBytes(bytes)` → document text. A zip is
  recognised by its signature, not its name; the score is the first `rootfile` of
  `META-INF/container.xml`.
- The **unpacked** document is what gets hashed and stored. Hydration, covers and
  notation are unchanged, and a score held as `.mxl` and as `.musicxml` is one song.
- Used by the import button, the loader and the folder import; `.mxl` joins
  `MUSICXML_ACCEPT`. `notation/e2e/compare-songs-seed.ts` drops its private unzip.

## 3. Watched folders for any song file

Today the file path and the "File missing" flag are columns of the MIDI side-table,
and the watcher calls MIDI functions. Copying both into MusicXML would give the library
two "File" fields and the watcher a branch per format. Instead:

- `./equin plugin move` `sources/midi/folders` → `sources/folders`. The move ledger
  carries the user's saved folder list. Kept as they are: the config name
  `midi-folders` and the live value names.
- It owns a new song extension, `sonata_songs_ext_file`: `sourcePath`,
  `sourceMissing` (exposed as "File", same badge and filter).
- It defines the server contribution `SongFiles.Format`:
  - `extensions`
  - `findDuplicate(bytes)` → song id or null
  - `importFile({ bytes, filename, songId? })` → song id
- `midi` contributes `.mid` / `.midi`; `musicxml` contributes `.musicxml` / `.mxl`.
  The dependency turns round: the sources import `folders`, never the reverse.
- The adopt / skip-a-live-copy / re-import decision moves out of `writeMidiSong` into
  `folders`, once for every format. Watcher, index, reconcile, job and song count read
  the contributed extensions and the new table. UI copy says "song files".
- **Plain `.xml` is not watched**: most `.xml` files are not music, and each would be a
  failed import. The import button still takes it.
- Two formats claiming one extension throws at boot.

**Migration.** Build generates the schema part (new table, two MIDI columns dropped).
A custom data migration first copies every MIDI row with a `source_path` into the new
table, idempotently. Saved library views naming `sourceMissing` are checked, and
migrated if the field's owner is part of their key.

## Behaviour changes

- `summertime.musicxml` and `swung_groove.musicxml` in `~/Downloads` get imported,
  next to their MIDI versions (different content, so not duplicates).
- Existing MusicXML songs with rounded tuplets shift by a fraction of a tick.

## Not included

A file that fails to import is only visible in the job log and reports, not in the
library. MusicXML will hit this more than MIDI, since the reader refuses D.C. / D.S.
jumps and unmetered time. Optional addition: a library notice naming the file and why.

## Size

One task, one context; no supervisor mode.

## Verification

- Parser tests: 29:16, 39:32 and 28:16 bars with MuseScore's rounding; a `<backup>` too
  long in a bar without tuplets still throws, and so does one beyond the slack.
- Unzip tests: stored, deflated, data-descriptor entries, truncated, not a zip.
- Folder tests: the existing reconcile suite, plus create / adopt / skip / re-import
  over two stub formats, and the duplicate-extension throw.
- Migration on this worktree's fork of the real data: count of rows with a
  `source_path` before = rows in the new table after.
- On the worktree build: the Ballade appears by itself and opens with notes, sheet and
  cover; import the `.mxl` with the button and get the same song; remove a test file
  from a scratch watched folder and see "File missing".
- `./equin build`, `./equin check`, and `./equin test` on `sources`, `notation`, `unzip`.
