# run

`./equin run <script.ts> [args…]` — run a repo script with this
worktree's own dependencies guaranteed.

> **Never `bun <file>`. Always `./equin run <file>`.**

## Why the verb exists

Module resolution walks *up* the directory tree, and worktrees live under the
main checkout. So `bun plugins/…/e2e/foo.ts` from a worktree that has no
`node_modules` of its own does not fail — it quietly resolves every dependency
out of `<main checkout>/node_modules`. If that tree is absent or being rewritten
at that instant (main auto-builds on every push, so the window recurs), bun's
auto-install takes over instead, and auto-install ignores the caret range, the
exact version and `bun.lock` alike: it resolves the bare specifier to registry
`latest`.

The consequence, stated without the Playwright specifics that surfaced it: *a
repo script resolves its dependencies from whichever checkout's installed tree
it happens to find first.* A branch that bumps a dependency does not get its
bump. Playwright is simply the one whose mismatch is visible, because it carries
an out-of-band chromium binary and dies with `Executable doesn't exist at …`; a
`drizzle-orm` two minors off would just behave subtly differently.

`bin/index.ts` already runs `ensureDeps()` before dispatch, for every verb, from
a static import closure that reaches no npm package. So this command inherits
the one thing a bare `bun` invocation cannot have: **this worktree's own
`node_modules`, installed from this branch's lock**, plus the postinstall
provisioning that goes with it. Roughly 140 ms when the deps stamp is already
fresh.

It is deliberately **one general verb, not `./equin e2e`.** The defect is
not e2e-specific — the `scripts/` directories under `plugins/` hold a dozen more
runnable scripts, one of which writes to the database through `drizzle-orm` —
and an e2e script is just a script, whose target URL and reporting the harness
already owns.

## The exception, which must be written down

Not every script may route through here.

- **Agent-invoked scripts → `./equin run`.** Dependencies guaranteed.
- **Machine-invoked scripts → stay npm-free, run bare.**

A handful of scripts are launched by the *system*, at moments when there is no
CLI to route through:

| script | launched by | why it cannot use `run` |
|---|---|---|
| `tooling/plugins/provision/scripts/run-provisions.ts` | `bun install` itself | routing it through `run` would recurse into `ensureDeps` |
| `database/plugins/embedded/scripts/start.ts` | the gateway | no CLI in the loop |
| `tooling/plugins/guards/bin/guard.ts` | Claude Code's PreToolUse hook | fires long before anything is built |

They work bare because they are **npm-free by construction** — verified in an
uninstalled worktree, where `guard.ts` and `flock-wait.ts` both resolve their
full import graph with no `node_modules` present. That property is what makes
them exempt, and it is the thing to preserve if you edit one: the day such a
script grows an npm import, it stops being runnable at the moment it is
launched.

## Shape

The reference shape from `plugins/format/`: `cli/index.ts` is the data-only
declaration, `cli/run.ts` the implementation it reaches through a lazy
`import()`. The declaration loads on every `./equin` invocation
(`cli:command-declarations-light` measures its closure); `run.ts` loads only
when this command runs.

**Passthrough.** Everything after `<script>` belongs to the script — `--headed`
and `--url http://…`, and `--help` too. Commander's default is to claim any
flag it recognizes and reject any it does not, so the declaration sets
`passthroughArgs: true`; the mapper turns that into commander's
`passThroughOptions()`, which stops option parsing at the first operand. No
`--` separator is needed. `./equin run --headed foo.ts` still fails
loudly — the flag precedes the script, so no script was named.

**It refuses rather than running something else.** A path that does not exist,
is not a regular file, is not a module, or resolves outside this checkout (and outside the session's
scratch dir, below) is an
error naming both the path you typed and the path it resolved to. Bun would
happily execute a directory's `index.ts` or a file in a sibling checkout — and
the sibling checkout is precisely the failure this command closes, so it must
not be reachable through the command that closes it.

**One place outside the checkout is accepted: the session's own scratch dir**
(`$EQUIN_SCRATCH`), where the root `CLAUDE.md` sends every one-off file. Without
it, an ad-hoc analysis script had no way to run: this command refused it, and
the `bun-script` guard rewrote a bare `bun "$EQUIN_SCRATCH/x.ts"` into the same
refused call — so agents fell back to Python or wrote scratch scripts into the
worktree. A scratch dir belongs to no checkout, so nothing in it can pull another
tree's code; what it lacks is a tree to walk up into. So bun is pointed at THIS
one: `NODE_PATH=<root>/node_modules` for the script's bare npm imports, and
`--tsconfig-override <root>/tsconfig.json` for its `@plugins/…` path aliases.
Relative imports between scratch files resolve as usual; a repo file it imports
resolves from its own location — this checkout. The match is by real path
(`/tmp` is `/private/tmp`), and only the session's own dir: another session's
scratch dir, or any other temp path, is still refused.

**The accepted extensions are the guard's — the same declaration, not a copy of
it.** `MODULE_EXTENSION` lives in `guards/core/module-extension.ts` and is
imported from there by both halves of the rule: the `bun-script` guard denies
`bun <file>` for exactly these extensions and sends the caller here, and this
command accepts exactly these extensions. An extension this command refused but
the guard denied would leave that caller with nowhere to go, and a dead-end hint
is worse than no guard — so the two sets are one set, and there is nothing left
to keep in sync. `.ts`, `.tsx`, `.js`, `.jsx` and their `.mts`/`.cts`/`.mjs`/`.cjs`
forms.

It reaches past `.ts` for a live reason:
`sidequests/ui-mastery/scripts/screenshot-conversation-with-file.mjs` does
`import { chromium } from "playwright"` — this exact defect, in this exact
dependency, in a `.mjs`.

The import is in `cli/run.ts`, the deferred implementation, never in
`cli/index.ts` — a declaration's static closure is measured by
`cli:command-declarations-light`.

**It forwards, it does not judge.** The child's exit code becomes this process's
exit code; the child inherits stdin/stdout/stderr, so it is indistinguishable
from the script run by hand. A child killed by a signal is reported as a
failure even when its exit code is 0 — it did not finish, it was killed.

**One exception: an e2e script that failed in a run the machine slept through
exits 81** (`SUPERVISED_EXIT_SLEPT_THROUGH`), under an `INTERRUPTED BY SLEEP`
line. Browser timeouts count time asleep, so that failure proves nothing about
the app; a scheduled run is run again instead of reported
(`infra/jobs/supervised-job`). A pass stays 0, a usage refusal stays 2.

## Every script is an op; an e2e script and a heavy script are admitted

Every script run plants the worktree op marker and lands an op-log record —
`withDirectOp` from `op-runtime`, shared with `check` and `test` — so it shows
in the Ops views, and the machine-usage owner sampler charges its process tree
to `agent ops`. The script's own exit code is still the one this process exits
with. Two kinds:

- **`e2e`** — a script under a plugin's `e2e/` directory (the convention the
  e2e harness owns, read through its `core` barrel's `isE2eScriptPath`). It
  drives the deployed app with a browser, so it is **admitted**: one slot of
  the `e2e` pool (its queue time a `host-grant` wait), and the conversation's
  op banner reads "E2E in progress".
- **`script`** — any other. **Recorded; admitted before it starts when heavy,
  and when it opens a browser.** A light script that opens none has no slot to
  wait for or hold (a one-off
  data script must not queue behind builds) and no grant handed down — a
  `./equin check` it spawns acquires its own. It does not read as the
  conversation working either (`OP_KINDS.script.readsAsWorking: false`): it
  may be a watcher or a dev server that never ends, and the banner and sidebar
  chip would read "working" for as long as it lived — and a bare
  `./equin await` skips it for the same reason (`./equin await script` still
  waits on one).

Neither kind records a count of work done: no script reports one, and a guess
would be worse than none.

### A script that opens a browser takes an `e2e` slot then

`withBrowser` asks this run for a slot before it opens a browser, wherever the
script's file is ([`browser-slot`](../../../../../infra/plugins/host/plugins/browser-slot/CLAUDE.md)).
The run takes one from the `e2e` pool (`ctx.withBrowserSlot`), says on stderr
when it queues, and gives it back when the last browser closes. So a scratch
script queues like an e2e one: 44 % of scratch runs (512 of 1,166,
2026-12-23 → 2027-01-02) drove a browser, and six at once slowed main for 80 s.
Its browsers' memory is charged to the run by the machine-usage sampler, as
measured; the slot itself reserves none.

### A heavy script takes a memory share before it starts

How heavy a script is cannot be declared (the heavy ones are one-off
investigation scripts whose author does not know either) and is not assumed
(charging the unknown a quantum would queue every small script). It is
**measured**:

- Every plain script reports its peak physical footprint as it exits
  (`spawnPassthrough`'s `peakFootprint: "report"`), and the run appends it to
  the host-wide **script-peak ledger** (`logs/script-peaks/script-peaks.jsonl`,
  `cli/internal/script-peaks.ts`), under the script's repo-relative path — the
  same script in every checkout — or a scratch script's absolute path.
- Before it spawns, a run reads that script's records
  (`cli/internal/script-weight.ts`, `scriptWeight`): **heavy** when the
  largest peak of its last 5 runs within 14 days is at least one quantum
  (`PER_UNIT_BYTES`, 3.6 GB — the `cpu` pool's own unit).
- A heavy script takes `ceil(peak / quantum)` `cpu` units (at most the
  background window) with `work: "script"`, rigid in the background lane —
  one process cannot narrow to a short share — and says so on stderr. It then
  waits like a check when the host is short of memory, and runs lifted to the
  foreground like every grant holder. Its share is reserved its own
  recorded peak, whatever units it was granted (the holder marker's
  `weightBytes`, host-admission's `shareReserve`).

Limits: the **first** heavy run of a script is not admitted (it is still
charged against the window by the sampler, like every op); a script killed by
a signal reports no peak; only the script's own process is measured, not its
children (its browsers are bounded by the `e2e` slot above). Numbers, alternatives and what is left open:
[`research/2026-11-24-global-heavy-script-memory-admission.md`](../../../../../../research/2026-11-24-global-heavy-script-memory-admission.md).

**A `script` run at darwinbg prints its tier on stderr, before and after its
output.** It inherits the session's background tier, which throttles CPU and
I/O (a plugin-tree bench read ~3× slow, and the false reading cost a task).
Wall times it measures are not foreground costs: a bench must leave darwinbg
(an admitted grant, as e2e does) or report the tier with its numbers.

Non-e2e scripts used to leave no trace at all. On 2026-11-06 four agent-run
`blocking-fs/scripts/inventory.ts` held 2.2–3.8 GB each (~11 GB) on a host
under memory pressure, the largest processes on the machine, and nothing named
them
([`research/2026-11-06-global-host-pressure-by-owner.md`](../../../../../../research/2026-11-06-global-host-pressure-by-owner.md)).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: `./equin run <script.ts> [args…]` — run a repo script against THIS worktree's own dependencies; the correct spelling of `bun <file>`, which silently resolves another checkout's installed tree.
- Cli:
  - Uses: `framework/cli/op-runtime.withDirectOp`

<!-- AUTOGENERATED:END -->
