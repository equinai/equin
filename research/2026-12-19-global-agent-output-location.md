# Agents can only write where they are allowed to: an OS sandbox with one list of places

Rewritten 2026-12-20 after review and two audits (task-1797693699-p53j02). The first version
put a command-reading Bash guard first and the sandbox second. The audits showed that order
was backwards.

## Context

An audit of `~` (2026-12-19) found folders agents created wherever they liked:
`~/equin-vm-runs` (68 runs), `~/films`, `~/.equin-prearm-*`, `~/Documents/anthropic-interview`,
`~/Documents/linkedin-messages`, plus repo scripts that `mkdtemp` straight into `~`
(`~/.bp-cold-*`, `~/.bp-measure-*`, `~/.equin-clean-install`).

Why it was possible:

- **No sanctioned place for lasting output.** `$EQUIN_SCRATCH` is throwaway. An agent producing
  something to keep invents a folder.
- **Write/Edit is fenced, Bash is not.** `guards/core/guards/main-edits.ts` refuses a Write/Edit
  outside the workspace, `/tmp` and declared data dirs. Bash, and everything a script does, has
  no boundary.

### What the audits measured (30 days, 2,892 sessions, 145,443 Bash calls)

- **64 Bash calls in 14 sessions** wrote outside the proposed list; 4 Write/Edit calls in 1
  session. About one session in 200.
- Where: `~/Downloads` (27 calls / 7 sessions), another project's checkout `~/__A__/dev/game`
  (19 / 2), `~/Movies/equin` (7 / 2), `~/Documents` (4 / 2), files directly in `~` (5 / 2), a
  test fixture `~/.equin-e2e-probe` (2 / 1). Nearly all are deliverables for the user.
- No hand-typed command wrote to a tool folder outside the list.
- **Command reading is the wrong tool.** A scan that flags unmodelled commands given a home
  path is about 90% false alarms. And two of the three unexplained folders were made by code
  the agent ran, which no command scan sees:
  - `~/films`: a test run with `./equin test` passed `--out=~/films/x.mp4`; the code under test
    made the real folder.
  - `~/.equin-prearm-*`: a probe script's `mkdtemp` in `~` (inferred; transcript pruned).
  - `~/equin-vm-runs`: the VM install-recording tasks of mid-November (inferred; transcripts
    deleted). No repo script names it.

### Decided with the user

- **Scratch** is for session-only files.
- **`$EQUIN_OUTPUT`** is one shared, configurable folder (the user's value is `~/__A__/agents/`).
  No per-conversation subfolder. Lasting work goes in a topic-named subfolder (`films/`,
  `anthropic-interview/`), reused when the topic already has one.
- **`~/Movies/equin` is not allowed.** The recorder's recordings go in the output folder too.
- **Audit before enforcing** (done, above). No nightly home audit.
- The two Documents folders are already moved into `~/__A__/agents/`.

## The model

**An agent's Bash, and every process it starts, cannot write outside a short list of places.**
The OS enforces it (Claude Code's sandbox: Seatbelt on macOS, bubblewrap on Linux). Reads stay
open everywhere.

### Three places with one meaning each

| Place | For | Lifetime |
|---|---|---|
| The workspace (worktree, or the task's project folder) | repo changes | until pushed |
| `$EQUIN_SCRATCH` | logs, probes, screenshots, test fixtures | this session |
| `$EQUIN_OUTPUT/<topic>/` | anything meant to be kept | forever |

### The write list, declared once

One pure function, `agentWritePlaces(launch)`, returns the list for one launch:

- the workspace
- `$EQUIN_SCRATCH` and `/tmp`
- the data root `~/.equin`
- the output folder
- the main checkout's `.git` folder (a worktree's commits and rebases write there)
- tool caches and state: `~/.cache`, `~/.bun`, `~/.npm`, `~/.cargo`, `~/.rustup`, `~/.local`,
  `~/go`, `~/Library/Caches`, `~/.claude`, `~/.claude.json`

Not on it: `~/Downloads`, `~/Documents`, `~/Movies`, `~/Desktop`, the rest of `~`, the main
checkout's working tree, other worktrees.

The launch computes it once. The sandbox settings, the Write/Edit guard and the refusal message
all read that one value, so they cannot disagree. The Write/Edit tools are not covered by the
sandbox (it wraps Bash only), so `main-edits` stays as their boundary, reading the same list.

### Exceptions

- **`./equin push` runs outside the sandbox, by name.** It fast-forwards the main checkout and
  talks to GitHub; allowing the main checkout would allow every worktree. It is reviewed repo
  code.
- **`./equin build`, `test`, `check` and `run` stay inside.** `~/films` came from a test; an
  exempted `test` would let that through again. Making them work inside is Part 0's job.
- **A folder outside the list, when a task really needs it:** a grant the user approves
  (Part 4). No agent can grant itself access.

## Part 0: the trial (first; it decides the rest)

No agent has ever run repo commands under the sandbox: only the Ask equin and decision
side-chat profiles are sandboxed today, and neither runs `./equin`
(`conversations/plugins/workspace/plugins/scratch/server/internal/launch-fragment.ts`).

Launch one worktree agent from this build with the sandbox on and the list above, and settle:

- **The settings keys.** Read Claude Code's settings docs for the write list
  (`sandbox.filesystem.allowWrite`, from memory), Unix sockets, localhost and outbound network,
  and `excludedCommands`. Nothing below is final until this is read.
- **`taskpolicy -b`.** `infra/spawn` demotes child processes
  (`packages/spawn-priority/core/internal/background.ts`), and the sandbox forbids
  `setpriority`; it already broke every Bash command once for sandboxed agents
  (`runtime-sdk/bin/agent.ts:133-142`). Expected fix: spawn-priority skips demotion when the
  process is sandboxed, as the agent prefix already does.
- **Postgres and PgBouncer sockets** in `~/.equin/postgres/socket`: a write entry is probably
  not enough; connecting needs the Unix-socket allowance.
- **Localhost TCP** to the gateway, and **outbound network** for `bun install` (npm registry).
- **`./equin build`, `test`, `check`** each run to green inside the sandbox.
- **Whether a changed write list needs a restart** of the agent to apply (Part 4 depends on it).
- **Linux:** bubblewrap and `socat` must be installed; the installer would provide them. Not
  checked on a Linux box in this task; filed as a follow-up if the trial cannot cover it.

If build or test cannot be made to work inside, stop and bring the finding back: the fallback
(exempting them) reopens the `~/films` case and is the user's call.

## Part 1: the output folder and the list

### 1a. The setting

- `defineConfig({ name: "agent-output", fields: { folder: dirPathField({ label: "Agent output
  folder", default: "~/equin-agents" }) } })`, in a new leaf plugin
  `infra/plugins/launcher/plugins/agent-output/`, next to `agent-scratch`.
  - Pattern: `companions/plugins/browser-extension/plugins/recorder/core/config.ts` and its
    `ConfigV2.Register` / `ConfigV2.WebRegister`.
  - The default is neutral since forks have other layouts. The user sets `~/__A__/agents`.
- **One resolver**, `agentOutputDir()`: reads the config, expands it (`resolveHostPath`), and
  refuses a value that is `~` itself, an ancestor of a checkout, or inside one. The launch,
  the repo scripts and the recorder all call it, so the folder is never "unset" for repo code,
  including a human's terminal run.
- **Host-wide, not per worktree.** A worktree's own config would hand its agents the default
  and create `~/equin-agents`. The resolver reads main's value; how (config layer or a read
  through main) is settled when implementing, and the build verification checks it.
- **Nothing creates the folder at launch.** The agent runs `mkdir -p "$EQUIN_OUTPUT/<topic>"`.

### 1b. Delivering it

- Env key `OUTPUT` in `infra/launcher/plugins/env-names/core/internal/env-keys.ts`, next to
  `SCRATCH`; added to `AGENT_SESSION_DELIVERED_ENV` and `envEntries` in
  `conversations/plugins/agent-launch/server/internal/agent-session-env.ts`.
  `agentSessionEnv` is sync, so its caller (`runtime-sdk/machine/internal/agent-process.ts:264`,
  which already uses `getConfig`) resolves the folder and passes it in.
- The write list is delivered the same way, as one more key (`WRITE_PLACES`), so the guard hook
  reads the launch's list instead of rebuilding it.

### 1c. `main-edits` (Write/Edit/NotebookEdit)

- Its allowlist becomes the delivered list (`ctx.writePlaces`, through `guards/bin/hook.ts`,
  `core/context.ts`, `core/types.ts`), compared by real path as it does for data dirs today.
- It reads `notebook_path`; today a NotebookEdit passes unchecked (`file_path` is absent).
- The denial's hint names scratch vs output.
- A human session has no delivered list and keeps today's behaviour.

### 1d. The rule in `CLAUDE.md`

The "Scratch files" bullet under "Tools & environment" becomes:

> **Where files go.** Your worktree for repo changes. `$EQUIN_SCRATCH` for anything only this
> session needs (logs, probes, screenshots, test fixtures). `$EQUIN_OUTPUT/<topic>/` for
> anything meant to last (films, exports, generated documents) — reuse the topic's folder if it
> exists. Nowhere else in `~`: the sandbox refuses the write.

## Part 2: the sandbox on worktree launches

- The launch adds the sandbox settings with the list from `agentWritePlaces`, the socket and
  network allowances Part 0 found, `allowUnsandboxedCommands: false`, and `./equin push` as the
  one excluded command. Same shape as the scratch profile's `SANDBOX`, now with a write list.
- **Behind a switch, off by default:** "Agent Bash sandbox", a boolean in a config of its own
  (`agent-sandbox`), which is also the kill switch.
- **A refusal the agent can act on.** A sandbox refusal reads "Operation not permitted". A
  hook on the failed Bash result adds where the file should go (scratch or output) and how to
  ask for a folder (Part 4). Its exact form comes from Part 0.
- **Every refusal is recorded** as a report (path, command, conversation), so a wrong refusal
  shows up and the list is corrected from data.
- **No `home-writes` Bash guard.** The first version's guard is dropped: it would miss
  script writes and refuse reads.
- **Rollout:** one agent, then a few, then the default flips. Review the refusal reports for
  the first week.
- **Not covered:** a human's `claude`, and Claude desktop sessions (91 Bash calls in 30 days
  ran from `~/Library/Application Support`). They are not app launches.

## Part 3: repo code stops writing into `~`

| Code | Today | Becomes |
|---|---|---|
| `web-artifacts/scripts/measure-frontend-cold.ts:41,65`, `measure-artifact-build.ts:30` | `mkdtemp` in `~`, never removed | under `os.tmpdir()`, removed in a `finally` |
| `website/plugins/promo-film/e2e/film.ts:64`, `remix.ts:38` | `~/Downloads/showcase` | `agentOutputDir()/showcase` |
| `promo-film/e2e/internal/music.ts:47,141` (reads) | `~/Downloads/showcase/music-candidates` | the same folder under the output dir |
| `website/plugins/pages/plugins/tips/e2e/internal/tip-video.ts:89` | `~/Downloads/tips` | `agentOutputDir()/tips` |
| `apps/file-explorer/browser/e2e/select-and-move.ts:66-75` | `~/.equin-e2e-move-*` | the app's stand-in home (`served-home.ts`) pointed at scratch |
| `infra/file-watcher/shared/journal.test.ts:25` | `mkdtemp` in `~` | a folder under `~/.equin` (it only needs the same volume as `~`) |
| `sidequests/clean-install/run.sh:86` | `~/.equin-clean-install` | `$EQUIN_SCRATCH/...` when set, else `mktemp -d`. It drives `tart` (`~/.tart`), so the user runs it or grants the folder |
| `e2e-harness` `--out` (`args.ts:81`), `piano-candidates.ts:37` | expand a caller's `~` | unchanged; the sandbox refuses a bad value |
| the recorder (`companions/.../recorder/core/config.ts`) | default `~/Movies/equin` | default `agentOutputDir()/recordings` |

- `film.ts` numbers `equin-v<N>` from the files already there, so the existing
  `~/Downloads/showcase` and `~/Downloads/tips` contents move with the change, and so do the
  recordings in `~/Movies/equin`. The user's files: moved only on their say.
- Docs that spell the old paths: `promo-film/CLAUDE.md`, `website/plugins/media/CLAUDE.md`,
  `tips/CLAUDE.md`.
- No check banning `join(HOME_DIR, …)`: the legitimate uses outnumber the bad ones, and the
  sandbox enforces at the point of writing.

## Part 4: asking for a folder outside the list (a later task)

Modelled on `request_main_write` (`auth/plugins/privileged-access`: request row, card in the
transcript and the health report, Approve with Touch ID, time-limited, audited).

1. The agent's write is refused. The message says how to ask.
2. The agent calls `request_folder_write({ path, reason })` and waits.
3. The user sees a card: the folder, the reason, Allow / Deny.
4. On Allow, the folder joins that task's write list until the task ends or the user closes it.
   If Part 0 shows the sandbox reads its list only at launch, the agent is resumed with the
   wider list.
5. On Deny, the agent is told, with the user's note.

Until this exists, an agent that needs such a folder stops and tells the user. The audit puts
that at a handful of sessions a month (creating a new project checkout was the main case:
`~/__A__/dev/game`, 2 sessions).

## Verification

- **Unit tests:**
  - `agentWritePlaces`: the list for a worktree launch and for a project launch.
  - `agentOutputDir`: refuses `~`, a checkout's ancestor, and a path inside a checkout.
  - `main-edits`: allows `$EQUIN_OUTPUT/…`, checks `notebook_path`, refuses `~/Documents/x`.
  - `agent-session-env`: `EQUIN_OUTPUT` and the write list are delivered and on the allowlist.
- **Run:** `./equin test plugins/framework/plugins/tooling/plugins/guards
  plugins/conversations/plugins/agent-launch plugins/infra/plugins/launcher`.
- **Build,** then a child agent launched from this build with the switch on:
  - `echo $EQUIN_OUTPUT` shows main's configured folder, and no `~/equin-agents` appears.
  - `mkdir ~/x` and `python3 -c "open('<home>/x','w')"` both fail, and the message names scratch
    and output.
  - a write under `$EQUIN_OUTPUT/test/` passes, by Bash and by the Write tool.
  - `./equin build`, `./equin test <a DB-backed suite>` and `./equin check` pass.
  - a commit and a rebase pass (the main checkout's `.git`).
  - the refusals above appear as reports.
  - the `~/films` case: a test writing `--out=~/films/x.mp4` fails instead of creating it.
- **Switch off:** the same agent relaunched runs unsandboxed.

## Size and order

1. **Part 0** in this conversation. Its result is reported before anything else lands.
2. **Parts 1 and 3** do not depend on the sandbox and can land first: they give agents the
   output folder and stop repo code writing into `~`.
3. **Part 2** lands behind its switch once Part 0 is green.
4. **Part 4** is a child task.

If Part 0 shows the build needs more than the spawn-priority fix and a few settings, this
becomes a supervisor task with Parts 1+3, 2 and 4 as children.
