# An agent can always ask: `host.run`, `process.stop`, and refusals that name them

Task: task-1798834059-bduo4z. Extends
[`2026-12-20-global-agent-permissions-one-system.md`](2026-12-20-global-agent-permissions-one-system.md).

## Context

The user must never have to run a command for an agent. Today an agent can ask for four
things (`main.write`, `account.write`, `box.window`, `folder.write`). Anything else its
sandbox refuses ends with a command pasted into the user's terminal:

- leftover processes (D18, D29 and conv-1798821580-71yt1l): test processes used about
  3 cores from Dec 23 to Jan 1;
- a rebase stopped half-way over `.claude/` (D9), a file left in a protected folder,
  Postgres' `initdb`, an `scp` with the user's key.

The sandbox's own note says "no setting or permission opens that". Goal: every refusal has
a request the user can approve, and the agent gets the result.

## What the agent types

```
request_permission({
  permission: "host.run",
  scope: { command: "launchctl kickstart -k gui/501/com.example.x" },
  reason: "Restart the stuck launchd helper",
  minutes: 5,                       // the longest it may run: default 10, at most 60
})

request_permission({
  permission: "process.stop",
  scope: { pids: [85644, 85645] },
  reason: "Stop two test workers left from Dec 23",
})
```

It ends its turn. Approving is the whole act: equin does it, closes the grant, and wakes
the agent with the result. Nothing to hand back.

## 1. One-call grants (`auth/privileged-access`)

A new lifetime, `once` (as built; the plan first reused `call`, which stays for the guards' future bypasses):

```ts
lifetime: { kind: "once", defaultMinutes, maxMinutes,   // how long the call may run
            start(grant, scope): Promise<void> }        // hands it to a durable job
```

- **Approve**: the grant opens as now, then `start` is called in place of `deliver`.
- **Finish**: the job calls `finishOnce(grantId, { result, stoppedByUser? })`. It closes the grant with a
  new close reason, `used`, stores the text in a new nullable column `result`, and wakes
  the agent with it through `tellAgent`. An agent that has gone leaves the result on the
  card.
- **At most once.** A call is never retried. If the machine or the child dies half-way,
  the agent is told "it may have run in part: check before asking again".
- **Expiry** does not close a call that is running: the job's own time limit ends it.
- **Close now** on a running call stops it. The session ending does not: the user approved
  the act, not the session.
- **Statement**: `uses: "once"` for a call. `uses: "window"` and its bytes do not move, so
  the boxes' gate is untouched (the golden tests must pass unedited).
- **`verbatim(scope)`**: new optional declaration field, stored on the grant when asked:
  the exact text the user approves. The card and the health row's detail draw it as a
  monospace block, whole, never cut. On the health row, a request that has one offers
  **Review** (unfolds it, Approve below the text) in place of Approve, so nothing is
  approved unread.

Migration: two nullable columns (`result`, `verbatim`) and the `used` close reason.

## 2. `host.run` (new child plugin `privileged-access/plugins/host-run`)

- **Signed, always.** No click fallback. The signature covers the whole command and its
  folder, not a hash the user cannot read.
- **Scope**: `{ command, cwd? }`. `cwd` defaults to the agent's own checkout. At most
  8,000 characters, and no control character but newline and tab. Invisible and
  direction-changing characters are refused: the text shown must be the text run.
- **Run** by main's backend through `defineSupervisedJob` (`argv` body, one attempt), so it
  survives main redeploying itself, which happens many times a day. `/bin/zsh -c`, no
  terminal, no input, ended with its process group at the time limit.
- **Environment**: the user's, without equin's own secrets and launch variables.
- **Output**: the last 10,000 characters go to the agent, with the exit code. The whole
  log stays in the run's file, named in the message.
- **Refused when asked**: `sudo` (no terminal to type a password in) and a full `git push`
  or `./equin push`, which have their own route. These are hints against wasted requests,
  not a wall: the user reading the command is the check.
- **Guidance**: last resort. Use the sandbox, then a narrower permission, then this. One
  self-contained command that prints what it did; never print a secret, since the output
  lands in the transcript.

## 3. `process.stop` (new child plugin `privileged-access/plugins/process-stop`)

- **Approved by a click.** The user may raise it to Touch ID in Settings.
- **The agent gives only pids** (1 to 20). Main reads each one's command, start time and
  parent from the kernel (`packages/proc-table`) in `ask.resolve`; the agent cannot
  describe them. `verbatim` lists them.
- **Refused when asked**: a pid that is gone, another account's, pid 1, and equin's own
  backend, gateway and database. A process belonging to another running agent is allowed,
  and its conversation is named in the list.
- **At approval** each process is matched again by pid **and** start time, so a reused
  number is never killed. SIGTERM, then SIGKILL after 5 s to what remains.
- **Result**, per pid: stopped, already gone, or now another process (left alone).
- Works through a short `seconds` job; nothing detached is needed.

## 4. No refusal is a dead end

- `agent-sandbox/core/internal/refusal.ts`: every branch of `sandboxRefusalHint` ends with
  a request. A refused signal names `process.stop`. `ps`, `launchctl`, a priority,
  Chromium and the closed `.claude` files first say what to do inside, then name
  `host.run`. "No setting or permission opens that" goes. A half-done rebase is finished
  by asking, not by "a person in a terminal".
- **The background gap**: a refusal in a background command's output gets no note, so the
  rule must also be known up front. A `SystemPrompt.Section` ("When you cannot do
  something yourself") says: never give the user a command to run; ask with
  `request_permission`. Claude Code's own sandbox text tells agents the opposite ("give
  them the exact command to run"), so the section names that advice and overrides it. It
  reaches every agent, including those in registered repositories.
- One line in `CLAUDE.md` under "Your Bash runs in the Agent Bash sandbox".
- The CLAUDE.md files of `agent-sandbox` and `privileged-access` are updated.

## What still needs the user

Approving; typing a password (`sudo`, an SSH passphrase); a macOS privacy prompt the first
time the backend touches a protected folder; hearing or seeing something physical.

## Limits, stated

- `process.stop` is a click, and a click can be forged by an agent that means to. It stops
  accidents, like every `approved` permission.
- `host.run` runs as the user, with the user's keys. The Touch ID over readable text is
  the whole protection.
- A command's output can contain secrets. equin cannot know, so the guidance says it.
- Requests are granted on main only, as for every permission main enforces.

## Order of work

One conversation, one push:

1. The engine: lifetime, `finishOnce`, statement, columns, card, Review. Tests first.
2. `process.stop`.
3. `host.run`.
4. Refusals, the prompt section, docs.

## Verification

- **Engine** (DB tests beside `grants.test.ts`): a call opens, finishes once, closes
  `used`; a second finish is refused; a dead child says "may have run in part"; expiry
  leaves a running call alone. The golden statement tests pass unedited.
- **`host.run`**: `clickApprove` proves a click never opens it; real runs for exit 0,
  exit 1, the time limit ending a whole process group, long output, a restart mid-run
  (not run twice); refusal of invisible characters.
- **`process.stop`**: real child processes: stopped, ignores SIGTERM, already gone, and a
  start time that no longer matches is left alone.
- **Refusals**: every branch in `refusal.test.ts` names a permission.
- **Browser**, on my build: exhibits for both cards and the health row, before / after
  shots, and `approve-passkey.ts` extended with one `host.run` approved by its virtual
  passkey, whose command really runs.
- **Left for main, after the push**: the first real Touch ID on `host.run`. Proposed use:
  the two leftover processes of D18 (85644, 85645), through `process.stop`, if they are
  still the same ones.
