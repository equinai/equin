# Sonata piano capture — record every piano session automatically

## As built (2026-12-23)

Built as planned, except:

- **Every backend indexes**, not main only: each into its own database, as the
  test-run records do. Reading the files races with nobody, and a worktree
  shows real sessions while it is developed.
- **Files live in `apps/sonata/piano-sessions`**: an app owns one data dir and
  takes areas inside it. It is never reclaimed.
- **The debug page is its own plugin**, `debug/plugins/piano-sessions`, so
  Sonata does not pull the Debug app into a composition.
- **A setting turns it on**, not a command: *Record my piano*, off by default.
  Main's backend adds or removes the login service as it says (`setting` on
  `defineLoginService`); `./equin start` leaves it out.
- The sidecar has `pitchLow` / `pitchHigh`; the table keeps the `.mid`'s
  absolute path. No health row for the recorder.
- **Not tested before landing:** live capture (CoreMIDI refuses a client inside
  the agent's sandbox, error -10833), so steps 2 and 3 of the verification ran
  only as unit tests plus a journal recovered by the real binary.

## Context

The user plays a Yamaha TransAcoustic TC3. It is paired with the Mac over
Bluetooth LE MIDI and shows up in CoreMIDI as the source **"YAMAHA TC3 MIDI
Bluetooth"**. A 45 s probe while the user played received 920 events:

- note on and note off (`0x90` / `0x80`) with velocity;
- continuous sustain pedal (CC64 0–127, so half-pedalling is captured);
- a Yamaha-specific CC19.

**Goal:** every time the computer is on and the user plays, record the session
with no action from the user. Later, the user and agents can find the good
passages.

**Scope of this plan:** capture only. Sessions are recorded and indexed. The
only surface is a **debug page** listing them. There is no Sonata UI, no
playback view and no highlights yet. Those are follow-ups built on the same
files.

**What we record:** MIDI, not audio. It is exact, tiny and readable by agents,
and replayable through any synth or the existing piano-roll.

## Design

Two halves. A **native recorder** owns the capture. **Main's backend** owns
the index.

### 1. Recorder: a Rust binary run as a login service

Why not inside the backend:

- Main's backend restarts on every deploy, often several times a day. A
  restart mid-piece would cut the session.
- A launchd **login service** (`infra/launcher/login-services`) runs
  independently. It starts at login and is relaunched if it dies, which is the
  "do nothing" requirement.
- Rust has a precedent here: the menu-bar helper is a crate built through
  `deps/` (`infra/deps/rust` `cargoBinary`).

**Crate:** `rust/` in the new plugin, binary `equin-piano-recorder`.

- It uses the `coremidi` crate rather than `midir`. `coremidi` exposes
  CoreMIDI's setup-change notifications, so the recorder reacts the moment the
  piano appears or disappears, with no polling.
- It uses `midly` to write standard MIDI files.

**Sources:**

- Connect to **every** CoreMIDI source that is not virtual and not IAC.
  Today that is just the TC3. A USB cable later works with no change.
- Reconnect on `kMIDIMsgObjectAdded` / setup-changed notifications.

**Session segmentation, per source:**

- **Start:** the first note-on.
- **End:** 3 minutes with no note-on, or the source disconnecting.
- Pedal and CC messages before the first note are kept as initial state (the
  last value of each controller), not as a session start.
- Ignore real-time bytes (active sensing `0xFE`, clock).
- A session with fewer than ~10 notes is discarded. This filters out
  accidental key bumps and the cat.

**Timing:**

- Use the CoreMIDI packet timestamp (host time) converted to ns. This is the
  BLE-corrected timestamp, not the time the packet arrived.
- The session's wall-clock start is recorded once.

**Crash safety:**

- While a session is open, every event is appended to `<id>.journal`, one
  line per event (`t_ns status d1 d2`), and flushed every second.
- On close, write `<id>.mid` and `<id>.json`, then delete the journal.
- On startup, any leftover journal is finalised the same way, ending at its
  last event.
- A crash or reboot therefore loses at most about a second.

**File format:**

- `.mid`: SMF type 0, 480 ticks per quarter note, fixed tempo 120 bpm. That
  gives 1 tick ≈ 1.04 ms, so timing is exact in seconds. Musical tempo is not
  inferred here.
- `.json` sidecar:
  - `id`
  - `startedAt` (ISO)
  - `endedAt`
  - `durationMs`
  - `source` (device name)
  - `noteCount`
  - `pitchRange`
  - `pedalChanges`
  - `endReason` (`silence` | `disconnect` | `recovered`)
  - `recorderVersion`

**Storage:**

- Location: a data dir `pianoSessions` (kind `state`,
  `reclaim: { kind: "never", reason: "the user's performances" }`).
- Layout: `YYYY/MM/<startedAt-compact>-<id>.{mid,json}`.
- Files are the **source of truth**. The DB is only an index rebuilt from them.

**Service:**

- `login-services/index.ts` declares `defineLoginService`:
  - id `dev.equin.piano-recorder`
  - `session: "graphical"`, because CoreMIDI Bluetooth needs the user's GUI
    session
  - `dep`: the crate's `deps/` entry
  - `stdioLog`: a logs data dir
- **Activation:** it is opt-in once per machine with
  `./equin start --only dev.equin.piano-recorder`. The user runs that; agents
  never run `start`. After that, main's backend follows main and reinstalls
  the binary when its sources change (`follow-main.ts`).
- **Permissions:** CoreMIDI needs no Bluetooth permission prompt for an
  already-paired MIDI device. Check this during implementation. If macOS asks,
  the prompt shows as the `equin.app` identity.

### 2. Index: a main-only `machine/` half, a table and a live collection

**Table** `sonata_piano_sessions`, via `entityRef` + `defineEntity` (the
pattern in `build/plugins/run-ledger`):

- `id`, `startedAt`, `endedAt`, `durationMs`, `source`, `noteCount`,
  `pitchLow`, `pitchHigh`, `endReason`, `path` (relative to the data dir).

**Ingest**, in `machine/`, guarded by `isMain()` in `onReady`:

- **At boot:** reconcile. List the sidecars in the data dir and upsert each.
  Delete rows whose files are gone.
- **After that:** a `defineFileWatcher({ mainOnly: true })` on the data dir
  upserts each new `.json` as it lands. This is push-based, with no polling.
- The sidecar is parsed with zod at the boundary. An invalid sidecar throws
  loudly, which means a recorder bug.

**Live collection:**

- `liveCollection("sonata.piano-sessions", …)`, ordered by `startedAt desc`,
  default limit 50, max limit 200.
- Served by `serveCollection`.

Worktree DB forks inherit main's rows, which is fine for a debug list. Only
main ingests.

### 3. Debug page

`DebugApp.Sidebar` "Piano sessions" plus `Pane.Register`, following
`debug/plugins/mcp-tools/web`. It is a `DataView` (list) over the live
collection:

- Columns: date, duration, notes, source, end reason.
- Row action: **Open file**, which opens the `.mid` in the existing MIDI
  file-preview (`sonata/sources/midi/plugins/file-preview`). That gives a
  listen and look for free.
- Health: if the recorder is not running, it shows in the health report via a
  `HealthReport.Row` that reads launchd state. This is optional and can be cut
  if it is costly.

### Plugin layout

`plugins/apps/plugins/sonata/plugins/piano-capture/`:

```
rust/            # equin-piano-recorder crate (coremidi + midly)
deps/            # cargoBinary dep for the crate
login-services/  # dev.equin.piano-recorder
data-dirs/       # pianoSessions (state, never reclaimed), recorder logs
core/            # entity ref, sidecar zod schema, liveCollection
machine/         # main-only reconcile + file watcher ingest
server/          # table (defineEntity), serveCollection
web/             # debug pane + DebugApp.Sidebar
CLAUDE.md
```

## Reuse

| Need | Existing piece |
|---|---|
| Rust binary build | `infra/deps/plugins/rust` `cargoBinary`; template `companions/menu-bar/deps` |
| Always-on process | `infra/launcher/plugins/login-services` `defineLoginService`; template `companions/menu-bar/login-services` |
| Files dir | `infra/paths` `defineDataDir` |
| Main-only boot work | `isMain()` from `infra/runtime-identity/core`, in `onReady` (never `register`) |
| Dir watching | `infra/file-watcher` `defineFileWatcher({ mainOnly: true })` |
| Table + live list | `build/plugins/run-ledger` (`entityRef`, `defineEntity`) + `build/core/resources.ts` |
| Debug page | `debug/plugins/mcp-tools/web` (`Pane.Register`, `DebugApp.Sidebar`, DataView) |
| `.mid` preview | `sonata/sources/midi/plugins/file-preview` |
| MIDI parse (later analysis) | `sonata/sources/midi/shared/parse.ts` (`@tonejs/midi`) |

## Verification

1. **Rust unit tests** (`cargo test` through the dep build):
   - segmentation: silence timeout, disconnect, short-session discard;
   - journal recovery;
   - SMF timing round-trip (event at t ns → tick → back within 1 ms).
2. **Live:** run the binary in the foreground with a short timeout (e.g.
   `--silence 10s --out $EQUIN_SCRATCH/p`). Play about 30 s and stop. Check
   that a `.mid` and `.json` appear. Parse the `.mid` with `parseMidi` in a
   `./equin run` script and check that the note count matches the sidecar.
3. **Crash:** kill -9 mid-session, restart, and check the journal is finalised
   with `endReason: "recovered"`.
4. **Index:** `./equin build`, drop a fixture sidecar plus `.mid` in the
   worktree's data dir, and check the row appears via `query_db`. (The watcher
   is main-only, so test the reconcile function directly in a bun test against
   a throwaway DB.)
5. **Debug page:** a screenshot of `/debug/…/piano-sessions` on the worktree
   build.
6. **After push:** the user runs `./equin start --only
   dev.equin.piano-recorder` once, plays, and sees the session in the debug
   page within seconds of the 3 min silence.

## Follow-ups (not in this plan)

- Sonata "Sessions" view: piano-roll replay and scrubbing.
- Highlights: time ranges in a session, marked by the user or by an agent
  analysing continuity, errors, tempo steadiness and a match against the
  library.
- Optional audio capture alongside the MIDI.
