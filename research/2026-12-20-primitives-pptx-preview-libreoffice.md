# PowerPoint preview in the file viewer: LibreOffice on the machine → PDF

Task: task-1797766094-afcd23. Follows
[`2026-12-17-primitives-office-file-previews.md`](./2026-12-17-primitives-office-file-previews.md),
where PowerPoint was dropped (pptx-preview is closed source).

## Outcome (2026-12-20)

Shipped as planned, with these differences:

- The confined primitive lives in `infra/spawn/confined/machine` (a `core/`
  may not reach the filesystem). `sandbox-exec` is looked up in `/usr/bin`
  only (`SANDBOX_EXEC`, `infra/paths/server`).
- LibreOffice needs two mach services (`launchservicesd`, `windowserver.active`)
  and `-env:OSL_SOCKET_PATH` to a short socket folder; it runs without the
  user's preferences. Its work folder's ancestors may be listed (names only).
- A third failure kind, `error`: the conversion itself broke. Recorded for the
  page (Retry) and rethrown so the job fails loudly.
- The install-settled push is `whileSubscribed` per key: a parameterless
  `notify()` on a keyed value recomputes the `{}` tuple, which no page reads.
- `NoPreview` gained an `action` slot (the Install button).

Measured on the user's 9.4 MB, 7-slide deck, in the worktree build: install
61–66 s on a quiet machine (286 s and 868 s when queued behind host load);
conversions of 48 s (first run after install), 21 s, 15 s and 12.6 s, at host
loads between 30 and 54 on 18 cores, for about 8 s of CPU. An idle-machine
figure was not measured. A converted deck is served from the cache.

Not verified: the slides drawn in a real browser's PDF viewer (the headless
test browser has none; it received the PDF the frame points at), Linux, the
daily sweep job, the e2e script.

## Context

A `.pptx` (the user's case: a mail attachment) opens the file viewer's "No
preview for PPTX files". The user chose the route every mainstream previewer
takes: convert with a real office engine, show the result. Here the engine is
LibreOffice on the user's machine (headless `soffice --convert-to pdf`), an
opt-in install; the PDF is shown by the existing PDF frame. Nothing leaves the
machine.

Outcome: a deck opens as its slides in a "Slides" tab. Before LibreOffice is
installed the pane says so, with Install and Download. A converted deck opens
instantly the next time (kept by content hash).

Not measured yet (LibreOffice is not on this machine): expected 2–5 s for a
typical deck on a cold start. Measuring it on the user's deck is a step of
this plan.

## Design

Three parts, built in this order, in one task.

### 1. `plugins/infra/plugins/spawn/plugins/confined` — confined subprocess (new primitive)

The file can be a stranger's, and nothing in the repo confines a subprocess
today.

- `spawnConfined(argv, { readOnly, readWrite, signal, timeoutMs })` — runs
  argv under macOS `sandbox-exec`. An owned spawn, not an argv wrapper, so it
  can enforce the whole contract:
  - profile: deny by default; no network; writes only under `readWrite`;
    reads only system paths, `readOnly` and `readWrite` (`/Users` and
    `/Volumes` denied, so a document cannot embed another file of the machine
    into the PDF);
  - paths passed as `-D NAME=…` parameters (`(param "NAME")`), realpath'd
    first, never pasted into the profile text;
  - environment replaced, never inherited: `HOME` / `TMPDIR` inside the work
    dir, minimal `PATH`.
- `confinement(): { kind: "sandbox-exec" } | { kind: "none"; reason }` —
  decided by one real probe run (`sandbox-exec … /usr/bin/true`), not by the
  platform name. `spawnConfined` on a `none` host throws; there is no
  unconfined fallback.
- macOS only for now. Linux (`bwrap`) is a follow-up, with the Linux
  LibreOffice build.

### 2. `plugins/infra/plugins/deps/plugins/setup` — `useDepSetup` (extracted, not copied)

`media/speech/web/internal/use-speech-setup.ts` already folds `depsStates`
rows into `loading | ready | absent{sizeHint} | installing{line} | failed`
plus `install()`. Its fold is generic over `DepRow`s: move it here as
`useDepSetup(depIds)` with its tests, and switch speech to it.

### 3. `plugins/primitives/plugins/file-viewer/plugins/office` — engine + "Slides" renderer

One plugin; a later spreadsheet or legacy `.doc` preview is one more format
entry and renderer contribution in it.

- **`deps/`** — `libreofficeDep`: `download` of the pinned LibreOffice macOS
  arm64 `.dmg` (sha256). `derive.run`: `hdiutil attach -nobrowse -readonly
  -noautoopen -mountpoint <env>/mnt`, `ditto` the app into `env/`, detach in
  `finally`, delete the `.dmg`. Output `LibreOffice.app`. About 350 MB to
  download, about 1 GB on disk. Host admission kept.
- **`core/`**
  - `OFFICE_FORMATS`: a closed list; first entry presentations (pptx, ppsx,
    potx, pptm, ppt, pps, odp and their content types).
  - `officePdf` — `liveValue`, params `["key"]` (sha256 of the source bytes),
    `needsMachine`. State: `unsupported{reason}` | `needs-setup` | `missing` |
    `converting` | `ready` | `failed{kind, message}` (`kind`: `timeout`,
    `unconvertible`).
  - `ensureOfficePdf` — `POST /api/file-viewer/office/:key`, `byteStream()`
    with a byte limit. Idempotent.
  - `retryOfficePdf` — `POST …/:key/retry` (clears a failure).
  - `officePdfFile` — `GET /api/file-viewer/office/:key.pdf`;
    `officePdfAsset(key)`.
- **`data-dirs/`** — cache dir `file-viewer-office-pdfs`.
- **`machine/`**
  - State is derived from disk, so it survives a restart with no table:
    `<key>.pdf` → `ready`; `<key>.failed.json` → `failed`; `<key>.src` →
    `converting`; else `missing`. Before that: not darwin-arm64 or
    `confinement().kind === "none"` → `unsupported`; dep not ready →
    `needs-setup` (`onDepInstallSettled` notifies when it changes).
  - `ensure` handler: hashes the stream while writing `<key>.src`; refuses a
    hash mismatch or an oversized body; a cached PDF or a running conversion
    makes it a no-op; enqueues the job.
  - `office.convert-pdf` job (`defineJob`, shaped like
    `apps/prototypes/thumbnails/machine/internal/jobs.ts`: `dedup` by key,
    `serial`, `inProcess`). Runs `soffice --headless --norestore
    --convert-to pdf --outdir <work> -env:UserInstallation=file://<work>/profile <src>`
    through `spawnConfined` (`readOnly`: the app; `readWrite`: a fresh work
    dir per conversion, profile included, macro security highest, link
    updates off), bounded by `timeoutMs` (a bound around a third-party
    program). soffice exits 0 on a failed conversion: no PDF in the out dir
    is `failed{unconvertible}`. Success: rename into the cache, delete
    `.src`, notify.
  - GET serves the PDF with the headers host-fs uses for a PDF (`nosniff`,
    no sandbox CSP), immutable.
  - Cache sweep: unused 30 days, then oldest past 1 GB — the third copy of
    this sweep (thumbnails, host-fs/image). This plan copies it and files a
    follow-up task to extract one cache-dir sweep primitive.
- **`web/`** — `FileViewer.Renderer({ id: "slides", label: "Slides" })`,
  tier `native`, lazy component.
  - `useOfficePdf(file)` hides the sequence: `useFileBytes(file)` → sha256 in
    the page → `useLive(officePdf, { key })` → on `missing`, one `ensure`
    POST per key per mount. Never re-sent from `failed`.
  - Body by state: loading / `converting` → `Loading`; `ready` →
    `PdfFrame asset={officePdfAsset(key)}`; `needs-setup` → "Slides preview
    needs LibreOffice (≈1 GB)" with Install (`useDepSetup`, progress line
    while installing) and Download; `failed` → `NoPreview failure onRetry`;
    `unsupported`, no machine, a deck over the 64 MiB read cap, no
    `crypto.subtle` (non-localhost http) → `NoPreview` with the reason and
    Download.

The page uploads the bytes because the server has no read for an arbitrary
`FileSource` (a mail attachment is only its owner's to read), and because it
keeps the renderer blind to where the file lives — the viewer's rule.

## Critical files

- New: `plugins/infra/plugins/spawn/plugins/confined/{core,…}`,
  `plugins/infra/plugins/deps/plugins/setup/web`,
  `plugins/primitives/plugins/file-viewer/plugins/office/{deps,core,data-dirs,machine,web,e2e}`.
- Changed: `plugins/media/plugins/speech/web/internal/use-speech-setup.ts`
  (becomes a caller of `useDepSetup`), file-viewer `CLAUDE.md` (renderer
  list), the Parking page entry for PowerPoint.
- Precedents to follow: `apps/prototypes/plugins/thumbnails` (job, state,
  hash-keyed GET), `media/ffmpeg/deps` (download + derive),
  `infra/host-fs/plugins/image` (cache dir + sweep),
  `file-viewer/plugins/{word,pdf}` (renderer shape, `PdfFrame`).

## Risks

- **LibreOffice under `sandbox-exec`** may need profile allowances found only
  by running it (fonts, mach services). First implementation step is a spike
  on this machine: install by hand into scratch, convert the user's deck
  confined, record the latency. If it cannot be confined, stop and ask.
- `sandbox-exec` is deprecated by Apple but still what Chromium and Bazel
  use; no replacement exists for a command-line program.
- Conversions are serial per backend, not across worktrees (the limit
  thumbnails already documents).
- Fidelity: fonts not on the machine are substituted.

## Verification

- Unit: profile text and parameters; disk → state derivation; `supports` per
  extension and content type; `useDepSetup` fold (speech's tests moved).
- Machine test: a real `spawnConfined` refused a network connect and a read
  under `$HOME` (skipped where the host cannot confine).
- `./equin build`, then on the worktree build: the user's mail thread's
  `.pptx` → needs-setup → Install → slides shown; reopen → instant; a corrupt
  `.pptx` → failed with Retry; network log shows no request from soffice.
  Latency of first and repeat open recorded in the push message.
- e2e `office/e2e/slides-preview.ts` (manual, heavy: installs LibreOffice)
  opening a committed fixture deck.
- `register_before_after` for the pane.
