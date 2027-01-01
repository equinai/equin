# proc-table

Every process on the machine, read from the kernel, and the one way to put
another process in darwinbg without spawning anything (`core/` — bun:ffi,
never from `web/`):

```ts
const l = listProcesses(); // { kind: "read", processes } | { kind: "unsupported", reason }
// each: { pid, ppid, pgid, uid, name, startUs, zombie } — one sysctl, whole in a sandbox too
const t = readProcessTable(); // { kind: "read", processes, unreadable } | { kind: "sandboxed" | "unsupported", reason }
// each: { pid, ppid, uid, name, startUs, runningThreads, cpuNs } — one syscall per process
schedulingPriority(pid);      // highest base priority among its threads (≤ 4: darwinbg), or null
processArgv0(pid);            // argv[0] (sysctl KERN_PROCARGS2), or null
processArgv(pid);             // the whole argv, or null
readProcessGroup(pgid);       // { kind: "read", members: [{ pid, ppid, zombie, name, command }] } | unsupported
signalProcessGroup(pgid, sig); // "signalled" | "exited"; throws GroupSignalRefusedError on a live group it may not signal
processPath(pid);             // the executable's path, or null
demoteToBackground(pid);      // demoted | already-background | gone | failed (errno, priority read back) | unsupported
```

- **Why no `ps`.** On 2026-12-01 at 01:05 UTC, with every core held by
  normal-priority spinners, `ps` took 12–20 s at 0 CPU (process creation was
  stuck behind a starved darwinbg thread holding a kernel lock) — minutes
  before a watchdog panic. `proc_listallpids` + one
  `proc_pidinfo(PROC_PIDTASKALLINFO)` per pid: ~930 pids, ~660 readable (the
  rest are root's), 3.3 ms in all.
- **`schedulingPriority`** is read from the threads (their `pth_priority`):
  31 default, 20 for a launchd job or an `equin · agent` tree, **4 once
  darwinbg** (`BACKGROUND_PRIORITY`). Not the task's `pti_priority`: a Bun
  child of a darwinbg process read 31 there with every thread at 4 (`ps -o
  pri` 4, 2026-12-01). Nor `getpriority(PRIO_DARWIN_PROCESS, <other pid>)`,
  which answers 0 for a darwinbg process. On demand per process (a call per
  thread, up to 32), not in the table.
- **`name`** is the executable's (`pbi_name`, 31 bytes): an agent's Claude
  Code process reads `claude`; its `equin · conv-<id> · <title>` is only in
  argv[0] — `processArgv0`.
- **`cpuNs`** is user + system, scaled from mach ticks by the timebase (as
  packages/proc-rusage).
- **`demoteToBackground`** is `setpriority(PRIO_DARWIN_PROCESS, pid,
  PRIO_DARWIN_BG)` — what `taskpolicy -b -p` does — verified by reading the
  threads' priority back (checked 2026-12-01: a launchd-started `sleep` 20 → 4).
  One-way: lifting a process out of darwinbg from outside does not work from
  an agent session (packages/spawn-priority).
- **`readProcessGroup`** is one `sysctl kern.proc.pgrp.<pgid>` (an array of
  `kinfo_proc`, what `ps -g` reads): the group's members, **zombies
  included** — libproc's per-pid reads answer ESRCH for a zombie. `zombie` is
  also true for a member still inside its exit (`P_WEXIT`), which like a
  zombie runs no code and cannot be signalled. `command`
  is the argv joined by spaces, as `ps -o command=` prints it; `(<name>)` for
  a zombie.
- **`signalProcessGroup`** is the one way to signal a group (lint
  `proc-table/no-raw-group-signal`). macOS answers EPERM both for a group of
  only zombies and for one that is not ours; it lists the group to tell them
  apart: all exited → `exited`, a live member → throws naming it. `signalled`
  means delivered, not stopped. An id ≤ 1 is refused (`kill(-1)` is every
  process of the account).
- **Which one.** Who runs, and under whom: `listProcesses`. What every
  process uses: `readProcessTable`, from outside a sandbox. What a process you
  started (and its children) uses: `listProcesses` for the pids, then
  `readProcRusageSync(pid)` (packages/proc-rusage) for each.
- **Inside Claude Code's Bash sandbox** (the Agent Bash sandbox: every command
  and script an agent runs) `ps` cannot be started at all (it is setuid: EPERM
  at exec). `listProcesses` works whole, and a group's members and the argv of
  the sandbox's own processes are read. A process outside is not readable per
  pid: `processArgv`, `processPath` and `schedulingPriority` answer null
  without asking (`runsOutsideOsSandbox`), since the kernel logs every refusal,
  one or two records each. `demoteToBackground` answers `gone` for one, and
  `failed` (EPERM) for the sandbox's own. For the same reason
  `readProcessTable` asks nothing there and answers `sandboxed`: it used to
  answer `read` with 4 of 1,147 processes, and agents' scripts calling it in a
  loop put 11,612 records in one second of the log (2026-12-23), which then
  dropped the denials the refusal check looks for.
- Off macOS: `unsupported` (no Linux reader yet); `processArgv` → null.

Users: the machine watcher's CPU saturation backstop (debug/sentinel); what a
spawned child left in its process group (infra/spawn's `endProcessGroup`,
which `./equin test` runs after every test file); the fsmonitor daemon list
(infra/git/fsmonitor, from `listProcesses`).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Every process on the machine, no spawn: listProcesses() lists them all (pid, parent, group, uid, name, start time) in one sysctl on macOS, whole inside an OS sandbox too; readProcessTable() adds the CPU time in ns of each process this account may read, one libproc call each, and answers `sandboxed` inside an OS sandbox, where the kernel would refuse and log nearly every one; schedulingPriority(pid) the highest base priority of its threads (4 when darwinbg — the task's own priority misses darwinbg inherited across a spawn); processArgv0(pid) its argv[0] and processArgv(pid) the whole command line; readProcessGroup(pgid) a process group's members, zombies included, in one sysctl (what `ps -g` reads); signalProcessGroup(pgid, signal) signals a whole group and tells one that has exited (zombies included) from one it may not signal, which throws; processPath(pid) its executable's path; demoteToBackground(pid) puts another process of this account in darwinbg (setpriority PRIO_DARWIN_PROCESS) and reads the priority back. A `ps` spawn can block for many seconds on a machine whose cores are saturated; these calls do not spawn. Says so where it cannot tell (unsupported off macOS).
- Core:
  - Uses:
    - `packages/os-sandbox.insideOsSandbox`
    - `packages/os-sandbox.runsOutsideOsSandbox`
  - Exports (types):
    - `Demotion`
    - `GroupProcess`
    - `GroupSignalOutcome`
    - `ListedProcess`
    - `ProcessEntry`
    - `ProcessGroup`
    - `ProcessList`
    - `ProcessTable`
  - Exports (values):
    - `BACKGROUND_PRIORITY`
    - `demoteToBackground`
    - `GroupSignalRefusedError`
    - `listProcesses`
    - `processArgv`
    - `processArgv0`
    - `processPath`
    - `readProcessGroup`
    - `readProcessTable`
    - `schedulingPriority`
    - `signalProcessGroup`
- Cross-plugin:
  - Imported by:
    - `auth/privileged-access`
    - `auth/privileged-access/host-run`
    - `auth/privileged-access/process-stop`
    - `conversations/workspace/repo/project-runs`
    - `debug/sentinel`
    - `framework/cli/call-handoff`
    - `framework/cli/test`
    - `infra/git/fsmonitor`
    - `infra/jobs/supervised-job`
    - `infra/secrets`
    - `infra/spawn`
    - `infra/spawn/keeper`
- Exemptions:
  - Exempts itself from:
    - `boundaries/no-platform-api` — `core/internal/proc-table.ts` (debt)
    - `proc-table/no-raw-group-signal` — `core/internal/group-signal.ts` (sanctioned)
  - Exempted by: `packages/proc-table` (0 debt)

<!-- AUTOGENERATED:END -->
