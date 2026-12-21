# deps

Optional dependencies — a Python env, later a dataset or a built binary —
declared once, **installed on demand** off the event loop into a
content-addressed host-wide cache, with their **state visible**, and **kept
current** by gated updaters. Design: `research/2026-09-29-infra-deps-v2.md`.

## Using it

```ts
// plugins/<feature>/deps/index.ts — the plugin's `deps/` barrel
import { defineDep } from "@plugins/infra/plugins/deps/deps";
import { pythonEnv } from "@plugins/infra/plugins/deps/plugins/python/deps";

export const audioPython = defineDep({
  id: "audio-python",
  owner: "infra/audio-analysis",
  description: "Python audio tools",
  sizeHint: "≈500 MB",
  source: pythonEnv({ project: "plugins/infra/plugins/audio-analysis/python" }),
  // a source with no updater must say `updates: { none: "<why frozen>" }` (tsc)
});
export default [audioPython];   // what codegen collects into the registry

// in a supervised job's run body (or a CLI command) — never a request handler:
const ready = await ensureDep(audioPython, exec);        // exec: ExecContext
const out = await runPython(ready, { module: "pkg.mod", input, output: Schema, timeoutMs });

// from a request handler (event-loop safe):
const now = await readyNow(audioPython);                 // { kind: "ready", ready } | absent | installing | failed
if (now.kind !== "ready") await requestDep(audioPython); // server barrel: enqueues deps.install, returns at once
const state = await depState(audioPython);               // absent | installing | ready | failed
onDepInstallSettled(audioPython, () => resync());        // server barrel: that request's install ended

// from a check or an e2e script (host process, no ExecContext of its own):
const ready = await ensureDepViaCli(audioPython, { stdio: "inherit", grant: null }); // `./equin deps install` child
// a check passes the grant its op holds: ensureDepViaCli(dep, { stdio: "capture", grant: ctx.grant })
```

- **Declare in `deps/index.ts`.** `deps/` is a barrel folder of its own
  (`plugin-id`'s `RUNTIME_FOLDERS`): host-only, reachable from `server`,
  `central`, `cli`, `check`, `e2e`, `scripts` and `bin`, never from `web` or
  `core` (the engine reads `paths/core`, `homedir()` at module eval). Its row
  reaches `deps`, `core` and `data-dirs`. Codegen collects every
  `deps/index.ts` with a `default` array into `core/deps.generated.ts`
  (`defineCollectedDir("deps")`, `core/collected-dir.ts`), committed and held by
  `plugins-registry-in-sync`. `declaredDeps()` / `declaredDep(id)` (async: they
  load the declarations once) read it, so a CLI op, a check or
  `./equin start` knows the set without booting a backend.
- **The engine is the `deps/` barrel** (`@plugins/infra/plugins/deps/deps`):
  `defineDep`, `ensureDep`, `readyNow`, `depState`, `removeDep`,
  `declaredDeps` / `declaredDep`, `ensureDepViaCli`, `sealDep`, `holdDep` and
  `sweepUnusedDeps` (below). The `server/` barrel holds only server work: `requestDep` and the
  `deps.install` job (plus `onDepInstallSettled`, called when a run of it
  ends, so a request path that answered "not yet" resumes by push), the
  `deps.states` live value and the endpoints. An installer kind exports from its
  own `deps/` barrel too (`plugins/python/deps`).

- **`ensureDep` demands an `ExecContext`** (`supervised-job/core`). Only a
  supervised job's `run` body (`ctx.exec`) and a CLI command
  (`cliExecContext`, from the supervised-job `cli` barrel, which no `server/`
  file may import) have one, so a request handler cannot spell the call —
  `server/internal/types.test.ts` holds the `@ts-expect-error`.
- **Host admission comes with the `ExecContext`** (`exec.admit`, one
  background unit of `withHostGrant`, filled by both mints). The engine cannot
  import `host-admission/server` from `deps/`, and a caller cannot forget it.
- **`Ready<S>`** is returned only by `ensureDep` and `readyNow`'s `ready` arm;
  runners take it, so "forgot to ensure" is a type error. `readyNow` never
  installs: it is `ensureDep`'s fast path for a request path, which pairs it
  with `requestDep` for the other arms and answers "not available yet" —
  never a stand-in result.
- **`ensureDepViaCli(dep, { stdio })`** is for a host process that holds no
  `ExecContext` and must not mint one: a check (inside an op already holding
  its host grant, where an in-process `exec.admit` could wait on itself) and an
  e2e script. One `readyNow`; if not ready, a `./equin deps install <id>`
  child (its own CLI process and admission, the same host flock), then
  `readyNow` again for the proof. `grant` (required) is the host grant the
  caller holds, or `null`: the child inherits it and its `exec.admit` spends one
  of those units instead of queueing host-wide behind its own parent
  (`admitBackground` honours `inheritedGrant()`). On a host whose whole fleet is
  one unit (8 GB: `B = 1`) that queue never ended — a build's check timed out
  installing Chromium that took 20 s alone. `"inherit"` streams the child's output,
  `"capture"` puts its tail in the error. Host code that cannot import the
  `deps/` barrel at all (a `web/`-row test driver) runs
  `./equin deps install <id> --json` itself: one line
  `{ id, identity, dir }` on stdout, progress on stderr.
- The Dependencies view, the CLI, the install job and the sweep read the
  generic declared set and name no dependency.

## Layout on disk

`cache/deps/<id>/<identity>/`: `env/` (the payload), `ready.json` (written
**last** — its presence, plus the kind's optional `isIntact(env)`, is the whole
definition of "installed"), `install.log`, `installing.json` (while the lock is
held), `failed.json`, `last-used`, `holds/`. The lock is `locks/deps/<id>-<identity>.lock`
(a kernel flock: released on death, no pid consulted).

- **Identity** = sha256 of the kind plus every declared input the kind reports
  (`identityInputs(root)`: lock hashes, the installer's own version). Nothing is
  typed in by hand; a changed input is a new identity, so a new install.
  Worktrees on one identity share an install; a worktree trialling a bump gets
  its own.
- **Install in place, not temp-dir-then-rename.** A venv is not relocatable
  (its scripts and `pyvenv.cfg` name its own path), so the kind fills the final
  `env/` under the lock, after removing any partial one. `ready.json` last keeps
  "interrupted reads as absent" exactly as a rename would.
- **Once per machine.** Slow path: take the flock (waiting re-tries `flockTry`
  every 500 ms — only ever in an out-of-process context), re-check, install
  under `exec.admit` (one background unit of `withHostGrant`).
- **`systemPackages: { linux: { apt, forUser } }`** on a declaration: what
  the OS must provide (a native build's libraries — the menu-bar helper's GTK
  and WebKitGTK). `checkSystemPackages(dep, root)` answers present / missing
  (the apt names and the root command that installs them) / unchecked (no
  dpkg); the engine checks it before an install and throws
  `MissingSystemPackagesError` naming them, never the build tool's error
  halfway in. **`linux: <ToolInstalledPackages>`** instead hands the check and
  the install to a tool of the dependency's own, for a list that depends on
  the distribution release (`playwrightSystemPackages`: Playwright's
  `install-deps`, per Ubuntu / Debian release); a check the tool could not
  make (`unknown`) never refuses an install. **`everyInstall: "<why>"`** makes
  every Linux install prepare them, not only one whose start adds a part using
  the dependency — for one installed on demand later by a process that cannot
  ask for a password (Chromium, first needed by main's unattended deploy).
  `./equin start --system-packages` lists them for install.sh
  (`systemPackagesToPrepare`), which installs them — no list of its own.
- **`admission: { none: "<why>" }`** on a source skips `exec.admit`: for an
  install too small to be worth a grant that a caller awaits on the way INTO
  an op of its own (the signal-origin shim, before `build` / `check` / `push`
  ask for theirs). Queuing there would hold the op behind the whole background
  lane, and inside a process already holding the host's slots it could wait
  for ever. The reason is required, like `updates.none`.
- **Sweep.** Daily `deps.sweep` (main-only by its schedule; the `sweep`
  sub-plugin, so the engine imports no `infra/worktree`) removes an identity
  that is current for no checkout in use (main's, and the agent checkouts
  whose attempt is retained) AND unused for 14 days, never one whose lock is
  held, and never one that is **held**. Bounded by what can be removed: idle
  and held are read first, and an identity is derived (spawning git and the
  tool in the checkout) only for a dependency with an idle, unheld install,
  stopping once each of them is found current.
- **Holds.** `holdDep(ready, holder)` writes `<identity>/holds/<holder>`: a
  durable reference from outside any checkout — the launchd job naming the
  gateway binary by path, which relaunches it at the next login long after main's
  source moved on. One hold per holder per dependency: holding a new identity
  releases the holder's old one to the sweep (`./equin start` holds
  `machine-gateway`). **`whileLocked: <lock path>`** makes it a running
  process's hold: it lasts while some process holds that kernel flock and is
  deleted as stale by the next read once nobody does (a daemon's bundle that
  links the install holds it by its in-use lock — `daemon/bundle`). A held
  install is never swept, and `removeDep` refuses it (`held`, naming the
  holders; 409 from Debug → Dependencies' Remove).

- **Kept.** A person's install (`POST /api/deps/install`: an opt-in such as
  on-device dictation, or Debug → Dependencies' Install) writes
  `<id>/kept.json` (`markDepKept`) beside the identity dirs, so it outlives
  each of them; Remove deletes it (`unmarkDepKept`). A feature's first use
  (`ensureDep`, `requestDep`) and `./equin deps install` never mark. The row
  carries it (`DepRow.kept`). The `deps.keep-current` warm-up (server half,
  `host` scope: main's boot, which follows every advance) requests every kept
  dependency whose current identity is `absent`, so an upgrade that moves its
  lock files does not undo an opt-in. `failed` is not retried on its own. The
  sweep walks directories only and leaves the mark; wiping the cache forgets
  it with the payloads. Design:
  `research/2026-12-14-infra-deps-kept-current-opt-in.md`.

## Host daemon installs

A declaration with `daemon: { holder, appliesAt }` is run by something outside
any checkout (the embedded Postgres, PgBouncer — the gateway runs their start
scripts from main's checkout). It runs **what main declares**, never the
checkout's own files: always an install in the cache, so a `bun install`
cannot rewrite the bytes under a live daemon. Main is the pin — the one
decision is the upgrade that moves the declaration, proven before it lands
(the dependency's `smoke`, below). Design:
`research/2026-11-20-infra-pinned-deps-auto-switch-v2.md`.

- **`startDaemonDep(dep, exec, { start })`** (a fresh start of the daemon):
  ensures the declared install, holds it `<holder>-running` (before `start`,
  so the sweep never takes bytes a daemon runs), runs `start`, and on success
  holds it `<holder>` — the **last install that started**. If `start` throws
  (or the install cannot be made) and the last that started is another, that
  one is started instead, once (`rolled-back`), and the declared install is
  marked `daemon-failed.json` so no later start tries it again
  (`kept-previous`); removing it (`./equin deps remove <id>` in main's
  checkout) is the retry. Nothing to fall back to, or the fallback failing
  too, throws. `start` must leave nothing running when it throws.
- **`instance`** (on both): several daemons on one dependency — the scratch
  Postgres cluster beside the durable one, each with its own PgBouncer — each
  get holds of their own (`<holder>-<instance>`, `…-running`) and a failure
  mark of their own (`daemon-failed-<instance>.json`), so one instance's start
  never moves, frees or blocks the install another runs. The health row reads
  the dependency's own daemon.
- **`markDaemonRunningGood(dep)`**: a reattach (the daemon already ran) makes
  the install it runs the fallback — a machine whose daemon predates this gets
  one at once.
- **`daemonStatus(dep, { root })`**, read only: what the live daemon runs and
  what `root` declares (same / differs, `failed` when a start fell back from
  it / unreadable). The health report's Daemon binaries row
  (`daemon-binaries` sub-plugin) shows it against main's checkout; its
  `deps/` barrel's `startDaemonOnDeclared` is what both start scripts call
  (logs the outcome, files the `daemon-binary-rollback` report).
- A switch takes effect at the declaration's `appliesAt` (the daemon's next
  fresh start): nothing restarts a shared daemon on its own.
- **`smoke: { name, argv, timeoutMs }`** on any declaration whose source names
  its updater move (`DepSource.movedAs` — package-copy: the package name): the
  upgrade runner runs it before and after that updater moves it
  (`updates/cli` `declaredDepSmokes`, beside each updater's own), so a move it
  fails is a regression put back. The daemons' smoke tests start the new
  binary on a throwaway cluster / socket; Postgres's also refuses a new major
  (its data must be migrated first, and no procedure exists yet — the upgrade
  keeps it with an npm hold below the next major, reviewed like every hold).
- **Versions.** A source may read its version (`DepSource.version`:
  `declared(root)` from a checkout, `installed(dir)` from a payload —
  package-copy reads the lock's and the copy's own `package.json`), so the row
  and the logs say "18.1.0 → 18.6.0" rather than two identity hashes.

## Sealed installs (release bundles)

A release host has no source, no toolchain and no network, so nothing can be
installed there. A declaration that must travel with a release says so:

```ts
defineDep({ …, source: build({ …, targets: "any" }), bundle: "required" });
// or bundle: { optional: "<what the app does without it>" }
```

- `bundle` type-checks only on a source with `forTarget(target)` — a kind whose
  payload is relocatable and that can install FOR a platform (`build` today;
  a venv is not relocatable). `forTarget` answers `{ ok: true, source }` (whose
  identity names the target) or `{ ok: false, reason }`, honestly.
- `sealDep(dep, { target, outDir, exec })` (what `release` runs for every
  declared `bundle` dependency, naming none) installs through the host cache
  under the target's own identity — same lock, log and `ready.json`; a second
  release reuses it — copies the payload to `<outDir>/deps/<id>/`, and records
  `{ kind, identity, dir, bytes }` in `<outDir>/deps.sealed.json` (with the
  bundle's `target`). A target the kind cannot produce fails the release for a
  `"required"` dependency and is recorded under `unsealed` (with the reason) for
  an optional one.
- **At run time**, when `deps.sealed.json` exists at the root the engine reads
  (`opts.root`, default `REPO_ROOT`), every entry point resolves from it and
  derives nothing: `ensureDep` / `readyNow` return the sealed `Ready` (no git, no
  toolchain, no cache, no `last-used`), `depState` says `ready`, and a dependency
  the bundle does not carry — or a bundle read on another platform — is `failed`
  with the reason (`ensureDep` throws it). `removeDep` refuses. The release
  launcher passes the bundle root (`bundledGateway(bundleRoot)`), because a
  compiled binary's `REPO_ROOT` is its virtual FS; a backend-side bundled
  dependency would need that root forwarded to the backend too (none exists
  yet).

- **Linked seals** (`linkSealedDep(ready, outDir)`): an install THIS host
  has, sealed by reference — `deps/<id>` a symlink to the cache payload,
  `bytes: 0`. For a bundle that only runs on the host that made it (a
  detached daemon's, `infra/spawn/daemon/bundle`), so its `readyNow` derives
  nothing from a checkout. The daemon bundle holds each linked install
  (`holdDep … whileLocked` its in-use lock), so neither a sweep nor a Remove
  takes it from under a running daemon.

## State

`depState(dep)` reads the files above (safe on the event loop) =
`locateDep(dep)` (derive the identity: spawns for a build's tool and
`git ls-files`, uv's version) then `depStateAt(dep, at)` (the install's own
files only). The `deps.states` live value (external source) pushes every
declared dep's row. It keeps the two apart, since they move at different
times: while anyone is subscribed it **holds** each identity and derives it
again only when a checkout watch hears a change under the source's
`identityPaths` (every kind declares them, a tsc error otherwise; `{ everyRead }`
for a cheap identity whose inputs no watch hears — playwright-core in
`node_modules`), and re-reads only the states when the `file-watcher` on
`cache/deps` (payloads ignored) hears an install or a `last-used` touch. A
`failed` derive is never held. Debug → Dependencies (`web/`) is a DataView
over it with Install / Remove row actions. An identity that cannot be derived
(uv missing) is `failed`, never `absent`.

## CLI

`./equin deps list | install <id> [--json] | remove <id> | upgrade [<updater>] [--only a,b] [--skip-cooldown] [--put-back]`.
`list`, `install` and `remove` import the `deps/` barrel directly — the
declarations are a generated registry and the engine is host-only code, so no
backend is booted and nothing needs to have been built (`install` passes
`cliExecContext()`). `upgrade` still boots this checkout's backend in `exec`
mode (`runExec`), because updaters are server contributions: it loads its
server-barrel imports only INSIDE the exec body (a relative
`await import("./…-body")` — plugin-boundaries R9 bans a dynamic
`import("@plugins/…")` of another plugin), since evaluating one before
`runExec` declares the runtime namespace throws (config_v2 resolves its dir at
module eval).

## Sub-plugins

- `updates` — the `Updater` contract (`core/`) and the generic runner (its
  `cli/` barrel, shared CLI machinery: baseline gates → move → candidate gates
  → retry-to-confirm (against the baseline run the same targeted way; a test
  file already failing on the baseline witnesses nothing) → narrow → prove → verdict `current | waiting | upgraded |
  partial | regressed | aborted | holds-to-review`), lifted from `plugins/toolchain`.
  Every run also lists what each updater sees newer but does not move to
  (`plan` answers `{ moves, outdated }` for its selection — `--only` widened to
  the named packages' lockstep partners — and the rows with a reason, minus
  the planned moves, are the receipt's `waiting`); a run that moves nothing
  while something waits ends `waiting`, never `current`. Every updater with a
  cooldown reports a release still inside it as WAITING (`awaiting` `{ kind:
  "cooldown", until }`, `until` from `cooldownEnd`), never drops it. **`--skip-cooldown`** is the supported bypass of the release
  cooldown (npm, uv, cargo): the runner hands `cooldown: "skip"` to every
  updater's `plan` and `apply` (the `Cooldown` type, `updates/core`), the
  receipt records it, and the gates prove every move as usual. Detection
  always honours the cooldown. A crash in `apply` is
  a regression, not an abort; anything else that throws is `aborted`, and the
  receipt always ends on a verdict. A regressed batch is bisected by unit (a
  `Move.unit` — a lockstep group — never splits), each probe re-running only the
  confirmed regressions; what passes is proven by the full gates and lands
  (`partial`), each culprit is named with what it broke. Every exit that lands
  nothing puts the files back and runs each updater's `sync` (npm: `bun
  install` + `regen-generated`), so the installs match the files again.
  **A kill too** (`updates/cli/internal/put-back.ts`): a run holds the
  checkout's upgrade lock (`worktreeArtifacts.depsUpgradeLock`, a kernel
  flock — one run per checkout) for its life, journals the files' bytes
  (`depsUpgradePutBack`) before its first move, and starts a put-back guard
  (`updates/scripts/put-back-guard.ts`, double-forked so it is re-parented
  to launchd: no group signal or process-tree kill of the run reaches it)
  blocked on that lock. The kernel wakes the guard however the run ends,
  SIGKILL included; a journal of that run still there means the moves are in
  place. Holding the lock, it puts the bytes back itself with plain fs
  (`journal-files.ts` — nothing boots on the candidate's tree, which may be
  what broke), marks the journal `restored`, then runs `./equin deps upgrade
  --put-back` on the restored tree (each updater's `sync`, the receipt closed
  `aborted`, the journal removed); a run that died before its first move only
  has its receipt closed. Logged to `deps-upgrade.put-back.log`. The next run also puts
  a journal back before anything else (a reboot took the guard too). On
  2026-12-14 a run killed at the 2 h call limit left 12 files moved and its
  receipt `running`, restored by hand. **An `upgrade` op**: the run writes
  an op marker and op-log record (no host grant: every gate it spawns takes
  its own) and is a hand-off op (`cli/call-handoff`), so an agent's call
  hands it off at its limit and `./equin await upgrade` reads its verdict. Design:
  `research/2026-10-16-global-deps-upgrade-always-reaches-a-verdict.md`. The
  runner takes a SELECTION of updaters: `./equin
  deps upgrade` with no updater moves every one behind one baseline
  (receipt `deps-upgrade.json`); naming one moves only it
  (`deps-upgrade-<updater>.json`, `--only` allowed). **Holds** are one model
  for every updater (`Hold`, the `hold` sub-plugin: `names`, `version` | `below`, `reason`,
  `issue?`, required `reviewBy` at most 90 days out): a hold is honoured until
  a diff deletes it — never released by its date. Each updater exposes its own
  through `holds.read`; the runner and the detect job refuse one set past the
  bound, and a hold past `reviewBy` (lapsed) is work: the detect job files the
  task for it ("Holds to review") and `deps upgrade` ends `holds-to-review`,
  touching nothing, until each is lifted or renewed. Each
  updater's check holds the bound statically (`deps-npm:policy`,
  `toolchain:resolved`, `deps-uv:holds`), and a held release is always
  detected as a HELD row (`heldWaiting`), never dropped. Design:
  `research/2026-10-17-global-deps-bounded-holds-every-updater-v2.md`. The `UpdaterDeclare` registry and the **Dependency upgrades
  automation** (`deps-upgrades`, a `tasks/automations` `defineAutomation`; its
  job `automation.deps-upgrades` runs on the schedule its automation config
  sets, weekly by default): ONE auto-started task covering every outdated
  INCLUDED updater, filed only while no task it filed is open, Dependencies
  category. Enabled, schedule, push policy, model, prompt template and which
  updaters take part are the automation's settings (Agent manager →
  Automations); the push policy decides whether the task's text authorizes a
  push.
- `hold` — the one hold model (`HoldSchema`, `HOLD_MAX_DAYS`, `heldBy`,
  `holdProblems`, …), a leaf with only zod behind it: every updater's holds
  share it, without loading the Dependency upgrades automation (which a
  browser composition excludes).
- `npm` — every npm package a workspace `package.json` declares, as an
  updater (ranges + `bun.lock`, 3-day cooldown), plus the `dependencyPolicy`
  (lockstep groups, holds bounded to 90 days) and the `deps-npm:*` checks that
  forbid exact pins. See its `CLAUDE.md`.
- `mise` — the toolchain as the first updater (`toolchain upgrade` is its
  alias; `toolchain:resolved` stays in `plugins/toolchain`).
- `python` — the `python` kind (`pythonEnv`, `runPython`, `PythonEntryError`,
  its `deps/` barrel), its `cache/uv` + `cache/uv-python` dirs, and the `uv`
  updater (`server/`; every `python/` project's `uv.lock` and its exact
  `.python-version` pin — the CPython release, moved as `<plugin>:cpython` to
  the newest stable build the pinned uv offers — under one 3-day cooldown).
- `download` — the `download` kind (`download`, `downloadedFile`, its `deps/`
  barrel): `download({ files: [{ name, url, sha256 }], derive?, timeoutMs? })`.
  Identity = every url + sha256 (+ `derive.version`); install = `curl` into
  `env/<name>.part` through `ctx.run` (the progress meter lands in the install
  log), sha256 check (a mismatch throws, nothing is left under the name), rename;
  then `derive.run(ctx)` post-processes inside `env/` and must leave its declared
  `outputs`, which are what `isIntact` checks. A plain download has no updater:
  a frozen dataset says `updates: { none }` (first user: `apps/chord/song-index`'s
  `sheetsage-dumps`). `githubReleaseDownload` pins one GitHub release asset in a
  JSON file its `github-release-updater` sub-plugin rewrites to each new
  release past a 3-day cooldown (first user: `web-artifacts/blocker-scan`'s
  `blocker-rulesets`).
- `package-copy` — the `package-copy` kind (`npmPackageCopy`,
  `packageCopyDir`, `packageCopyVersion`): one npm package copied out of a
  workspace's `node_modules` into `env/package/`. Identity = the package's
  `bun.lock` entry + the target (a self-contained package only), so only a new version or build
  of that package is a new install; install refuses a `node_modules` copy
  whose version is not the lock's. Its updater is `npm` (`movedAs` = the
  package name). Users: the host daemons' `postgres-binaries`
  (`database/embedded/binaries`) and `pgbouncer-binary`
  (`database/pgbouncer/binary`).
- `build` — the `build` kind (`build`, `builtFile`, its `deps/` barrel):
  `build({ inputs: [globs], tool: { versionArgv }, output, run, then?, targets?, admission? })`.
  Identity = sha256 of every file the `git ls-files` globs match at the root
  (tracked + untracked-not-ignored, read from the working tree; a glob matching
  nothing throws), the tool's version output, and the target platform/arch.
  `run(ctx)` builds into `ctx.output` (`env/<output>`) for `ctx.target`;
  `isIntact` = the output exists. `targets` (`"any"` or a per-target answer;
  omitted = this host only) is what `forTarget` — and so sealing — consults.
  No updater: `updates: { none: "built from this checkout's own source" }`
  (users: `packages/signal-origin`'s `signal-origin-shim`, host only;
  `infra/launcher`'s `gateway-binary`, `targets: "any"`, `bundle: "required"`).
- `rust` — the `rust` kind (`cargoBuild`, `cargoBinary`, `cargoCommand`, its
  `deps/` barrel), ON the `build` kind: `cargoBuild({ crate, bin })` builds a
  plugin's `rust/` folder (`cargo build --release --locked` under the
  mise-pinned toolchain, in a private clone of the crate's warm target dir in
  the shared `cargo-target` cache that replaces it only on success, so a killed
  compile never poisons the next build) and copies the binary into `env/` — or hands it to `then` to assemble
  an `output` around it. `rust/no-bare-cargo` bans spawning cargo anywhere
  else. Its `cargo-updater` sub-plugin moves every `rust/` crate's
  `Cargo.lock` (crates.io, 3-day cooldown, `deps-cargo:holds`).
- `playwright-browser` — the `playwright-browser` kind (`playwrightBrowser`,
  `launchChromium`, its `deps/` barrel; the `env/executables.json` record and
  its reader `readBrowserExecutablesSync` in its `core/`):
  `playwrightBrowser({ browser: "chromium" })`. Identity = the
  `playwright-core` version resolved through the kind's own module graph (the
  one `launchChromium` imports `playwright` from) + the platform; install =
  the workspace's own playwright CLI (`process.execPath <cli> install
  chromium`, never a package runner) with `PLAYWRIGHT_BROWSERS_PATH` = `env/`,
  then a one-line child records the headed and headless-shell executables as
  Playwright's registry reports them; `isIntact` = both still exist.
  `launchChromium(ready, opts)` launches the headless shell (or, with
  `headless: false`, the headed binary). No updater of its own: it
  follows the `playwright` npm package, which the `npm` updater moves (user: `safe-fetch/browser-fetch`'s `chromium`, ~280 MB
  download, ~600 MB on disk). The shared `~/Library/Caches/ms-playwright` is
  not used; the deps sweep replaces Playwright's stale-browser GC.

Consumers of the `python` kind (outside this plugin): `audio-python`
(`plugins/infra/plugins/audio-analysis`, torch + Beat This! + librosa, ≈950
MB) and `youtube-audio` (`plugins/integrations/plugins/youtube`, yt-dlp for
the audio download and the search, a few MB) — two projects, so a weekly yt-dlp bump never reinstalls
torch.

## Not done yet (by design, follow-ups)

- An updater for a `download` pinned to anything but a GitHub release
  (IP-country is blocked: db-ip serves only the current and previous month, so
  a pinned month would 404 within ~2 months) — see
  `research/2026-09-30-infra-deps-migrate-adhoc-deps.md`. GitHub releases have
  one (`githubReleaseDownload`). Every dependency is
  on demand; no at-install policy is planned (Chromium is on demand too).

## Traps

- **`mise install` in a worktree whose `mise.toml` declares a tool the lock
  lacks WRITES `mise.lock`** (mise 2026.9.10 appended the whole `[[tools.uv]]`
  entry). The mise updater computes the new lock from the text it read before
  installing and overwrites whatever mise wrote.
- **`UV_NO_CONFIG` also ignores the project's own `pyproject.toml` `[tool.uv]`
  and `.python-version`** — never set it.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Debug → Dependencies: a DataView over every declared optional dependency (state, size, identity, last used, the install's latest log line) with Install / Remove row actions, pushed live from deps.states. The server half of on-demand dependencies: requestDep enqueues the deps.install supervised job (ensureDep in a detached child) from a request, and the deps.keep-current warm-up (main's boot) asks it for every kept dependency — one a person installed — whose identity moved. The daily deps.sweep is its sweep sub-plugin.
- Web:
  - Slots:
    - `item-actions`
    - `dependencies.actions`
  - Slot contributors:
    - `item-actions` ← `infra.deps`
    - `dependencies.actions` ← `primitives.pane`
  - Contributes:
    - `Pane.Register` "dependencies"
    - `DebugApp.Sidebar` "Dependencies"
    - `item-actions` "install" → `InstallDepAction`
    - `item-actions` "remove" → `RemoveDepAction`
  - Uses:
    - `apps/debug/shell.DebugApp`
    - `infra/endpoints.useEndpointMutation`
    - `network/live.useLive`
    - `network/live/live-state.foldResource`
    - `primitives/css/badge.Badge`
    - `primitives/css/text.Text`
    - `primitives/data-view.DataView`
    - `primitives/data-view.defineDataView`
    - `primitives/data-view.defineItemActions`
    - `primitives/data-view.FieldDef`
    - `primitives/data-view.ItemActionProps`
    - `primitives/icon-button.IconButton`
    - `primitives/pane.defineRoute`
    - `primitives/pane.Pane`
    - `primitives/pane.PaneChrome`
    - `primitives/relative-time.RelativeTime`
- Server:
  - Contributes: `resource.declare` "deps.states"
  - Uses:
    - `infra/jobs/supervised-job.defineSupervisedJob`
    - `infra/warmup.defineWarmup`
    - `primitives/log-channels.defineLogSink`
    - `primitives/log-channels.Log`
  - Exports (values):
    - `onDepInstallSettled`
    - `requestDep`
  - Register:
    - `defineSupervisedJob('deps.install')`
    - `defineWarmup('deps.keep-current')`
  - Resources: `deps.states` (push, notified, whole: one row per optional dependency the code declares — a closed handful (browsers, python envs, toolchains))
- Machine:
  - Uses:
    - `infra/endpoints.implementMachine`
    - `network/live.serveValue`
  - Register: `defineFileWatcher('deps.cache')`
  - Routes:
    - `POST /api/deps/install`
    - `POST /api/deps/remove`
- Core:
  - Uses:
    - `framework/tooling/collected-dir.defineCollectedDir`
    - `infra/endpoints.defineEndpoint`
    - `network/live.liveValue`
    - `packages/list-bound.wholeList`
  - Exports (types):
    - `DepRow`
    - `DepState`
    - `DepUpdates`
  - Exports (values):
    - `DEP_LOG_TAIL_LINES`
    - `DepRowSchema`
    - `depsStates`
    - `DepStateSchema`
    - `DepUpdatesSchema`
    - `installDepEndpoint`
    - `removeDepEndpoint`
- Cli:
  - Uses:
    - `framework/server-core.runExec`
    - `infra/deps/updates.putBackThisWorktree`
    - `infra/deps/updates.upgradeThisWorktree`
    - `infra/jobs/supervised-job.cliExecContext`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/font-family --font-mono`
  - Imported by: 53 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `infra` ×20
    - `apps` ×6
    - `framework` ×6
    - `companions` ×4
    - `database` ×4
    - `media` ×3
    - `conversations` ×2
    - `installer` ×2
    - `integrations` ×2
    - `packages` ×2
    - `debug/profiling/tab-memory`
    - `primitives/file-viewer/office`
- Deps:
  - Exports (types):
    - `BundleSpec`
    - `DaemonFailed`
    - `DaemonInstall`
    - `DaemonStart`
    - `DaemonStartOutcome`
    - `DaemonStatus`
    - `DefineDepSpec`
    - `Dep`
    - `DepDaemon`
    - `DepLocation`
    - `DepProgress`
    - `DepSmoke`
    - `DepSource`
    - `DepTarget`
    - `EnsureOptions`
    - `HeldDep`
    - `HoldDepOptions`
    - `InstallContext`
    - `Ready`
    - `ReadyNow`
    - `RemoveOutcome`
    - `SealOutcome`
    - `SetupCommand`
    - `SourceVersion`
    - `SweepReport`
    - `SystemPackages`
    - `SystemPackagesCheck`
    - `TargetedSource`
    - `ToolInstalledPackages`
    - `ToolPackagesCheck`
  - Exports (values):
    - `checkSystemPackages`
    - `daemonStatus`
    - `declaredDep`
    - `declaredDeps`
    - `defineDep`
    - `depState`
    - `depStateAt`
    - `ensureDep`
    - `ensureDepViaCli`
    - `heldDep`
    - `holdDep`
    - `hostTarget`
    - `isDepKept`
    - `linkSealedDep`
    - `locateDep`
    - `markDaemonRunningGood`
    - `markDepKept`
    - `MissingSystemPackagesError`
    - `readyNow`
    - `removeDep`
    - `sealDep`
    - `SEALED_MANIFEST`
    - `startDaemonDep`
    - `sweepUnusedDeps`
    - `systemPackagesToPrepare`
    - `TOOLCHAIN_PATHS`
    - `UnknownDepError`
    - `unmarkDepKept`
- Test helpers:
  - Deps: `@plugins/infra/plugins/deps/deps/testing`
    - `readyForTests`
- Sub-plugins:
  - **`build`** [exempt] — The build installer kind of infra/deps: build({ inputs, tool, output, run }) (its deps barrel) declares something built from this checkout's own source — identity = sha256 of every file the git…
  - **`daemon-binaries`** — The health report's Daemon binaries row: ok while each host daemon (the embedded Postgres, PgBouncer) runs what main's checkout declares — with a note for a version it takes at its next start — and…
  - **`download`** [exempt] [1 sub-plugin] — The download installer kind of infra/deps: download({ service, files: [{ name, url, sha256 }], derive? }) (its deps barrel) declares a dependency on pinned files downloaded from a declared download…
  - **`hold`** — The one hold model of infra/deps: a release not to land yet, with a reason and a review day at most 90 days out — shared by every updater.
  - **`mise`** [exempt] — The mise toolchain as an updater: contributes `mise` to the updater registry, so the Dependency upgrades automation includes it in the batched upgrade task and `./equin deps upgrade mise` (alias…
  - **`npm`** [exempt] [2 sub-plugins] — The `npm` updater: moves every npm package a workspace package.json declares (its range and bun.lock) to the newest release past a 3-day cooldown, lockstep groups together, honouring reviewed holds…
  - **`package-copy`** — The package-copy installer kind of infra/deps: npmPackageCopy({ workspace, package }) (its deps barrel) declares a copy of one npm package the checkout's bun install put in a workspace's…
  - **`playwright-browser`** [exempt] — The playwright-browser installer kind of infra/deps: playwrightBrowser({ browser: "chromium" }) (its deps barrel) declares the browser build the workspace's playwright-core pins — identity = that…
  - **`python`** [exempt] [1 sub-plugin] — The python installer kind of infra/deps (pythonEnv, runPython, PythonEntryError) over uv, with its caches as declared data dirs Its uv-updater sub-plugin keeps every python/ project's uv.lock and…
  - **`rust`** [exempt] [1 sub-plugin] — The rust installer kind of infra/deps, on top of the build kind: cargoBuild({ crate, bin }) (its deps barrel) builds a plugin's rust/ crate with cargo build --release --locked under the mise-pinned…
  - **`setup`** — A feature's opt-in setup of its optional dependencies, page side: useDepSetup(depIds, { sizeHint? }) reads them live from deps.states as one DepSetup state (loading / ready / absent with what is…
  - **`sweep`** — The daily deps.sweep job: removes installed optional-dependency identities that no checkout in use declares (main's, and the agent checkouts whose attempt is retained) and that sat unused for 14…
  - **`updates`** — Registers the Dependency upgrades automation's config (schedule, push policy, model, prompt template) for the Automations pane and Settings → Config. The updater registry (UpdaterDeclare) and the…

<!-- AUTOGENERATED:END -->
