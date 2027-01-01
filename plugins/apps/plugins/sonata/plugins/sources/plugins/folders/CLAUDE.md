# folders

Mirrors the song files of user-configured folders into the Sonata library,
whatever their format.

- **A format is a contribution.** `SongFiles.Format({ extensions, read })`
  (server): `read(bytes, fileName)` answers `{ ok: false, reason }` for a file it
  cannot play, else `sameContent()` and `save(songId | null)`. This plugin never
  names a format; the sources import it, never the reverse. Two formats taking one
  extension throw.
- **`songFileExtensions(import.meta, […])` sits alone in its module.** That
  module's code is part of the index's stamp, so adding a format re-lists the
  folders and the files already in them are found.
- **Which song a file belongs to** is decided once, in `importFile`
  (`machine/internal/import-file.ts`): the path's song, else the song with the same
  content (a moved file, or one imported by hand), else a new one. A second copy of a
  file still on disk changes nothing.
- **`sonata_songs_ext_file`** holds a song's path and `sourceMissing`, exposed to
  every list of songs as **"File"** (not "Source": the library already lists a
  `source` field): a "File missing" badge, a filter, a sort.
- **A refused file is shown, never only logged.** `sonata_refused_song_files` holds
  the file and the reason; the library shows it (`RefusedFilesNotice`) until it
  imports, is deleted or is dismissed. A dismissal holds until the bytes or the
  reason change. A refused file is tried again at each boot: newer code may read it.
- Names kept from when only MIDI was watched, because settings and stored files are
  under them: the `midi-folders` config, the `sonata.midi-folders.*` values, the
  index file.

Two mechanisms keep the DB in sync with disk:

- **Live watcher** (`watcher.ts`) — a `@parcel/watcher` per readable configured
  folder (`watched-dirs.ts`). Create/update enqueues `importSongFileJob`;
  delete badges the song `sourceMissing`; every batch is also reported to the
  corpus index (`markChanged`). A config or readable-set change opens and
  closes only the folders that changed — a folder that stays keeps its watch,
  so nothing under it goes unheard — so there is no polling.
- **A file being written is not a failure.** A writer that fills the final
  file in place (instead of renaming a finished temp file over it) fires
  events before its bytes are complete. The job skips a 0-byte file, and a
  refusal of a file whose `(mtime, size)` moved since the read is not recorded:
  the write that moved it fired an update that enqueues the job again. Only a
  failed write throws, and is retried.
- **Drift reconcile** (`reconcile.ts`) — catches what the watcher cannot: files
  that changed while the backend was down, and pre-existing files in a
  newly-watched folder (the watcher emits no events for those). It runs at boot
  (the warm-up below), on a real config change, on a readable-set change, and
  when the watch reports lost events (`onLost`: FSEvents / inotify dropped
  some) — **never on a timer**. It is **not a walk**: the index is kept fresh
  by the watcher's batches, and a folder not yet caught up in this process is
  caught up from the file-system journal (see Corpus index below). Only a
  lost-events report walks the folders (`reconcileAfterLostEvents`). A watched
  folder can be a big tree (`~/Downloads`: 26k dirs holding 31 MIDI files, 2.6–
  6 s per walk), and every backend used to walk it again at boot whenever the
  folder's probe answered after its 1 s budget (the late answer re-mounted
  and reconciled with a forced walk).
### An unreadable folder is a state, never a skip

Every configured folder is **probed** (`machine/internal/folder-status.ts`:
resolve with `realpath`, then open it) into a typed `FolderStatus` —
`ok`, `missing`, `not-a-folder`, `denied` (EPERM: macOS's Files & Folders
refused equin; EACCES: the folder's own permissions), `unreadable` (any
other errno, with its code and message) or `checking` (the OS has not
answered yet). Only the `ok` folders' real paths
(`readableDirs()`) are watched, walked by the corpus index and used by
reverse drift — so one bad folder can neither crash the backend, abort the
walk nor fail the watcher for the others, and the songs of an unreadable
folder are never marked "File missing" (their files are not known to be gone).

**The probe never runs on the JS thread.** While macOS's "allow equin to
access Downloads?" prompt is up, resolving the folder blocks until someone
answers it. On 2026-10-11 a sync `realpathSync` there froze main's whole JS
thread for 5.5 h from boot (every span, timer and request stood still; two
worktree backends with the same folder froze too) — the ~20,058 s server
spans the slow-op audit later found. So the probe is async, one per folder at
a time (a re-check joins the waiting one), and a refresh waits at most
`PROBE_ANSWER_MS` (1 s): a folder still unanswered reads `checking` — not
readable, so neither watched nor walked (the walk would block on the same
prompt) — and its answer is published when it lands, which re-mounts the
watcher and reconciles like any readable-set change. The library says to
answer the dialog. The configured and real paths are `UserPath`s, so the
`user-path/no-sync-fs` lint refuses a synchronous fs call on them. See
`research/2026-10-30-apps-sonata-midi-folder-probe-off-the-js-thread.md`.

The statuses are the `sonata.midi-folders.status` live value (pushed when a
probe's result changes); the library shows each unreadable folder as a
`Library.Notice` — which folder, why, and Allow access (EPERM only) / Check
again / Change folder… / Remove — and the library header's gear lists every
folder with its status and song count (`sonata.midi-folders.song-count`).
The probe runs on every config change, at the start of every reconcile, and on
`POST /api/sonata/midi-folders/recheck` (Check again): macOS sends no signal
when access is granted. A probe that changes WHICH folders are readable
re-mounts the watcher and reconciles, so a fixed folder imports at once.

### Corpus index + boot deferral

The reconcile enumerates the watched folders through a **`defineCorpusIndex`**
(`infra/corpus-index`) rather than an ad-hoc `readdir`. The index supplies the
throttled, heavy-read-gated, `(mtimeMs,size)`-fingerprinted walk and — via
`ensureFresh()`'s `modifiedPaths` — lets reconcile re-import a file whose bytes
changed while the backend was down (a drift hole the old boot reconcile could
never close). There is no per-file payload, so `parse` is omitted (an
enumerate-only `CorpusIndex<null>`; `entries()` after a refresh is the
authoritative on-disk set). Reconcile loads the whole folder-imported set once
(`songFileStore.all`) and diffs in memory.

- **`modifiedPaths`, never `addedPaths`** — only a file that HAD a fingerprint
  and whose fingerprint changed proves an edit. `addedPaths` means "the index had
  no entry", which on a cold index is every file (see below) — so the DB (`!song`)
  is the authority on what is genuinely new. Keying re-import off the two
  conflated re-imported all 19 MIDI files on every worktree boot.
- **`scope: "host"`** — the corpus is a host-global user folder, so ONE shared
  index lives in the Sonata app's one data dir, `~/.equin/apps/sonata/`
  (`sonataDir`, declared at the app root, not here), and only main persists it. A
  per-worktree index would make every freshly-forked worktree re-walk from
  scratch. The DB is still per-worktree, so `reconcile()` runs on every backend,
  reading the shared index and computing its own delta. Corollary: a **worktree
  backend never persists** (`computePersist("host", isMain()=false)`), so its
  index is cold on every boot and `modifiedPaths` is empty there until main has
  written the shared index — edits-while-down are detected against main's
  fingerprints, which is exactly why `addedPaths` must not trigger work.
- **Own-your-watcher** — this plugin runs its own watcher over the same dirs on
  every backend, so the index is declared `watchedBy: "consumer"`: each batch
  is `markChanged`, each newly opened folder `markWatchOpened` (caught up from
  the journal by the next reconcile), and `markDirty()` only follows a
  lost-events report. The index's roots are the WATCHED folders
  (`watchedDirs()`), not the readable ones: a folder is caught up only once a
  watch hears it, and reverse drift only marks missing under a folder the
  index covers.

The initial boot reconcile is a declared **`midiFoldersWarmup`**
(`defineWarmup`, `scope: "worktree"`) drained after `onAllReady`, not run inside
`onReady`. `onReady` now only mounts the watcher (cheap); the recursive walk no
longer sits on the boot path. Warm-up throw-tolerance is correct here — reconcile
is drift repair, not a correctness dependency.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Watched-folder UI of the Sonata library: registers the midi-folders config and presents the File field (`sourceMissing`) that flags — and lets you filter for — folder-imported songs whose file has been deleted from disk. Shows every watched folder that cannot be read (denied by macOS, missing, not a folder) as a notice on the library — which folder, why, and Allow access / Check again / Change folder / Remove — and every file of them no song could be made of, with the reason and Dismiss, and puts the folder list itself, with each folder's status, under a Sonata settings gear in the library header. Watched song folders, every host's half: registers the watched-folder list (a config_v2 listField) and the kinds of file they take, each contributed by its source as a SongFiles.Format, owns the sonata_songs_ext_file side-table (the file a song mirrors, and whether it is gone — exposed to every list of songs), and serves each folder's imported-song count (sonata.midi-folders.song-count) and the files that could not be imported (sonata.refused-song-files, with a dismiss endpoint). Watching, importing and probing the folders is the machine/ half's.
- Web:
  - Contributes:
    - `ConfigV2.WebRegister` "midi-folders"
    - `FieldPresentation.Register` "exposure:sonata_songs_ext_file"
    - `Library.Notice` "midi-folders" → `MidiFoldersNotice`
    - `Library.Notice` "refused-files" → `RefusedFilesNotice`
    - `sonataLibraryPane.Actions` "midi-folders" → `MidiFoldersSettingsButton`
  - Uses: 31 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `config_v2` ×3
    - `primitives/css/ui-kit` ×3
    - `apps/sonata/library` ×2
    - `infra/endpoints` ×2
    - `network/live/live-state` ×2
    - `network/live` ×2
    - `primitives/css/control-panel` ×2
    - `primitives/css/spacing` ×2
    - `primitives/folder-picker` ×2
    - `primitives/css/badge.Badge`
    - `primitives/css/card.Card`
    - `primitives/css/center.Center`
    - `primitives/css/fill.Fill`
    - `primitives/css/inline.Inline`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/text.Text`
    - `primitives/icon-button.IconButton`
    - `primitives/loading.Loading`
    - `primitives/overlay/popover.InlinePopover`
    - `ui/icons.Icon`
- Server:
  - Contributes:
    - `ConfigV2.Register` "midi-folders"
    - `live.columns.expose` "sonata_songs ← sonata_songs_ext_file"
    - `resource.declare` "sonata.midi-folders.song-count"
    - `resource.declare` "sonata.midi-folders.status"
    - `resource.declare` "sonata.refused-song-files"
    - `resource.declare` "sonata.refused-song-files:groups"
    - `resource.declare` "sonata.refused-song-files:rows"
  - Uses:
    - `apps/sonata/library._songs`
    - `config_v2.ConfigV2`
    - `database.db`
    - `infra/endpoints.implement`
    - `infra/entities.defineEntity`
    - `infra/entity-extensions.defineExtension`
    - `network/live.LiveColumns`
    - `network/live.serveCollection`
    - `network/live.serveValue`
  - DB schema: `plugins/apps/plugins/sonata/plugins/sources/plugins/folders/server/internal/tables.ts`
  - Entity extension of: `apps/sonata/library` (table `sonata_songs_ext_file`)
  - Exports (types):
    - `SongFileFormat`
    - `SongFileRead`
  - Exports (values): `SongFiles`
  - Resources:
    - `sonata.midi-folders.song-count` (push)
    - `sonata.midi-folders.status` (push, notified, whole: one entry per configured watched folder — a handful, user-authored)
    - `sonata.refused-song-files` (keyed, window)
    - `sonata.refused-song-files:groups` (push)
    - `sonata.refused-song-files:rows` (keyed, point)
  - Routes: `POST /api/sonata/song-files/dismiss`
- Machine:
  - Uses:
    - `infra/endpoints.implementMachine`
    - `network/live.serveValue`
  - Register:
    - `defineJob('sonata.song-files.import')`
    - `defineWarmup('sonata.midi-folders.reconcile')`
    - `defineFileWatcher('sonata-midi-folders.folders')`
  - Routes: `POST /api/sonata/midi-folders/recheck`
- Core:
  - Uses:
    - `apps/sonata/library.songsEntityRef`
    - `fields/bool/config.boolField`
    - `fields/text/config.textField`
    - `infra/entity-extensions.defineExtensionShape`
  - Exports (types): `SongFileExtensions`
  - Exports (values):
    - `songFileExtensions`
    - `songFileShape`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --background`
    - `ui/tokens/color-palette --border`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --muted`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/color-palette --success`
    - `ui/tokens/color-palette --warning`
    - `ui/tokens/density --space-2xs`
    - `ui/tokens/density --space-lg`
    - `ui/tokens/density --space-md`
    - `ui/tokens/density --space-sm`
    - `ui/tokens/density --space-xs`
    - `ui/tokens/shape --radius`
    - `ui/tokens/shape --spacing`
    - `ui/tokens/type-scale --font-scale`
    - `ui/tokens/type-scale --font-size-caption`
    - `ui/tokens/type-scale --font-weight-medium`
    - `ui/tokens/type-scale --font-weight-normal`
    - `ui/tokens/type-scale --line-height-caption`
  - Imported by:
    - `apps/sonata/sources/midi`
    - `apps/sonata/sources/musicxml`

<!-- AUTOGENERATED:END -->
