# companions/browser-extension/recorder

The browser extension's tab recorder, equin's half. The session itself runs
in the extension's shell (`../../browser-extension/background.ts`,
`offscreen.ts`, `content.ts`; see `../../CLAUDE.md` § The tab recorder). Plan:
`research/2026-11-15-companions-chrome-window-recorder-v2.md`; UI: the popover
prototype `proto-1794537939-tuvpg1` ("Record").

- **`web/`** — the Record section (`BrowserExtension.Section` "record"): the
  row (size dropdown — each entry named by the page size it lays the tab out
  at, its common name and this display's video size beneath; one the tab
  cannot record now (`presetFit` over the tab measured by the shell) stays
  choosable with a Too big / Zoomed badge —, Apply beside it (the
  worker's `recorder.apply-size`: sizes the window to the preset's page now,
  no recording, nothing restored), the four toggles, the
  round Record button), the recording card, the saved row (Show in Files opens
  the explorer's own route on the file; Copy path copies its full path —
  the popup delegates `clipboard-write` to the panel's frame; Delete is the
  explorer's `computerFileTrash`). The section's geometry is `web/internal/record.css`,
  the prototype's numbers on theme tokens. And the **relay page**
  (`recorderRelayApp`, `/home/browser-extension-recorder`): framed by the
  offscreen document, it posts each chunk to the endpoints below, same-origin.
- **`core/`** — the Recordings folder setting (`recorderConfig`; empty by
  default, which means `recordings` inside the Agent output folder,
  `launcher/agent-output`; the recorder's other options are the extension's own, in
  Chrome's storage, so ⌥⇧R needs no equin read), the endpoints, the file name
  (`<YYYY-MM-DD HH.MM> <title>.mp4`), and the **pointer track inside the
  video** (`cursor-track.ts`): every pointer sample of the recording (time on
  the video's clock, CSS px in the page's viewport, move / down / up /
  leave), as one top-level ISO BMFF `uuid` box (`CURSOR_TRACK_UUID`, the
  track as UTF-8 JSON) appended after the remux. Players and uploads skip a
  box they do not know; appended after `mdat` it moves no sample offset and
  keeps the faststart index at the front; no ffmpeg stream type is involved,
  so nothing depends on what a remux keeps. `cursorTrackBox(track)` writes
  it, `readCursorTrack(file: Blob)` reads it back (`found` / `absent`; a
  malformed file throws) — a browser `File` or a `Bun.file`, only box headers
  and the payload read. Before 2026-11-26 the track was a
  `<name>.pointer.json` beside the video, orphaned whenever the video moved.
- **`machine/`** — the endpoints and the save job. A recording is a hidden
  `.<id>.partial.mp4` appended chunk by chunk (strictly in order:
  `chunkDecision`; a replay of the last chunk is a no-op, so a resend is
  safe).
  **An upload's state is on disk, never in memory** (`upload-store.ts`): its
  cursor (stem, next chunk, last size, committed bytes, and the save asked
  for — `finishRequested`, with the pointer track) is `.<id>.partial.json`
  beside the partial, renamed into place after each chunk's bytes are
  written — the commit point. So a backend restart or a redeploy
  mid-recording (main redeploys every few minutes) is invisible: the next
  backend reads the same files. Before 2026-11-25 the cursor was a
  module-level Map and every redeploy broke the recording in flight with a
  404. Requests for one id are serialized in-process (`per-recording.ts`);
  across processes the relay sends one at a time.
- **The save is a durable job, never a request** (`save-job.ts`,
  `recorder.save`, keyed by recording id). Create queues it an hour out
  (`ABANDONED_AFTER_MS`); finish only writes `finishRequested` into the
  cursor and queues it now. Each run decides from the disk (`saveStep`):
  saved or discarded → done; asked, or no chunk for an hour (the browser
  left: closed, crashed, extension reloaded) → truncate to the last commit,
  fsync, ffmpeg remux (`-c copy -movflags +faststart`, the `media/ffmpeg`
  dep), the pointer track appended inside the video, link to its final name
  (never overwriting: ` (2)`…); otherwise re-queue at the deadline. The input is only `{ id,
  folder }`, so a re-queue (graphile replaces a pending row's payload) never
  loses the request. A backend dying mid-remux: the queue's sweeper re-runs
  it, and the disk claim (`.<id>.finishing`, its pid) keeps two saves apart.
  The outcome (saved: path / name / bytes; failed: why, from `onDead` once
  every attempt is spent) is a row of `recorder_saves` (server half, kept a
  week), read as the `recorder.save` live value. At boot (`onSettled`) any
  partial in the folder without a coming save gets one (`sweep.ts`). A
  recording paused longer than an hour is saved as it stands; resuming it
  then is refused (409) and stops it with `upload-failed`.
- **Relay and resends.** The relay page answers a failure with `retry` when
  equin did not answer (no response, or the gateway's 502 / 503 / 504 — a
  backend switch): the offscreen recorder sends the same request again
  (`sendUntilAnswered`, backing off to 5 s), bounded by its queue
  (`MAX_QUEUED_BYTES`) for chunks and 10 minutes for a finish. A finish
  waits on the save's live value (`SaveWait`), so a restart mid-save only
  makes "Saving…" longer. A failure equin answered (a refusal) is filed as a
  crash (`client-tab-recorder`) and stops the recording with
  `upload-failed`: the extension saves what was uploaded and the panel says
  why. Nothing is ever left for the user to save by hand.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The browser extension's tab recorder, in the panel: the Record section (BrowserExtension.Section 'record', after Wish) — the 'Record this tab' row with the size dropdown (each preset named by the page size it lays the tab out at — 1280 × 720, 1920 × 1080, 2560 × 1440, 540 × 960, As is — with 720p… and the video size on this display beneath, the video always every physical pixel of the page; one this tab cannot record now stays choosable with a Too big / Zoomed badge) and its Apply button (size the window to the chosen preset now, without recording), the tab audio / mic / clicks / countdown toggles and the round Record button (⌥⇧R); the live recording card (timer, Discard, Pause, Stop); and the last recording saved, with Show in Files, Copy path and Delete (to the Trash) on hover — or, when an upload stopped it, what was uploaded saved and the failure said. The relay page the extension's offscreen recorder frames to upload a recording as the owner (resending a request equin did not answer — a backend switch on redeploy — and waiting on the save job's outcome for a finish) (its own unlisted app at /home/browser-extension-recorder). Registers the Recordings folder setting. The tab recorder, every host's half: registers the Recordings folder setting (Settings → Config), which the machine half writes recordings into, and owns the recorder_saves table (each recording's save outcome, by id — kept a week).
- Web:
  - Contributes:
    - `ConfigV2.WebRegister` "recorder"
    - `BrowserExtension.Section` "Record" → `RecordSection`
    - `Apps.App` "Recorder relay" → `RecorderRelayPage`
  - Uses: 34 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/css/ui-kit` ×6
    - `companions/browser-extension` ×4
    - `infra/endpoints` ×3
    - `companions/panel` ×2
    - `apps-core.Apps`
    - `apps/file-explorer/browser.useOpenInFiles`
    - `config_v2.ConfigV2`
    - `network/live.useLive`
    - `primitives/copy-to-clipboard.useCopyToClipboard`
    - `primitives/css/center.Center`
    - `primitives/css/halo.Halo`
    - `primitives/css/line.Line`
    - `primitives/css/ring.Ringed`
    - `primitives/css/row.Row`
    - `primitives/css/spacing.Stack`
    - `primitives/css/spinner.Spinner`
    - `primitives/css/text.Text`
    - `primitives/css/yield.yieldClass`
    - `primitives/dom/reload-readiness.useReloadHold`
    - `primitives/icon-button.IconButton`
    - `primitives/loading.Loading`
    - `reports.report`
    - `ui/icons.Icon`
- Server:
  - Contributes:
    - `ConfigV2.Register` "recorder"
    - `resource.declare` "recorder.save"
    - `DocumentHead.FrameAncestors` "browser-extension-recorder (/home/browser-extension-recorder)"
  - Uses:
    - `config_v2.ConfigV2`
    - `database/sql-column.parsedJson`
    - `ids.externalIdColumn`
    - `infra/retention.defineRetention`
  - DB schema: `plugins/companions/plugins/browser-extension/plugins/recorder/server/internal/tables.ts`
  - Exports (values): `_recorderSaves`
  - Register: `defineJob('retention.recorder_saves')`
  - Resources: `recorder.save` (push)
- Machine:
  - Uses:
    - `infra/endpoints.implementMachine`
    - `infra/launcher/agent-output/resolve.agentOutputDir`
    - `network/live.serveValue`
  - Register: `defineJob('recorder.save')`
  - Routes:
    - `POST /api/tab-recordings`
    - `POST /api/tab-recordings/:id/chunks/:seq`
    - `POST /api/tab-recordings/:id/finish`
    - `POST /api/tab-recordings/:id/discard`
- Core:
  - Uses:
    - `companions/browser-extension.PointerTrack`
    - `companions/browser-extension.PointerTrackSchema`
    - `companions/browser-extension.RECORDER_RELAY_PATH`
    - `companions/browser-extension.RelayCreatedSchema`
    - `config_v2.defineConfig`
    - `fields/directory-path/config.dirPathField`
    - `infra/endpoints.blob`
    - `infra/endpoints.defineEndpoint`
    - `network/live.liveValue`
    - `primitives/pane.defineApp`
    - `ui/icons.symbol`
  - Exports (types):
    - `CursorTrackRead`
    - `RecordingSaveOutcome`
  - Exports (values):
    - `appendTabRecordingChunk`
    - `createTabRecording`
    - `CURSOR_TRACK_UUID`
    - `cursorTrackBox`
    - `discardTabRecording`
    - `finishTabRecording`
    - `numberedName`
    - `readCursorTrack`
    - `recorderConfig`
    - `recorderRelayApp`
    - `recordingBaseName`
    - `recordingSave`
    - `RecordingSaveOutcomeSchema`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --border`
    - `ui/tokens/color-palette --destructive`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --primary-foreground`
    - `ui/tokens/color-palette --success`
    - `ui/tokens/color-palette --warning`
    - `ui/tokens/density --pad-row-x`
    - `ui/tokens/density --space-sm`
    - `ui/tokens/shape --spacing`
    - `ui/tokens/type-scale --font-size-body`
    - `ui/tokens/type-scale --line-height-body`

<!-- AUTOGENERATED:END -->
