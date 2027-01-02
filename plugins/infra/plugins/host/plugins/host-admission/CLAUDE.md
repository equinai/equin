# host-admission

The one place a **host-wide** concurrency pool comes into existence. Every pool
that bounds work across the ~16 worktree backends sharing one box is declared
through `defineHostPool` here, so `createHostSemaphore`
(`packages/host-semaphore`) is imported by **this plugin only** — the
`host-pools-declared` check makes that the structural bar. A 7th pool cannot
appear one incident at a time, out of sight of the table every other pool and
the `host-budget` check read.

## What a pool is, and what `B` is (`core`)

`core/` is runtime-agnostic (pure `node:os`, no `bun:ffi`) so the pools, the
budget check, and — later — the CLI share ONE definition:

```
hostCpuCeiling() = os.cpus().length            // 18 on this box
hostRamCeiling() = os.totalmem() * 0.5         // 34.4 GB
PER_UNIT_BYTES   = 3.6e9                        // one type-check-class worker
```

**A host pool is a cardinality cap on a kind of work, and nothing else.** It
declares how many holders of its kind may run at once — one Chromium page
render, two DB forks, one push — and claims no CPU and reserves no memory. So an
entry in `HOST_POOLS` is `{ size }`; there is no cost to declare, and nothing a
pool says can move any other pool's capacity:

| pool | size | holder | what the cap bounds |
| --- | --- | --- | --- |
| `heavy-read` | `max(1, cpus/4)` = 4 | inherit | concurrent heavy git/fs reads across all backends |
| `worktree-mutate` | `max(2, cpus/6)` = 3 | inherit | concurrent worktree checkout mutations |
| `db-fork` | 2 | inherit | concurrent Postgres template forks |
| `browser-fetch` | 2 | inherit | concurrent headless-Chromium page fetches |
| `layout-geometry` | 1 | inherit | the geometry suite's Vite build + Chromium launch |
| `push` | 1 | foreground | the global push mutex |
| `e2e` | `max(2, cpus/6) + 1` = 4 | inherit | concurrent headless browsers: script runs that drive one (an `e2e/` script from its start, any other from its first browser: [`browser-slot`](../browser-slot/CLAUDE.md)) and agent-browser drive calls — their own cap, so a 20 s screenshot never queues in `cpu`'s background window behind 40-min builds; one script slot per 6 cores (a browser's p90), plus one slot only a drive call may take (laned by `withE2eGrant`'s `use`), see *Who holds the e2e slots* |
| `type-check-worker` | 2 | foreground | live repo-program type-check workers (7–14 GB each); laned by its owner (`type-check/server`): background may hold 1 |
| `type-check-light` | 3 | foreground | live SMALL type-check workers (every program ≤ 100 sources, ≤ 3.4 GB physical footprint measured; the worker refuses a larger one and is re-admitted above); laned: background may hold 2 |
| `worktree-prepare` | 4 | inherit | booted `worktree.prepare` children (an agent checkout being made) — the job's `admission` pool, taken by the child BEFORE it boots and held until it exits, so a launch storm's queued checkouts hold no database connection (2026-10-28: twenty children at once ran pgbouncer out of `max_client_conn`) |
| `dep-store-copy` | 1 | foreground | copies of the dependency-store pool's seed (`cp -cR`, an APFS clone per file, ~140k entries; `infra/worktree`) — filesystem metadata load no CPU or memory window sees: 2–4 at once slowed main's reads to 0.7–1.4 s (2026-12-20). A launch's copy is `normal`, a spare refill's `low` |

The `holder` column is declared at each `defineHostPool` call (see *A scarce
slot's holder runs in the foreground* below), not in `HOST_POOLS`. The
`inherit` pools are decided from their measured waits (op log `waits[]` by
kind).

`HOST_POOLS` is the single source both the pools and the `host-budget` check
read, so their numbers can never drift. **Every key stays listed** even for a
pool whose only other reader is elsewhere:
[`data-dirs/index.ts`](./data-dirs/index.ts) derives the `locks/<id>`
declarations from its keys, so dropping one would un-declare that lock dir and
make `paths:no-undeclared-data-dirs` report the on-disk directory as an orphan.

Sizes are pure functions of stable host facts and are never env-overridable: a
size names the flock slot-file set (`slot-0 … slot-(N-1)`), so it must be
identical in every backend — a process sized to 4 sweeps only `slot-0..3` and is
blind to one holding `slot-7`, silently exceeding the bound.

### `B` — the elastic fleet

The only thing actually *budgeted* is the type-check/vite fleet, because it is
the only holder that both fills the box and can shrink. Its size `B` is a pure
function of host facts and one measured constant. **Nothing from the pool table
enters it**, so adding, removing or resizing a pool cannot move it:

```
B = max(1, min(hostCpuCeiling(), floor(hostRamCeiling() / PER_UNIT_BYTES)))
  = max(1, min(18, floor(34.4e9 / 3.6e9))) = min(18, 9) = 9
reservedInteractive = max(1, floor(B / 3)) = 3
backgroundLimit     = max(1, B − reservedInteractive) = 6
```

`rawFleetCeiling()` is the pre-floor value. It drops below 1 only when the host
has less than one quantum of usable RAM — a 2-core / 4 GiB VPS gives `0` — and
that reads "this box is smaller than one worker", not "the pools overcommitted
the ceiling". The `max(1, …)` floor and the lane collapse below it handle that
host; nothing a pool declares can produce it.

### The measured window — what the fleet may hold *now*

`B` is the most the fleet may **ever** hold (it names the slot files). On its
own it modelled a host where nothing but the fleet used memory and a fleet whose
only cost was the children it spends units on. Both were false on 2026-11-12
03:58–04:24 (task-1794507763): Chrome held 37.6 GB and backends, agents and the
rest another 23 GB, while the grant **holders** — `build`, its nested `check`, a
top-level `check`, a test, charged nothing — were 1.3–4.5 GB each. The pool
admitted ~30 GB of agent ops "within budget" onto a host already out of memory.

So every `cpu` acquire is capped to a **measured window** of `B`
(`core/internal/fleet-memory.ts`), counting every byte two ways:

```
allowed = RAM − wired − otherBytes                    // the rest of the machine, measured
          (paging: min(that, freeBytes + opsBytes))    // ≥ 10k pages in/s: only free pages are room
charged = Σ holders treeBytes                          // what every holder uses now
        + max over measured holders of                 // room for ONE of them to peak
            max(0, reserve(work) − treeBytes)
        + Σ unmeasured holders max(0, reserve − tree)  // no record yet: the whole quantum per unit
        + max(unmarkedUnits × PER_UNIT_BYTES,          // slots no holder marker accounts for
              opsBytes − Σ holders treeBytes)          // ops holding no share (scripts, e2e, waiters)
        + Σ admitted since the reading reserve(work)   // live markers the reading has not measured
window  = clamp(heldUnits + max(0, admittedUnits − unmarkedUnits)
                + floor((allowed − charged) / PER_UNIT_BYTES), 1, B)
```

- **The file cache is room only while the compressor is calm** (decision D41
  = A). `allowed` counts free pages plus the file cache, and the cache is room
  only while the kernel gives it up rather than paging processes out. While
  the host pages at or above `PAGING_PAGE_INS_PER_SEC` (10k pages in/s:
  compressor decompressions plus swap-ins, so a Linux box without zswap
  counts too, over the sampler's 30 s window; the reading's
  `pageInsPerSec` and `freeBytes`, from host-memory's counters and
  `freeBytes`), the room is the free pages beside what the ops hold now. Why
  10k: main's host sampler over 2026-11-26 → 12-05 read decompressions p90
  3.6k/s, p95 8.0k/s, p99 25k/s (10 s readings; the gate's 30 s mean is
  smoother); the 2026-11-27 episode ran 12k/s in the minute before
  it, with ~10 GB of cache counted as room and 0.15 GB free; duress trips at
  50k/s. Replayed: that reading's window 3 → 1 (no background slot); main's
  calm reading of 2026-12-05 (47/s) unchanged at 8. An unknown rate (the
  sampler's first reading, no counter, an older sampler) counts the cache.
  macOS's own floor (`vm.vm_page_filecache_min`, below which the kernel
  compresses processes rather than evict files) was not used: it sat at
  ~20 GB with 13.4 GB of cache on a calm box, which would have left only
  free pages as room all day.
- **A share admitted since the reading is booked its whole reservation at
  once** (`admittedSinceReading`, core). The reading is up to 30 s old, and an
  acquire between two readings used to see a just-admitted share only as the
  slot it took — one quantum (3.6 GB) — while its work was reserved 8.1 GB
  (a build's p95). On 2026-11-27 02:34 four 1-slot builds passed on 14.4 GB of
  window while reserving 32 GB, two of them off one reading 12 s apart, and
  the host thrashed for 232 s (report-1795747120-15cn7z). So every acquire
  also lists the live holder markers (`listCpuHolders`; a marker is written
  the moment its share is held) and books each one the reading has not
  measured (matched by pid + since, which the reading's holders carry) at its
  stated weight, else its work's measured reservation (the reading's
  `workReserves`, `measuredWorkReserves`), else a quantum per unit. Its slots
  join the held ones — bar those the reading already counted as unrecorded
  (a share taken between the sampler's marker listing and its slot count, or
  a marker main's sampler cannot parse), which are counted once. A waiting acquire follows the marker directory as well
  as the reading (one more non-persistent `fs.watch`). From the next reading
  on it is a measured holder like any other. A reading from a sampler that
  predates this (`workReserves` null, holders without identity) books none.

- `otherBytes` — RAM held by every process that is not an agent op: what
  processes hold machine-wide (vm_stat `Anonymous pages` + `Pages occupied by
  compressor`, `processMemBytes`) less `opsBytes`. Not a sum of footprints: a
  footprint counts compressed pages at their uncompressed size, which on
  2026-11-13 over-counted the machine by ~11 GB and held the window at one slot
  (no background op) while 21 GB was available. The file cache is reclaimable
  and not charged;
  `opsBytes` — every running op's whole process tree (holders, nested checks,
  workers, tests); `wiredBytes` — kernel wired memory (vm_stat), in no
  footprint. Main's owner sampler (`debug/sentinel/machine-usage`, 30 s)
  attributes them, probes the held `cpu` slots, and writes the reading to
  `locks/fleet-memory/fleet-memory.json` (`publishFleetMemory`).
- **Holders are charged per holder, by what their work was measured to use**
  (`core/internal/holders.ts`, `fleetCharge`). Every `withHostGrant` names
  its kind of work (`work: HolderWork` — `build`, `check`, `test`, `push`,
  `job`, `type-check-backstop`, `script`; required, so no share is taken
  without saying what it is) and publishes a **holder marker** for the share's life
  (`locks/cpu-holders/<pid>-<n>.json`: pid, work, units, lane — flocked, the
  lock is the liveness, like an op marker). Main's owner sampler measures each
  holder's process tree every 30 s, appends its peak to the **holder-peak
  ledger** when it ends (`logs/cpu-holder-peaks/holder-peaks.jsonl`, a file
  sink), and publishes each holder with its reservation: the 95th percentile
  of its work's recorded peaks over 14 days, never below the second largest
  of its 5 latest, and never resting on one record alone: each is at most
  the second-largest peak (`holderReserve`, `HOLDER_PEAK_CORROBORATION` —
  on 2026-11-23 one 55 GB hand-run suite, as the recent max, charged every
  test holder 55 GB and closed the window), or — under 10
  records — `units × PER_UNIT_BYTES`, the whole quantum per slot, as every
  share was charged before. **The fleet books one peak, not every holder's
  at once:** each holder is charged its measured tree, plus the largest room
  any ONE measured holder has left to its reservation (`peakRoomBytes`); an
  unmeasured holder keeps its whole reservation. Summing every reservation
  assumed all holders peak together and held the window at 1–3 slots with
  ~24 GB free. Holders that do peak together are caught by the 30 s
  re-measure and the duress gate; the overcommit is at most every other
  holder's room. The charge is never below the ops' measured
  footprint, and a reservation only drops by a record of holders that used
  less — so it follows what the work does instead of a number someone picks.
  Why: a held slot used to reserve a whole quantum, the heavy type-check
  worker's footprint per unit, while the fleet's slots used p50 1.0 GB
  (2026-11-13: 24 of 81 readings closed by reservations, "6 slots held,
  2.0 GB measured, ops charged 21.6 GB").
  **A holder that knows its own weight states it** (`withHostGrant`'s
  `weightBytes`, carried by its marker): the share is then reserved that,
  whatever units it was granted and whatever its work's other holders used
  (`shareReserve`). A heavy `./equin run` script does (`framework/cli/run`:
  the peak of that script's own recent runs — "script" is not one kind of
  program), so a share that came back short (an elastic acquire on the
  interactive lane or at low priority, a holder larger than the lane) is
  still booked the holder's whole weight.
  Holder trees count as agent ops wherever they run (a backend's supervised
  job child too), so their memory leaves `otherBytes`. A process started
  elsewhere to work for one of a holder's (a sandboxed script's outside
  browser) is in its tree too: it says so with a `works-for` marker
  (`publishWorksFor`, `locks/works-for/`).
- `withHostGrant` hands the acquire a **capacity feed** (`fleetCapacity`):
  `laneCapacity(window, lane)` (`AcquireHooks.capacity`,
  `packages/host-semaphore`), so the acquire only touches the low `capacity`
  slots. Interactive gets the whole window, background what is left once the
  reserved interactive floor (`laneSplit`'s, the same one `cpuBudget` takes
  of `B`) is set aside.
- **A waiter follows the window.** It is a feed, not a number read once: a
  waiting acquire keeps one non-persistent `fs.watch` on the reading's
  directory (the reading is renamed into place) and one timer for the
  reading's lease end, and the line's head fans out again over the new window
  whenever it moves — keeping its ticket, so it stays first in its line. Before
  this, a waiter queued while Chrome held 38 GB stayed fanned out over slot-0
  after the window widened, and waited out a 30–40 min build for a slot it no
  longer needed. A broken watch or an unreadable reading fails the wait, loudly.
- The window never drops below 1, so one op always runs and the line moves —
  **and a one-slot window is the interactive lane's alone.** Background gets
  `0` there (`laneCapacity`): its acquires wait, in line, for the window to
  widen (`AcquireHooks.capacity` 0, `packages/host-semaphore`), and their wait
  reason says so. Before, both lanes mapped onto slot-0 at a window of 1, so a
  human-blocked op (main's own recovery build) queued behind a 30–40 min agent
  build exactly when the box was short of memory. Giving each lane a slot
  would have admitted two ops onto room measured for one; so under that
  pressure agents wait for memory and the bound is unchanged. Every window
  thus keeps ≥ 1 slot background cannot take. The exception is a host whose
  static background window is one slot (`B ≤ 2`: a small VPS, an 8 or 16 GB
  Mac — `cpuBudget().backgroundSharesLastSlot`): there a one-slot window is the
  steady state (a 16 GB Mac with a browser and an editor open measures under
  two quanta free for hours), so background kept off it never ran — every
  agent build, check and test, and every job's dependency install, waited for
  ever (2026-11-16 onboarding audit). Background shares that slot, and every
  background acquire there is admitted `low` (`grantPriority`, applied in
  `withHostGrant`): a freed slot goes to a waiting interactive op first. The
  accepted cost: an interactive op can queue behind ONE running background
  op. From `B = 3` (24 GB) up, a one-slot window stays interactive-only.
  What the reservation cannot do is evict: a background holder admitted while
  the window was wider, then grown past its quantum, can shrink the window
  onto its own slot, and an interactive op then waits for memory it really
  does not have.
- **A `low` op waits at most `LOW_PRIORITY_MAX_WAIT_MS` (15 min) behind
  `normal` ones** (`core/internal/budget.ts`, passed to every pool's
  semaphore): then it is promoted and competes with them (host-semaphore's
  *Priority*). The op log records the wait's priority and the promotion
  (`wait-promoted`), and a waiting op's line says where it stands in its own
  class line and how many main-track ops go first until when
  (op-log's `linePosition`).
- `admissionWindowNow(lane)` is the window in the same words as it stands NOW:
  `./equin await` shows it for a wait in progress, since the recorded reason
  is the window the wait queued against (an hour-old line of holders read as
  a frozen queue, task-1796149454-inf5k0).
- Its words go to `GrantHooks.onAdmissionWindow` (at the start, then on every
  move). They are also the recorded wait's reason (`packages/wait-record`), and a direct
  op prints them when it queues.
- **Unmeasured → the floor, reported.** No reading, or none within
  `FLEET_MEMORY_LEASE_MS` (120 s of the machine being AWAKE: main's sampler
  stopped, main down or restarting for longer than that), admits on `unmeasuredWindow` = `min(B, 2)`:
  one background slot and one reserved interactive slot, so agents run one op
  at a time while a human-blocked op (main's own recovery build) never queues
  behind them. Not `B`: the static ceiling alone is the model that let the
  host swap. Not the last reading: minutes-old is not a measurement. Each
  acquire that acts on it says so on stderr, and the first of each episode
  host-wide (the reading it outlived, claimed by an exclusive-create marker
  beside the reading) files a `fleet-memory-unmeasured` report through the
  report outbox (main may be the thing that is down; its drain records it when
  it is back) — one report per outage, never one per op, which would fill the
  outbox's cap and crowd out every other report — the kind's
  data in `core/internal/unmeasured-report.ts`, registered by
  [`reports/fleet-memory-unmeasured`](../../../../../reports/plugins/fleet-memory-unmeasured). A stopped sampler is a broken
  assumption to fix, not a mode.
- **The lease counts awake time.** The sampler stamps each reading with the
  machine's sleep clock (`sleep`: packages/sleep-clock's boot and cumulative
  `asleepMs`), and admission ages it by wall time less the sleep since
  (`awakeBetween`, packages/sleep-clock/stamp): a nap freezes the sampler and the memory it measures alike,
  so it ages nothing. On the wall clock, the first acquire after every wake
  read the whole nap as staleness (2026-11-20: a lid-shut Mac dark-waking every
  ~15 min, 653–1035 s "old" with 17–48 s awake). Across a reboot, off macOS,
  or for an unstamped reading the sleep cannot be compared and the wall clock
  judges alone.

Limits, stated rather than hidden:

- **Lag.** Readings are 30 s apart. Ops admitted inside one window are booked
  their whole reservation as soon as their marker is written, but their
  holders' growth is seen at the next reading.
- **The marker lands just after the slot.** Between a share's flock and its
  marker (milliseconds: the grant's foreground lift, one file write) another
  acquire sees only the slot taken. Measured over 7 days on main's op log:
  0.6 % of builds were granted within 200 ms of the previous build, 2.6 %
  within 2 s (against 20 % within 30 s, the gap this closes).
- **Once measured, a fresh holder joins the one-peak pool.** At the next
  reading its room to its reservation is booked only if it is the largest
  (`peakRoomBytes`), so holders admitted at one reading each at a time can
  still peak together a few readings later; the re-measure and the duress
  gate catch that, as for any holders that peak together.
- **A holder's peak is the largest of its 30 s readings.** A spike between
  two readings is missed, and a holder shorter than one reading is never
  recorded; both bias a work's reservation low, never its charge (which is
  never below what is measured).
- **A shrink drains, it does not evict.** Holders above a shrunken window keep
  their slots until they release; no acquire takes a slot at index ≥ capacity
  (bar one granted in the instant the shrink lands).
- **Footprints count compressed pages.** The sum can exceed RAM while the
  compressor holds it; admission treats that demand as real — compressor thrash
  is what froze the host before.

### Why a pool no longer costs CPU, and why the quantum moved

Until 2026-09-09 each pool declared a `PoolCost { cpu, ramBytes? }`, and
`reservedCpuCost()` subtracted `Σ size × cost.cpu` = 8.5 cores from the ceiling
before `B` was taken. Two things were wrong with that.

**The same core could be reserved twice, and no declaration could say so.** The
`layout-geometry` check runs `ctx.grant.run(() => browserPool.run(…))` — it
spends a unit of `B` *and* its pool's `cpu: 1` had already been subtracted from
the ceiling that produced `B`. The push mutex avoided this with `cost: { cpu: 0 }`,
so the correct pattern existed in the table, but a bare number cannot say which
of the two regimes it is in. With `PoolCost` deleted the double count has no
spelling at all: a pool bounds concurrency, `grant.run` is the one and only CPU
charge. Rung 1 — inexpressible, not checked.

**And the reservation was buying almost nothing.** Across every recorded
`slow_op`, `worktree-mutate` has waited twice ever, `db-fork` once,
`browser-fetch` and `layout-geometry` never. A representative `heavy-read` hold
is 75 ms, while a build held its grant across its whole heavy section (p50
137 s, max 20 min — and now holds it for its whole run). The box was permanently withholding 8.5 cores for the
millisecond work and rationing the minute work.

**But that reservation was, accidentally, doing memory admission's job.** `B`
was 9 because `floor(18 − 8.5)` won the `min()`; the RAM term alone said 12.
Deleting the reservation without re-basing the quantum would have raised the
concurrent-worker ceiling by 33 % on the axis that is actually binding — this
box sampled at 58.6 GB used of 65.5 (p50), with live compressor thrash. So
`PER_UNIT_BYTES` moved `2.7e9 → 3.6e9`, chosen to hold `B` at exactly 9. The
structural change therefore lands throughput- and memory-neutral: its effect is
attributable, and the open sizing question (a mean quantum vs the 5.3 GB cold
tail, which would give `B = 6`) stays a separate, measured decision rather than
a re-tuning smuggled in here.

`3.6e9` is **not a fresh measurement.** It is the value that lands the
memory-only formula on the `B` the old formula produced. `B = 9` requires
`Q ∈ (3.436e9, 3.818e9]`, and `3.6e9` sits near that interval's centre (0.54
above the `B = 9` boundary, 0.46 below `B = 10`), so a small change in host
memory or in the ceiling fraction cannot flip it. `3.8e9` also yields 9 but sits
**0.04** from flipping to 8 — do not use it. Whoever re-tunes this next must
recompute that interval rather than assume the margin is still there, and should
know that nothing subtracts from the ceiling any more: a change to the constant
moves the fleet ceiling directly and visibly.

**Re-measured on the physical footprint (2026-11-13), unchanged.** The class
it is defined on — the one repo-program type-check worker, heavy run with its
batches at once — measured 7.0 GB mean over 8 runs, spent as 2 units: 3.5 GB
per unit, inside the `B = 9` interval. (A host check held the constant to that
worker's mean per unit spent until 2027-01-01. The worker's units are now its
typical recorded weight in quanta, rounded up, so a ratio under one quantum is
normal and judges nothing; and that mean summed two peaks that were
shown, on the one run sampled throughout, not to be alive at once: ~6.0 GB, or
3.0 GB per unit, under the interval. The value stays because it holds `B` at 9,
not because that worker measures it.) What a
MEASURED holder is reserved no longer rests on the quantum; the rest still
does: `B` itself, the reservation of work with no record, a slot no marker accounts for,
how many slots free bytes are worth, when a script counts as heavy
(`framework/cli/run`), and the unit the type check's one-unit profile aims
at. The fleet's actual use per held slot
is far lower (p50 1.0 GB the same day): that is how a held share is charged,
not the size of a quantum. See the constant's own comment in
[`core/internal/budget.ts`](./core/internal/budget.ts) and
[`research/2026-09-09-global-host-pools-stop-reserving-cpu.md`](../../../../../../research/2026-09-09-global-host-pools-stop-reserving-cpu.md).

**Resizing is a live operation.** A pool's `size` names its flock slot *files*,
so editing a size in this table — or moving `PER_UNIT_BYTES`, which resizes the
`cpu` pool through `B` — changes a slot set every checkout on the box shares.
That is safe: an out-of-date checkout adopts the live identity and the new one
lands once the pool is idle (see `packages/host-semaphore`). Expect a transition
window where `liveSize()` ≠ the declared size. The 2026-09-09 change moved no
size and did not move `B`, so no slot set moved and it needed no drain window —
that warning is for the next change, not for this one.

## `defineHostPool` (`server`)

`defineHostPool({ id, size, holder, laned? })` wraps `createHostSemaphore` and
returns a `HostPool` (`run` / `acquireShare` / `depth` / `slots`). It is a **registry**:
one handle per id per process, so a repeat call for the same id — an occupant
contending for the same physical slots — returns the one handle rather than
building a second semaphore or double-registering the gauge. A mismatching spec
throws.

On first definition it **auto-registers** the pool's `<id>-acquire` gate gauge
(the same layer the pool meters its waits under) whose `active` is **true
host-wide occupancy** — probed from the flock files across every backend, not
this process's local held count. The ported pools deleted their hand-rolled
`heldByThisProcess` counter and the false "host-wide occupancy is not cheaply
readable" comment along with it.

That occupancy is other processes' flocks, so it is never read on the gauge's
synchronous path: the reading carries `active: { probe }` (runtime-profiler's
`GateReading`), and `resolveGateGauges` runs the probe (async opens, serial, the
same probe `hostOccupancy()` uses) off the hot path — the trace `gates` class's
enrich and the stuck-span watchdog. A slow wait being filed reads the gauge's
in-memory fields only.

**The pool meters its own waits, under that same layer.** Every `run` /
`acquireShare` wires runtime-profiler's `gateWaitHooks("<id>-acquire")` into the
semaphore's hooks: a caller that takes the slow path is shown waiting on the
pool from that instant (the stuck-span watchdog files it against the pool and
its holders, not as its own stuck work), and its wait is charged at
acquisition; a cancelled acquire stops showing it as it unwinds. A caller's own
`onWaitStart` / `onAcquired` still fire (a command prints its queue lines from them), but no
caller wires the profiler — so no pool's wait can go uncharged or charged
without having been shown. Inside `runWithoutProfiling` (boot-bench's load
generator) nothing is metered.

### A scarce slot's holder runs in the foreground

**Invariant:** a process holding a slot of a pool others queue on does its held
work in the foreground. Every waiter waits out the whole hold, and an agent
session is darwinbg as a whole, so a demoted holder on the E-cores stretches
every wait behind it — the push lock's normalize took 109 s instead of 13 s,
and the background `type-check-worker` slot (a single-server queue) reached a
median 13.5 min wait for a median 153 CPU-s job.

So `holder: "foreground" | "inherit"` is **required** on every spec — tsc makes
every pool decide — and `pool.run(fn)` hands `fn` the held `Slot`, whose
`spawn(argv, opts)` (`spawnCaptured`) is the spawn the holder's work goes
through:

- `foreground` → a `ForegroundSlot`: `spawn` takes no `tier` and starts the
  child at `tier: "foreground"` — `spawn-priority`'s `spawnInForeground`, a
  lift of this process around the synchronous fork alone, so the child (and
  its subtree) leaves darwinbg while nothing else this process runs is lifted.
  A holder of a scarce slot has no spelling for spawning its work demoted.
- `inherit` → an `InheritSlot`: `spawnCaptured` as the caller asks, the tier
  left to the spawner — unchanged behaviour. The elastic `cpu` pool is
  `inherit` because a grant holder is not a `pool.run` holder: `withHostGrant`
  lifts the whole holder process for the grant's body instead, in both lanes
  (see *A grant runs its holder in the foreground* below).

A repeat `defineHostPool` for an id must state the same holder (it throws
otherwise). See `research/2026-10-16-global-scarce-slot-holders-run-foreground.md`.

### Where the slot files live

`createHostSemaphore` no longer derives its own directory — it is handed one, and
this plugin supplies it. The seven `locks/<id>` directories are declared in
[`data-dirs/index.ts`](./data-dirs/index.ts), **derived from `HOST_POOLS`**
(plus `cpu`, which is the elastic fleet and so is absent from the table by
construction). There is no second list of pool ids to keep in sync: a pool that is
in the table gets a lock directory, and a pool that is not gets a loud throw from
`defineHostPool` instead of an unowned directory nobody can enumerate.

`pool.slots` exposes that directory, for a consumer that must name one specific
slot file. None does today.

A `laned` pool MUST also pass an explicit `backgroundLimit` (the `background`
lane's slot window); `defineHostPool` throws otherwise, since silently falling
back to `backgroundLimit === size` would void the reserved floor the flag
promises. Three pools are laned: `cpu`, `type-check-worker` and `type-check-light`.

## The grant (`server`)

Admission returns **tokens**, not permission. A build/check/push acquires ONE
host share and subdivides it across everything it fans out into — nothing it
spawns re-acquires host-wide. A build takes it once, right after its
`.build.lock`, and holds it for its **whole run** — install, codegen,
migrations generate, format, every target's checks and frontend, the deploy and
its health probe — until the verdict (`withBuildAdmission`, build's
`app-artifacts.ts`). It used to cover only the heavy section; the ungranted
prefix then ran darwinbg beside the lifted fleet, and under load the grant
holders starved it (migrations generate 16 s → 12 min) while the build held
nothing. Waits on work that itself needs a grant (the worktree DB fork, a
backend job) run before the admission, never inside it:

```ts
withHostGrant({ lane, max, min?, work }, (grant) => { … })   // acquire, run, release
inheritedGrant(): Grant | undefined              // the parent's grant, via env
```

`withHostGrant` is `withPoolGrant(cpuPool, …)`: the grant logic over any
`acquireShare`, so a test drives it against a share it controls. A test never
acquires the real `cpu` pool — its result would track what the rest of the box
holds (a build keeps background-lane slots for tens of minutes), not the code.

`withHostGrant` calls the laned `cpu` pool's `acquireShare(max, { lane })`, wraps
the returned `slots` in an in-process `createSemaphore(slots)`
(`packages/semaphore`), and hands the caller a `Grant`:

- `grant.units` — slots held NOW (always `>= 1`, so a 1-unit grant merely
  serializes the holder's children — no starvation branch, no `min > 1` acquire
  that would livelock two builds each holding one slot). It can grow (below):
  read it when sizing a fan-out, not once at the start.
- **A share grows while its runs queue.** An elastic share admitted narrow used
  to keep that width for its whole life: on 2026-12-14 a full `./equin test`
  granted 1 slot during a minute of paging ran one file at a time for 37–44
  min (10.5 min at 6), long after the host calmed — and over the month before,
  32 of 40 test holds of ≥ 10 min (and 11 builds, 5 checks) ran at 1 unit
  (task-1797271755). So while any `grant.run` waits for a unit, `withPoolGrant`
  follows the fleet (`followFleetAdmission`: every reading written, every
  holder marker published or released — a holder leaving frees a slot without
  moving the window; its marker goes a few awaits before its slots, so a grow
  that loses that race waits for the next reading, ≤ 30 s) and asks the share
  for more
  (`HostShare.grow`: only free slots of the lane's current window, never more
  slots held in the lane than the window holds — a holder parked above a
  window that shrank counts — only while nobody waits for the pool, up to
  `max`); the grant's semaphore admits the queued runs into them and the
  holder marker is published again at its new units under the SAME identity
  (pid + `since`, `republishCpuHolder`; the old one removed first), so the
  sampler's ledger records one holder that grew, not a truncated narrow hold
  that would bias its work's reservation low. A holder
  that sizes its fan-out once from `grant.units` queues nothing and never
  grows. A share never shrinks (its children hold their units); an inherited
  grant (`inheritedGrant`, a nested op) never grows — its parent's share does.
- **Elastic by default, rigid on request.** A share is elastic: under load it
  comes back with fewer than `max` units and the holder narrows to fit (a
  batched type-check worker picks its one-unit profile, `typeCheckProfileFor`).
  A holder whose peak CANNOT narrow — one process as large as what it runs,
  the type-check backstop's whole-program oracle (15.7–16.8 GB) — passes
  `min: max`: exactly `max` units or keep waiting (host-semaphore's
  `AcquireHooks.min`: the background line's head gathers the share slot by
  slot, holding nothing while the memory window is narrower than `min`). An
  elastic share would admit it on a few GB, and — while its work has under 10
  ledger records — reserve it only `units × PER_UNIT_BYTES` of that short
  grant; a rigid share is reserved its whole weight from its first run.
  Background lane only; a `min` above the lane's static window on this host
  (`backgroundLimit`) throws rather than wait for ever, in the words of
  `rigidShareFit`.
- **A rigid holder's slots follow its measured peaks** (`measuredRigidShare({
  work, seedBytes })`, server): the reservation its work's ledger gives
  (`holderReserve`) is both what the share is reserved (`weightBytes`) and, in
  quanta, how many slots it takes. No declared count, so nothing drifts from
  the work; `seedBytes` stands in while the host has under 10 records, unless
  two of them peaked above it. Slots
  are capped at the background lane (core's `rigidWeightShare`): the lane says
  how many slots background may take, not how large one holder may be. Whether
  a host can EVER hold it is asked in bytes, against the whole fleet budget
  (`B` quanta). Asked in slots, the backstop's 21.7 GB mean was one slot over
  the 64 GB host's lane (6 × 3.6 = 21.6 GB), and its nightly job would have
  been unscheduled on the machine that ran it every night (2026-12-26). That
  verdict is a static fact of the host, so a supervised job declares
  `hostShare: { weightBytes }` and, where it does not fit, `cannotRunHere`
  (`infra/jobs`) keeps it unscheduled and says why in the Background catalog.
  A host that fits statically still waits for the measured window like any
  acquire. Limits:
  - The window is counted in slots, so a holder capped at the lane can be
    admitted on less free room than its weight while interactive slots are
    held (a 22 GB one on 18 GB), a gap that grows with the holder; it is
    reserved its whole weight from that moment.
  - A holder that takes the whole lane waits until every other background
    holder has left, with the slots it gathered held, and runs alone in the
    lane: 6 slots for the backstop, where a declared 5 let one more in (4 of
    its 18 runs before 2026-12-26 overlapped another background holder at
    their first reading).
  - The schedule verdict reads the declared weight, not the ledger, so work
    that outgrows a host already running it fails at each run, in words. A
    refused run records nothing, so once the old records leave the 14-day
    window the seed is back and a run or two are admitted under-booked.
- `grant.run(fn)` — spend one unit through the in-process semaphore. Every heavy
  child (a type-check worker, tsc, vite, the Chromium suite) goes through it.
  `grant.run(fn, { units })` spends more than one — see *Weighted spend* below.
- `grant.lane` — the lane it was admitted in. Children read lane-shaped
  decisions off it (the type-check worker's slot window), never off the
  branch.
- `share.env()` — the `GrantShare` a `run` hands its body: `{ EQUIN_HOST_GRANT,
  EQUIN_LANE }` naming exactly the units that `run` holds, inherited by a
  subprocess child so its `inheritedGrant()` rebuilds a budget of those units
  and spends them — acquiring NOTHING host-wide, because the parent holds the
  slots, and the parent's own `run`s wait for them until the child exits. This
  is what deletes the old host-slot-held marker / `kind: "exempt"`
  double-acquire dodge. **There is no `grant.env()`**: it handed a child the
  whole grant while the holder kept spending the same units — a build's check
  child got every unit while the build's web pipeline ran on them too, so on
  an 8 GB host (`B = 1`) a cold type-check fleet and the rolldown link ran
  side by side on a budget sized for one, and the kernel killed the check pass
  (2026-11-18). A child that is the holder's whole remaining work (push's land
  phase, a test run's runners) takes `grant.run(fn, { units: grant.units })`.

### A grant runs its holder in the foreground

While `fn` runs under a grant — either lane — `withHostGrant` takes the process
out of macOS darwinbg (`spawn-priority`'s `withForegroundPriority`) and puts it
back afterwards, so every child spawned meanwhile starts in the foreground. It
is the scarce-slot invariant above applied to `cpu`: every op queued for the
grant waits out each holder's whole hold, and an agent session is darwinbg as a
whole, so a demoted holder buys slots but not cores and stretches every wait
behind it (`research/2026-10-29-global-cpu-grant-holders-run-foreground.md`).
Self-promotion is the only form that works from an agent session
(`taskpolicy -B -p` from there is a silent no-op). Safe because the grant is
the bound: at most the lane's slot window is lifted, and everything an agent
runs outside a grant — its session, its backend — stays darwinbg. An op takes
its grant around ALL its CPU work, never around a part of it, so none of its own
work runs darwinbg beside its lifted part.

### Weighted spend

A unit is `PER_UNIT_BYTES` of resident memory, so a child that reliably peaks at
several quanta must occupy several units — otherwise `B × PER_UNIT_BYTES` models a
fleet that cannot exist. `grant.run(fn, { units })` occupies that many, atomically
(`packages/semaphore` weights), and **clamps to `min(units, grant.units)`**: the
grant is the ceiling, so a 1-unit inherited grant runs a 2-unit request at weight
1 rather than waiting for capacity it will never be given — the same rule as "a
reduced grant just runs the fleet at lower concurrency". Declaring more units than
the grant holds is therefore legal and reads "as heavy as this grant can express".

The weight is declared **where the cost is measured**, never here: `type-check/core`
derives it from the log of its own recorded runs, in quanta, so neither a heavier
run nor a retuned quantum leaves a stale number behind, and nothing in this
plugin names a consumer. It splits a holder's grant between its children; what
the holder's share is reserved is `holderReserve`'s alone.

The obligation reaches checks through `CheckContext { grant }`
(`framework/tooling/core`): the check runner passes the invoker's grant to every
`check.run(ctx)`, and the two heavy checks (`type-check`, `layout-geometry`)
spend it per child instead of acquiring again.

## Who holds the `e2e` slots (`server`)

`withE2eGrant({ …, holder })` takes one `e2e` slot for an e2e script run or an
agent-browser drive call. `holder` is required: the words naming it
(`e2e <script> (<checkout>)`, `browser call of <conversation>`), published as
a flocked marker in `locks/e2e-holders/` for the slot's life — the same
marker mechanics as the `cpu` holders (`server/internal/markers.ts`). Before
the acquire it reads them and hands `onAdmissionWindow` the words
(`describeE2eHolders`, longest-held first): a queued e2e run prints them and
the op log records them as its wait's reason, `./equin await` reads them live
(`e2eHoldersNow`), and a browser call that waited says in its result who held
the slots when it queued.

Why: 2026-11-22 → 12-06, 121 e2e runs waited over 30 s (p99 157 s) and
agents' browser calls up to 170 s, told only "waited for a browser slot". 67
of those runs (65 % of the wait) queued behind a run holding its slot over 10
minutes — film renders and screen sweeps holding one for up to 2 h. That is
also why the pool is now sized from cores (one slot per `E2E_BROWSER_CORES` =
6, a headless Chromium's p90 on main's owner sampler; max 13.4 cores for a
film render): 3 here. Replaying those 14 days of requests, 2 slots → 55 waits
over 60 s (172 min in total), 3 slots → 2 (8 min). Numbers and what was ruled
out: [`research/2026-12-06-infra-host-load-drivers-and-e2e-slots.md`](../../../../../../research/2026-12-06-infra-host-load-drivers-and-e2e-slots.md).

**A script run started by a run that holds a slot shares it**
(`shareBrowserSlot`, `use: "script"` only) and publishes no marker: its starter
waits for it, and waiting for a second slot could fill the pool with runs none
of which can go on.

### A call never queues behind a script (`use`)

`withE2eGrant`'s `use` (`script` | `call`) picks the slot window, not the
op's `lane`: the pool is laned with `backgroundLimit` = the script slots, a
`script` run (any checkout's, main's too) acquires in the `background` lane,
and a `call` in the `interactive` lane, which may also take the
`E2E_CALL_SLOTS` slot(s) above (swept first). So a drive call waits only
behind other calls; script runs keep the same 3 slots, FIFO, as before.

Why: on 2026-12-08 15:08 one checkout's two 533-state crawls held 2 of 3
slots for 41 and 51 min, three runs of 64–106 s queued FIFO for the third,
and two agent calls (`browser_navigate`, `browser_javascript`) waited ≥ 110 s
and ≥ 226 s, until main's restarts cut them. Why beside, not carved out of,
the script slots, and why no per-checkout cap — replaying the op log's 524
e2e runs of 2026-12-06 16:10 → 12-08 19:30 (calls are not in it):

| script admission | waits > 30 s | > 60 s | p99 | total wait |
| --- | --- | --- | --- | --- |
| 3 slots FIFO (kept) | 10 | 8 | 74 s | 37 min |
| 2 of 3 (a call slot carved out) | 153 | 62 | 2,252 s | 461 min |
| 3 slots, ≤ 2 per checkout | 136 | 53 | 74 s | 184 min |
| 3 slots, ≤ 1 per checkout | 177 | 161 | 2,277 s | 929 min |

## The push mutex (`server`)

`pushPool = defineHostPool({ id: "push", size: 1, holder: "foreground" })` is the global push
serialization, folded onto the primitive: `size: 1` says at most one push runs
host-wide, and that is all it says. The push takes an interactive CPU grant
separately, as the first thing inside the mutex, and holds it for the whole
critical section (rebase, install, normalize, checks, merge) — the pool bounds
how many pushes there are, the grant pays for their work and, being
interactive, runs all of it in the foreground: every queued push waits on the
holder for its whole hold, not only its checks.

Its single slot file IS the push mutex. Nothing outside the pool reads it: who
holds the mutex and who queues on it is the op log's answer (a push's
`push-mutex` wait and its `granted`), which is what the op-status banner renders.
The old holder file and its flock probe (`pushLockHeld`) are gone.

## `hostOccupancy()`

`hostOccupancy()` probes every registered pool's slots and reports
`{ id, held, size }` per pool. Probing is a non-blocking
`flock(LOCK_EX|LOCK_NB)` that releases immediately, which detects a holder even on a separate fd in the same process
(flock attaches to the open file description, not the process).

Probes run **serially** — across pools and within each pool — because probing a
*free* slot momentarily holds it: a parallel probe of a whole pool could make a
concurrent acquirer's sweep see zero free slots and needlessly fan out. Serial
bounds that transient hold to one slot at a time. Never call it from an acquire
path; it is for the health-monitor tick and a Debug row.

See `research/2026-07-10-global-host-admission-unified-budget.md`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Host-admission registry: one place a host-wide concurrency pool comes into existence, wrapping createHostSemaphore with a summed CPU/RAM ceiling and true host occupancy.
- Server:
  - Uses:
    - `packages/flock.flockTry`
    - `packages/host-semaphore.AcquireHooks`
    - `packages/host-semaphore.createHostSemaphore`
    - `packages/host-semaphore.HostShare`
    - `packages/spawn-priority.withForegroundPriority`
  - Exports (types):
    - `ForegroundSlot`
    - `HolderPeaks`
    - `HostPool`
    - `HostPoolSpec`
    - `InheritSlot`
    - `MeasuredRigidShare`
    - `PoolHolder`
    - `PoolOccupancy`
    - `RepoPushLock`
    - `Slot`
  - Exports (values):
    - `admissionWindowNow`
    - `cpuPool`
    - `defineHostPool`
    - `e2eHoldersNow`
    - `e2ePool`
    - `hostOccupancy`
    - `inheritedGrant`
    - `listCpuHolders`
    - `listWorksFor`
    - `measuredRigidShare`
    - `publishFleetMemory`
    - `publishWorksFor`
    - `pushPool`
    - `readHolderPeaks`
    - `recordHolderPeak`
    - `repoPushLock`
    - `withE2eGrant`
    - `withHostGrant`
- Core:
  - Uses:
    - `packages/sleep-clock/stamp.awakeBetween`
    - `packages/sleep-clock/stamp.clockStamp`
    - `packages/sleep-clock/stamp.ClockStamp`
    - `packages/sleep-clock/stamp.SleepStamp`
  - Exports (types):
    - `AdmissionNow`
    - `AdmittedHolder`
    - `CpuBudget`
    - `CpuHolderMarker`
    - `E2eHolderMarker`
    - `FleetAdmission`
    - `FleetMemoryReading`
    - `FleetMemoryUnmeasuredPayload`
    - `FleetWindow`
    - `Grant`
    - `GrantHooks`
    - `GrantShare`
    - `HolderPeakRecord`
    - `HolderReading`
    - `HolderWork`
    - `HostFacts`
    - `HostPoolEntry`
    - `HostPoolId`
    - `Lane`
    - `Priority`
    - `RigidShareFit`
    - `RigidWeightShare`
    - `UnmeasuredCause`
    - `WorksForMarker`
  - Exports (values):
    - `admissionSlots`
    - `admittedSinceReading`
    - `corroboratedPeak`
    - `cpuBudget`
    - `CpuHolderMarkerSchema`
    - `describeE2eHolders`
    - `describeHolders`
    - `E2E_BROWSER_CORES`
    - `E2E_CALL_SLOTS`
    - `E2E_HOLDER_MAX_CHARS`
    - `E2eHolderMarkerSchema`
    - `FLEET_MEMORY_LEASE_MS`
    - `FLEET_MEMORY_UNMEASURED_KIND`
    - `fleetAdmission`
    - `FleetMemoryReadingSchema`
    - `fleetMemoryUnmeasuredFingerprint`
    - `fleetMemoryUnmeasuredMessage`
    - `FleetMemoryUnmeasuredPayloadSchema`
    - `fleetWindow`
    - `grantPriority`
    - `HOLDER_PEAK_WINDOW_MS`
    - `HolderPeakRecordSchema`
    - `holderReserve`
    - `HOST_POOLS`
    - `hostCpuCeiling`
    - `hostPoolsFor`
    - `hostRamCeiling`
    - `laneCapacity`
    - `LOW_PRIORITY_MAX_WAIT_MS`
    - `measuredWorkReserves`
    - `PAGING_PAGE_INS_PER_SEC`
    - `peaksByWork`
    - `PER_UNIT_BYTES`
    - `rawFleetCeiling`
    - `rigidShareFit`
    - `rigidWeightShare`
    - `shareReserve`
    - `unmeasuredWindow`
    - `WorksForMarkerSchema`
- Cross-plugin:
  - Imported by:
    - `database/admin`
    - `debug/profiling/boot-bench`
    - `debug/sentinel/machine-usage`
    - `framework/cli/await`
    - `framework/cli/build`
    - `framework/cli/check`
    - `framework/cli/op-runtime`
    - `framework/cli/push`
    - `framework/cli/run`
    - `framework/cli/test`
    - `framework/tooling/checks/type-check`
    - `framework/tooling/checks/type-check/backstop`
    - `framework/tooling/e2e-harness`
    - `infra/host/host-read-pool`
    - `infra/jobs/supervised-job`
    - `infra/mcp/browser`
    - `infra/safe-fetch/browser-fetch`
    - `infra/worktree`
    - `reports/fleet-memory-unmeasured`
- Exemptions:
  - Exempts itself from:
    - `host-pools-declared` — `server` (sanctioned)
    - `boundaries/no-platform-api` — `core/internal/budget.ts`, `server/internal/pool.ts`, `server/internal/fleet-memory.ts`, `server/internal/markers.ts` (debt)
    - `watcher-safety/no-raw-fs-watch` — `server/internal/fleet-memory.ts` (sanctioned)

<!-- AUTOGENERATED:END -->
