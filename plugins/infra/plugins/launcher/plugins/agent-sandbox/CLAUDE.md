# agent-sandbox

The Agent Bash sandbox: Claude Code's OS sandbox (Seatbelt) around the Bash of
every worktree agent and every agent in a registered repository, so a command **and everything it starts** (a test, a
probe script) can write only to the launch's write list. Reads stay open, but Claude Code hides stored
credentials (`~/.ssh`, `~/.aws`, …).
Plan and measurements:
[`research/2026-12-19-global-agent-output-location.md`](../../../../../../research/2026-12-19-global-agent-output-location.md)
(Parts 0 and 2).

- **One switch, on by default** (`agentSandboxConfig`, Settings → Config →
  Agent Bash sandbox), also the user's off button. Read by the launching
  backend at every agent start (`runtime-sdk`'s `bashSandboxOf`), so it applies
  to agents started or resumed afterwards, never to a running one: the CLI
  reads its sandbox once. A worktree's own build reads its own setting (how a
  change here is verified without touching main's agents).
  - **Setting it in a worktree build to verify: write the override file**,
    `~/.equin/state/config/<worktree>/gens/<generation named by HEAD>/infra/launcher/agent-sandbox/agent-sandbox.jsonc`
    holding `{ "enabled": false }` (no `// @hash` line: the backend stamps
    it and applies it at once, and a later build's generation carries it).
    Not through the build's Settings page with the `browser_*` tools: a
    browser session's config writes are put back when it closes, 10 minutes
    after its last call (task-1797813666-7uwzgf).
  - **On main it cannot go that way**: main refuses an agent session's
    config write (403), and a person's own toggle is in no revert ledger.
- **A checkout older than the sandbox** (before `c719ea9b55`, 2026-12-20) has a
  guard that puts text in front of its push, so the push would run inside and
  could not land (one from before `d61b5d7a37`, 2026-11-26, would even move the
  remote's main first). The agent process, which runs the
  launching backend's code, refuses it and gives the rebase to run
  (`oldCheckoutPushRefusal`; the checkout is known by `PUSH_READY_MARKER`). Its
  older test runner spawns `ps`, so `./equin test` fails there too until rebased.
- **One list.** `agentSandboxSettings(places)` takes the launch's
  `agentWritePlaces` value — the one delivered as `EQUIN_WRITE_PLACES` and read
  by the Write/Edit guard — and allows writes and Unix sockets there (plus
  `/private/tmp` for `/tmp`, and the per-user temp dir for sockets). To open a
  place, add it to `agent-write-places`; nothing here names a folder.
- **Only `./equin push` runs outside** (`SANDBOX_EXCLUDED_COMMANDS`), matched
  by the CLI on the exact call: `./equin push -m "…"` as the whole Bash call.
  Not `build`, `test`, `check`, `run` or e2e scripts: `~/films` was made by a
  test. In a worktree only (`pushOutside`): a registered repository runs
  nothing outside (it lands through the `land` tool, run by the backend).
- **A registered repository** (the `repo` workspace) gets the same list —
  its checkout, its repository's git dir, scratch and temp, the output
  folder, the caches — plus the folders the user declared for it (Settings →
  Config → projects → Folders its tools write). Measured on a Godot project:
  git and a headless import work inside; the project's check fails until
  Godot's data folder (`~/Library/Application Support/Godot`) is declared.
  A refusal there names that setting.
- **Nothing of `~/.claude` is writable inside, and the user's settings file
  cannot weaken a session.** Measured with Claude Code 2.1.345 and a
  throwaway home (task-1797786288-aqkydx):
  - `~/.claude/settings.json` is a settings source of every session, read
    live. Written there (from outside), `sandbox.filesystem.allowWrite` and
    `sandbox.excludedCommands` ADD to a launch's own, and
    `sandbox.filesystem.disabled: true` turned a running session's sandbox
    off at its next command. `enabled: false` and `allowUnsandboxedCommands:
    true` there change nothing; `permissions.additionalDirectories` and
    `Edit(…)` allow rules neither.
  - The checkout's own `.claude/settings.json` and `settings.local.json`
    (which an agent's Write/Edit can reach) are read — an `env` set there
    arrives — but their `sandbox` lists, `filesystem.disabled`,
    `additionalDirectories` and `Edit(…)` rules change nothing: Claude Code
    drops a repository's entries under `allowUnsandboxedCommands: false`.
  - Claude Code itself refuses a sandboxed command's writes to that file
    (append, overwrite, `rm`, `mv` over it, a symlink, a hard link, renaming
    `~/.claude`), to `~/.claude.json` and to most of `~/.claude` (`skills`,
    `commands`, `agents`, `plugins`, `hooks`, `projects`, `CLAUDE.md`), even
    with the folder on the write list. Other names there (`plans`, `tasks`,
    `teams`, `cache`, `keybindings.json`, any new one) were writable.
  - So the list no longer holds `~/.claude` nor `~/.claude.json`
    (agent-write-places): Bash needs neither — the CLI writes its own state
    from outside the sandbox, a command's working files are under
    `/tmp/claude-<uid>` — and every switch that weakens the sandbox is set
    strict in the launch's settings (`STRICT_SWITCHES`), which outrank the
    user file for a single value. The lists cannot be closed that way: they
    are the user's to write, and no tool of an agent can (the Write/Edit
    guard reads the `files` places only).
- **Not a wall against an agent that means to get out.** The data root is on
  the list (builds, the database), and with it this switch's own config file,
  each agent's launch.json and the database; a worktree's guards and
  `./equin` (which `push` runs outside) are files of its own checkout, and a
  hook written into a checkout's `.claude/settings.local.json` runs outside
  like every hook. The
  sandbox stops code that writes where it should not, by mistake or by
  habit; it does not contain a hostile one.
- **macOS only** (`agentSandboxApplies`): elsewhere an agent starts without
  it, whatever the switch says. On Linux a sandboxed command cannot reach the
  gateway on localhost (docs, not measured), so a default that is on must not
  stop agents there.
- **A refusal the agent can act on** (`sandboxRefusalOf`, `sandboxRefusalHint`,
  run by the agent process's tool-result hook): the CLI adds no note to
  "Operation not permitted", so the hint says where the file goes
  (`$EQUIN_SCRATCH`, `$EQUIN_OUTPUT/<topic>/`) and how to ask the user for a
  folder outside the list (`request_permission`, `folder.write`). The note names its call (the command, one line,
  clipped, and the refusal line): Claude Code shows a hook's note beside the
  results, so in a parallel batch an agent read one as its neighbour's.
  **The output's words only raise the question; the kernel's log answers it**
  (`confirmedRefusal`): a printed transcript, log or fixture holds the same
  lines. On such words the agent process, which runs outside the sandbox, reads
  what the kernel denied during the call (`log show`, 1 to 3 s, 5.6 s for a
  5 min call; only then) and drops a refusal it does not record. A denial
  reaches that log late on a loaded machine, or never (the kernel drops
  records in a flood), so an absence counts only once a denial the agent
  process made itself (`sandbox-exec`, a marker file, a new one per read) is
  there; records about every refusal line answer at once, with no marker.
  When neither is there after 10 s (30 s if a read is still running), the agent still gets the note, and the report
  says it is not confirmed and why. A real refusal whose record was dropped
  while a marker's was not reads as a quoted one: no note, no report. What the kernel records does not say whose call it
  was, so each line is matched to denials about it (`recordedLines`: its path,
  its program, the tool it starts with). A line naming no path that matches
  none, while the kernel stopped some process, is noted and recorded as
  unconfirmed: real or quoted, nothing says which.
  **A limit of the sandbox itself is told, never reported** (`isSandboxLimit`):
  the kernel names the operation it denied, and a setting opens only files and
  the network. A set-uid program (`ps`: `forbidden-exec-sugid`), a signal, a
  priority (`taskpolicy`, `renice`: `system-sched`) get a note that says so and
  what to do instead.
  **No note is a dead end**: each one names a permission to ask for
  (`folder.write` for a folder, `process.stop` for a signal, `host.run` for
  anything else), never "stop and report" nor a command for the user to run.
  Not seen: a refused read named only relatively
  (`cd` into a folder macOS privacy protects, then `ls`).
  A refusal in a background command's output (`run_in_background`) gets no
  note: the hook sees the call's launch, not its output. Each refusal is recorded as an `agent-sandbox-refusal`
  report (Debug → Reports), one row per cause (`refusalPlaceOf`): the folder
  aimed at, a folder the write list holds and Claude Code closes
  (`write list: .claude`), the operation when no path is known, and one
  row for all that could not be confirmed.
- **Claude Code's own files in a checkout stay closed, whatever the list says**
  (measured with 2.1.358, 2026-12-30): `.claude/settings.json`,
  `settings.local.json`, `skills`, `hooks`, `agents`, `commands`, `.mcp.json`,
  `.vscode`, `.idea`, `.gitmodules` and a few more. The next start loads them,
  so no setting opens them. The Edit and Write tools can write those of the
  agent's own worktree.
  - **A rebase across them** cannot work in Bash: git stops half-way and
    `--abort` is refused too. `.githooks/pre-rebase` refuses it before git
    changes anything, asking the kernel (`[ -w ]`), and says what to do: make
    main's change with Edit or Write in a temporary commit (git then has nothing
    to write and drops it), or push, which rebases outside. Main changed a skill
    in 24 of 1,392 commits over 30 days.
  - **Not caught by the hook**: a `--onto` target, `--root`, `checkout`, `merge`,
    `cherry-pick` (git has no hook before them), `--autostash` over an
    uncommitted edit to such a file, a first file in a protected folder that
    does not exist yet, a checkout older than the hook. Those get the refusal
    hint, which says not to repeat or abort, and to ask for the git command
    that finishes or undoes it (`host.run`).
  - **Main deleted one**: no tool of an agent can delete it, so a rebase before
    the push takes `host.run`.
  - **A build that must rewrite `.claude/settings.json`** (the agent policy
    changed) fails with the content to give it (`ClaudeSettingsClosedError`).
- **A refusal whose output the command discarded is not seen**
  (`mkdir ~/x 2>/dev/null`): the write is still refused, but there is no
  hint and no report. It can be seen: `log stream --predicate 'sender ==
  "Sandbox"'` (no privilege needed) prints each denial with its operation,
  path, process name and pid, and a tag Claude Code puts in its profile
  (`CMD64_<hash>_END__<id>_SBX`, the id per CLI process). Not built: the log
  is the whole machine's (about 14 denials a second with two agents idle,
  most of them every sandboxed command's startup noise); telling whose
  denial it is needs either that undocumented tag or the parents of a
  process that has usually exited; and it is one more long-lived child per
  agent. Worth it only if Claude Code hands the denials to a hook itself.
- **A browser comes from outside.** Chromium cannot start inside (Claude
  Code 2.1.345: the Mach service it registers is refused), so a script gets
  one the launching backend starts outside the sandbox, for that script
  alone: the `outside-browser` sub-plugin. The e2e harness's `withBrowser` and
  the `layout-geometry` suite do it by themselves, with no flag; `--attach`
  works as before. Still failing inside: a launch on a persistent profile or
  with an extension (the browser-extension probes), and a checkout whose
  Playwright minor differs from the launching backend's.
- **Other hosts are reached through Claude Code's local proxy**, which
  clients that read the proxy variables follow (curl, git, bun, Python, `gh`). A plain `ssh` does not (no name resolves); repo
  code dials through `infra/ssh`, which uses the proxy inside.
- **Known limits inside** (Claude Code 2.1.345): `ps`, `pgrep` and signals to outside
  processes are refused, and so is a darwinbg demotion (`setpriority`); the
  sleep clock's wake / sleep times are unreadable; the tests `./equin push`
  runs are outside. The machine's processes can
  be listed (`packages/proc-table`'s `listProcesses`), but what an outside one
  runs or uses cannot be read: `readProcessTable` answers `sandboxed`, and
  `infra/git/fsmonitor`'s daemon list names the gits it could not ask.
- **Code that must work inside needs nothing the sandbox forbids.** Processes
  are read from the kernel (`packages/proc-table`: the list, a group's
  members, an argv), never with `ps`; temp files go under `os.tmpdir()`,
  never a fixed `/var/tmp` (macOS's shell `mktemp` ignores `TMPDIR` for
  `/var/folders`, which is not writable inside). A suite that tests exactly
  what is forbidden (the real `ps`, a real demotion) skips there, with the
  reason beside the skip: `insideOsSandbox()` (`packages/os-sandbox`, the
  kernel's answer) or `canWriteOwnDarwinTier()` (`packages/spawn-priority`).
- **A sandboxed `./equin test` files only clean passes** as verdicts about
  the code (`framework/cli/test`'s harvest): a failure inside may be the
  sandbox's, and a filed one reads everywhere as "already failing on main";
  a pass that skipped a case may have skipped what the sandbox forbids.
- **A folder the user granted** (`folder.write`) is on the list like any other
  place, from the agent's next start. The record of the grants is the one place
  the sandbox denies by name (`filesystem.denyWrite`), since a granted
  `~/Library` holds it.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Registers the Agent Bash sandbox switch for Settings → Config. Registers the Agent Bash sandbox switch (Settings → Config): run the Bash of every agent in a worktree or a registered repository inside Claude Code's OS sandbox, writing only to the launch's declared write list. On by default; macOS only.
- Web:
  - Contributes: `ConfigV2.WebRegister` "agent-sandbox"
  - Uses: `config_v2.ConfigV2`
- Server:
  - Contributes: `ConfigV2.Register` "agent-sandbox"
  - Uses: `config_v2.ConfigV2`
- Core:
  - Uses:
    - `config_v2.defineConfig`
    - `fields/bool/config.boolField`
    - `framework/cli/cli-name.CLI_NAME_PATTERN`
    - `infra/launcher/env-names.envName`
  - Exports (types):
    - `KernelDenial`
    - `SandboxRefusal`
  - Exports (values):
    - `agentSandboxApplies`
    - `agentSandboxConfig`
    - `agentSandboxSettings`
    - `confirmedRefusal`
    - `DENIAL_MARKER`
    - `isSandboxLimit`
    - `oldCheckoutPushRefusal`
    - `parseKernelDenials`
    - `PUSH_READY_MARKER`
    - `refusalPlaceOf`
    - `refusalRecorded`
    - `SANDBOX_EXCLUDED_COMMANDS`
    - `sandboxRefusalHint`
    - `sandboxRefusalOf`
- Cross-plugin:
  - Imported by: `conversations/runtime-sdk`
- Sub-plugins:
  - **`outside-browser`** [exempt] — The outside browser's backend half: POST /api/agent-sandbox/outside-browsers starts one detached lease process outside the Agent Bash sandbox — a bundle of bin/lease.ts serving the installed…

<!-- AUTOGENERATED:END -->
