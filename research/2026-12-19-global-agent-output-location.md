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
- **`$EQUIN_OUTPUT`** is one shared, configurable folder (default `~/equin-agents`, which
  the user kept).
  No per-conversation subfolder. Lasting work goes in a topic-named subfolder (`films/`,
  `anthropic-interview/`), reused when the topic already has one.
- **`~/Movies/equin` is not allowed.** The recorder's recordings go in the output folder too.
- **Audit before enforcing** (done, above). No nightly home audit.
- The two Documents folders are already moved into the output folder.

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
- the account's own temp folder (`/var/folders/…/T` on macOS: `mktemp` goes there whatever
  `TMPDIR` says)
- tool caches and state: `~/.cache`, `~/.bun`, `~/.npm`, `~/.cargo`, `~/.rustup`, `~/.local`,
  `~/go`, `~/Library/Caches`
- for a registered repository: the folders the user declared for it (`writePlaces`)

Not `~/.claude` nor `~/.claude.json` (on it until task-1797786288-aqkydx): no command needs
them, and the user settings file there widens every agent's sandbox (Part 2b).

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

## Part 0: the trial (done, task-1797771379-mliv6b, fixes in `a9020c356f`)

Measured on macOS with Claude Code 2.1.345, a child `claude -p --settings <file>` in a
worktree. Full report: the last message of conv-1797771381-jtpql0.

- **A worktree agent can work inside the sandbox, with one exception: Chromium cannot start
  there** (`bootstrap_check_in …MachPortRendezvousServer: Permission denied`; no setting opens
  it). So the `layout-geometry` check (hence `./equin build` and `./equin check` end red on
  that one check) and e2e scripts that launch their own browser fail inside. A script attached
  to a browser started outside (`--attach`) works. What to do about it is the user's decision
  (dec-1797779527-ox93hi); nothing is exempted.
- **Settings keys that worked:** `sandbox.enabled`, `failIfUnavailable`,
  `autoAllowBashIfSandboxed`, `allowUnsandboxedCommands: false`, `excludedCommands`,
  `filesystem.allowWrite`, `network.allowLocalBinding`, `network.allowUnixSockets` (a folder
  entry covers the sockets in it: the data root for Postgres and PgBouncer, the main `.git`
  for git's fsmonitor, `/var/folders` for the agent browser's socket).
- **Two fixes were needed and pushed:** `taskpolicy -b` (a `setpriority`) is refused inside,
  so a sandboxed session gets no shell prefix and `EQUIN_NO_SPAWN_PRIORITY=1`; the boot id
  sysctl is refused, so the agent process reads it outside and delivers `EQUIN_BOOT_SESSION`.
- **Works inside:** writes to every place of the list and refusals elsewhere; the gateway on
  localhost; outbound network through the sandbox proxy (bypass permission mode); `git commit`
  and a rebase; `./equin test` on a DB-backed suite; `./equin build` up to its verdict.
- **The excluded command is matched on the exact call.** `./equin push -m "…"` as the whole
  Bash call runs outside; behind `cd . &&`, with `$(…)`, a redirection or a full path it stays
  inside and fails.
- **A refusal shows only the tool's own error** (`Operation not permitted`), no sandbox note.
- **A changed list does not reach a running agent;** it applies on resume. A settings file in
  the worktree is ignored under `allowUnsandboxedCommands: false`, so an agent cannot widen
  its own list.
- **Other limits inside:** `ps`, `pgrep` and signals to outside processes are refused; the
  sleep clock's wake and sleep times are unreadable; the tests `./equin push` runs are outside.
- **Linux (docs only):** `allowLocalBinding` has no effect (each command gets its own
  loopback), so the gateway is unreachable inside; `allowUnixSockets` is ignored. The sandbox
  is treated as macOS-only until a real Linux trial.

## Part 1: the output folder and the list

### 1a. The setting

- `defineConfig({ name: "agent-output", fields: { folder: dirPathField({ label: "Agent output
  folder", default: "~/equin-agents" }) } })`, in a new leaf plugin
  `infra/plugins/launcher/plugins/agent-output/`, next to `agent-scratch`.
  - Pattern: `companions/plugins/browser-extension/plugins/recorder/core/config.ts` and its
    `ConfigV2.Register` / `ConfigV2.WebRegister`.
  - The default is neutral since forks have other layouts. The user kept it.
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

## Part 2: the sandbox on worktree launches (built, task-1797779549-ql6y39)

- **The switch:** `agent-sandbox` config, "Agent Bash sandbox", also the kill switch; off by
  default when built, on by default since 2026-12-22 (`infra/launcher/plugins/agent-sandbox`). The launching backend reads its own value
  at every agent START (`runtime-sdk` `bashSandboxOf`), so it applies to agents started or
  resumed afterwards; a worktree's build reads its own setting, which is how it is verified
  without touching main's agents.
- **Which launches:** a workspace opts in (`LaunchFragment.bashSandboxBySwitch`); only the
  worktree kind does. Scratch launches keep their profile's own `sandbox`; a registered
  external repository (`repo` kind) was added in Part 2b.
- **A per-start field, not a setting of the launch:** a relaunch reuses the launch's settings
  object, so the sandbox lives in launch.json's `bashSandbox`, rebuilt at each start and
  merged into the settings by the agent process.
- **One list:** `agentSandboxSettings` is fed the list decoded back from the session
  environment's `EQUIN_WRITE_PLACES`, the value the Write/Edit guard reads. `/tmp` is also
  spelled `/private/tmp`; Unix sockets are allowed in the same places plus `/var/folders`.
- **Only `./equin push *` is excluded.** Measured on the call's text after the hooks rewrote
  it: `./equin push -m "…"` runs outside, also with a message of several lines, a `;`, `&&`
  or `$HOME` inside the quotes, and with `run_in_background`. It stays INSIDE with anything
  in front (`cd . &&`, `X=1`, `export X=…;`), a pipe, a redirection, a full path, or a
  backtick or `$(` anywhere in the message (even in single quotes). No pattern covers a
  compound call. Two consequences, both fixed here:
  - the `call-deadline` guard prefixed every push with `export EQUIN_CALL_DEADLINE=…;`, so
    every push ran inside. A call that is one bare push now gets the instant as the push's
    first argument (`--call-deadline=<ms>`, adopted by `bin/cli.ts` before parsing);
  - a push inside can reach the remote (the network is open) but not the main checkout, so
    it would fail late. `push` now asks the kernel first (`access(W_OK)` on the main
    checkout, which the profile answers without a write) and refuses before its commit,
    rebase, checks and lock, printing the call to type.
- **File events:** `network.allowMachLookup: ["com.apple.FSEvents"]`. Without it no FSEvents
  stream starts inside and every `./equin test` fails at its temp-dir watch (measured both
  ways). A lookup only: it opens no write.
- **Linux:** agents run without the sandbox (a launch was refused while the switch was off by
  default).
- **A refusal the agent can act on:** the agent process (not a guard: it is outside the
  sandbox and in-process) hooks `PostToolUse` and `PostToolUseFailure` on Bash. Measured: a
  failed call arrives on `PostToolUseFailure` with the output in `error`; `mkdir ~/x; echo ok`
  succeeds and arrives on `PostToolUse`; `additionalContext` reaches the agent from both. The
  hint names the refused path, `$EQUIN_SCRATCH`, `$EQUIN_OUTPUT/<topic>/`, and says a folder
  outside the list needs the user. A refusal naming no write (`ps`, a signal) gets the list of
  what the sandbox forbids and the push call shape. Not seen: output the command discarded
  (`2>/dev/null`).
- **Every refusal is recorded** as an `agent-sandbox-refusal` report (path, command,
  conversation), category `harness`, one row per folder aimed at (`~/Downloads`), at most 50
  events per agent process.
- **No `home-writes` Bash guard.**
- **Docs:** root `CLAUDE.md` (push call shape; what does not work inside), the guards,
  agent-launch, runtime-sdk and agent-sandbox docs.
- **Rollout (done, on by default since 2026-12-22; see "The default flips" below):** one agent, then a few, then the default flips. Review the refusal reports for
  the first week. Before the flip: the Chromium decision (D2), the suites listed below, the
  `repo` workspace kind, and a Linux trial or a permanent macOS-only rule.
- **Not covered:** a human's `claude`, and Claude desktop sessions. They are not app launches.

### Part 2 verification (2026-12-20, two child agents launched through the app with the switch on)

- launch.json carried `bashSandboxBySwitch: true` and the whole `bashSandbox`; the agent ran in
  the foreground tier.
- Refused, each with the hint: `mkdir ~/x`, a Python `open` in `~`, `mkdir ~/x; echo continued`
  (exit 0, through `PostToolUse`), `ps -p 1` (the other hint). Each made an
  `agent-sandbox-refusal` report with the path, the command and the conversation; entries
  directly in `~` share one row.
- Allowed: a write, read and delete under `$EQUIN_OUTPUT/<topic>` and under scratch; a commit,
  `git fetch origin main` and a rebase; `./equin test plugins/tag-tree` (DB-backed: 5 bun
  files and 26 vitest tests pass, once the FSEvents lookup was allowed).
- Push, with the launcher swapped for a stand-in that prints where it runs, in a checkout
  holding this change: `./equin push -m "…"` and a message of several lines ran OUTSIDE (with
  `--call-deadline=<ms>` as first argument); `cd . && …` and `… 2>&1 | tail -5` ran INSIDE.
  Inside, `canWriteMainCheckout` answered false for the main checkout and true for the
  worktree, which is what makes the real push refuse at its start.
- Switch off, the agent's process ended, next turn: launch.json `bashSandbox: null`, and
  `ps -p 1` printed launchd.

**Suites failing inside** (sample: 515 files of `plugins/database`, `infra/spawn`,
`infra/file-watcher`, `infra/jobs`, `infra/git`, `infra/paths`, `tooling/guards`,
`framework/cli`, `runtime-sdk`, `agent-launch`, `infra/launcher`, `plugins/packages`):

| Suite | Why |
|---|---|
| **the runner itself** (`infra/spawn` `process-group.ts` `listGroup`) | spawns `ps -g` to list what a test file left behind: EPERM, the run ends without a verdict (3 of 7 runs) |
| `infra/spawn/core/process-group.test.ts`; `jobs/supervised-job` `supervisor`, `terminal`, `observe` tests; `git/fsmonitor` `lifecycle.test.ts`; `packages/pid-file-holder` (2 tests) | spawn `ps` |
| `packages/spawn-disclaim` `disclaim-exec.test.ts` (2 tests) | read a child's argv with `ps` |
| `packages/proc-table` `proc-table.test.ts` (1 test) | expects a demotion to darwinbg, refused inside |
| `packages/process-name` `shared-bun.test.ts` | `mkdtemp` in `/var/tmp` |
| `cli/deploy` `converge-script.test.ts` (most tests) | its shell script's `mktemp` lands in `/var/folders/…/T`, not writable inside |
| `cli/doctor` `doctor.test.ts` (1 test), `tooling/guards` `runner.test.ts` (3 tests) | not diagnosed |
| `database/embedded/major-upgrade` `upgrade.test.ts` | also fails on main (report-1797275133-k0t453) |
| `layout-geometry`, e2e scripts that start a browser | Chromium cannot start inside (Part 0) |

A sandboxed run of a clean checkout records these as failing runs of main's code ("already
failing at the merge base"), which main's test runner then has to verify.

**Listed then as needed before the default flips** (what became of each: "The default flips"): the Chromium decision (D2); the runner's `ps` (list the group
from `packages/proc-table`, which needs no spawn) and the suites above; Linux; a checkout older than this change
cannot push while sandboxed (its guard still exports in front of the push) until rebased;
the asking tool of Part 4.

## Part 2b: the three gaps left by Part 2 (task-1797786288-aqkydx, 2026-12-20)

Measured with Claude Code 2.1.345 in a throwaway home (`HOME` in the session's scratch, a
stand-in for the model API answering scripted Bash calls), so the user's real `~/.claude` was
never written.

**1. `~/.claude` on the write list.**

- The user settings file is a settings source of every session and is read live. Written from
  outside the sandbox: `sandbox.filesystem.allowWrite` and `sandbox.excludedCommands` add to
  the launch's own (a session started afterwards wrote the added folder, and ran the added
  command outside); `sandbox.filesystem.disabled: true` written mid-session let the session's
  next command write anywhere. `sandbox.enabled: false`, `allowUnsandboxedCommands: true`,
  `permissions.additionalDirectories` and `Edit(…)` allow rules changed nothing.
- A sandboxed command cannot write that file: Claude Code refuses it itself, with `~/.claude`
  on the list (append, overwrite, `rm`, `mv` over it, a symlink, a hard link, renaming
  `~/.claude`). Also refused: `~/.claude.json`, `settings.local.json`, `remote-settings.json`,
  `CLAUDE.md`, and `skills`, `commands`, `agents`, `plugins`, `hooks`, `projects`, `sessions`,
  `shell-snapshots`, `session-env`. Written: `plans`, `tasks`, `teams`, `cache`, `telemetry`,
  `keybindings.json`, `history.jsonl` and any name Claude Code does not know.
- Bash needs nothing there: with neither on the list, commands run, keep their working
  directory, run in the background and return large outputs (the CLI writes its own state
  from outside the sandbox; a command's working files are under `/tmp/claude-<uid>`).
- Landed: both are off the list; the launch's settings set every weakening switch to its
  strict value (`filesystem.disabled: false` measured to hold against the user file).
- The checkout's own `.claude/settings.json` and `settings.local.json` are read (an `env`
  set there arrives) but their `sandbox` lists, `filesystem.disabled`,
  `additionalDirectories` and `Edit(…)` rules change nothing.
- Left, by design: the user file's lists add to every agent's. They are the user's.

**2. The `repo` workspace kind** is sandboxed by the same switch: the standard list, the
folders the user declared for the repository (Settings → Config → projects), and no command
run outside (a `./equin` file in a foreign checkout would be one). Measured on the Godot
project of the 2026-12-10 sessions: a headless import runs inside; its check script fails at
`mktemp -d` until the account's temp folder is on the list (now it is, for every launch), and
then at Godot's own data folder until that is declared.

**3. A refusal whose output was discarded** can be seen in the OS log (`log stream`, no
privilege: operation, path, process, pid and Claude Code's own per-process tag). Not built:
attribution to a conversation needs that undocumented tag or the parents of a process that
has exited, on a machine-wide stream.

**Verified through the app** (three agents launched from this worktree's build with the
switch on, 2026-12-20): a worktree agent was refused `~/.claude/settings.json`,
`~/.claude/plans/…`, `~/.claude.json` and a new folder in `~`, each with the hint; its
`mktemp -d`, a `cd` kept across calls, a commit, a 458 KB output and `./equin test` on
`infra/launcher` (29 files) and `tag-tree` passed. Two agents in a throwaway registered
repository: git status and a commit worked; a stand-in `./equin push` ran INSIDE (its write
outside the list was refused); the folder declared for the repository was written and an
undeclared sibling refused; `ps` and `~` refused with the hint (no push text). Four
`agent-sandbox-refusal` rows. The user's real `~/.claude/settings.json` was never written
(same bytes and mtime after).

**Not a wall.** The data root is on the list, and with it the switch's config file, every
agent's launch.json and the database; a worktree's guards and its `./equin` (run outside by
`push`) are the agent's own files, and so is a hook in a checkout's `.claude/settings.local.json`. The sandbox stops stray writes, not an agent that means
to get out.

## The default flips (2026-12-22, task-1797893175-hptjta)

The switch is on by default. It stays the user's off button. On Linux it applies to nothing:
agents start without the sandbox.

What became of what was listed as needed first:

- **Chromium:** a script gets a browser started outside (agent-sandbox `outside-browser`).
- **The runner's `ps` and the suites above:** fixed or skipped inside (task-1797786275-bsn69x).
  `major-upgrade`'s `upgrade.test.ts` is skipped inside: `initdb` needs System V shared memory.
- **A folder outside the list:** `folder.write`, with "Always allow".
- **The `repo` workspace kind:** sandboxed too. A refusal there names "Folders its tools write".
  The user's `game` project still needs Godot's data folder declared; they were asked, and the
  flip did not wait for it.
- **A checkout older than `c719ea9b55`:** the agent process refuses its push before it runs and
  gives the rebase to do. The push would have run inside and failed; one older than
  `d61b5d7a37` would have moved the remote's main first.
- **The `agent-sandbox-refusal` reports:** none on main, where the switch had never been on.

Found by an agent launched from the build with no override, and fixed here:

- **`gh` failed every request** (`x509: OSStatus -26276`): Go checks certificates through
  `com.apple.trustd.agent`, now one of the sandbox's Mach lookups.
- **`./equin box run` could not dial:** a sandboxed `ssh` reaches nothing by itself. The ssh
  primitive now goes through Claude Code's proxy command when it runs inside.

Not working inside, by design or not worth opening: an agent's plain `ssh` (no name resolves,
and Claude Code hides `~/.ssh` and other stored credentials from commands), a browser on a
persistent profile or with an extension, `ps`, `pgrep`, signals to outside processes.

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

**Built 2026-12-22** as the `folder.write` permission; see step 3 as built in
[`2026-12-20-global-agent-permissions-one-system.md`](2026-12-20-global-agent-permissions-one-system.md).
The text below is the plan as first written.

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
