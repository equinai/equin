import { INSTALL_STAMP_REL } from "../../core";
import {
  type AppPath,
  joinAppPath,
} from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import { mkdir, rename, rm, unlink } from "node:fs/promises";
import { lstat, readdir, stat } from "@plugins/packages/plugins/timed-fs/core";
import { basename, join } from "node:path";
import type { CheckoutTier } from "@plugins/infra/plugins/git/plugins/index-refresh/server";
import { tryHoldInstallGate, tryHoldInstallLock } from "./install-gate";
import {
  countTakeable,
  holdSeed,
  type HeldTransient,
  holdTransient,
  publishEntry,
  putBack,
  type RenamePool,
  sweep,
  type TakenEntry,
  takeOldest,
} from "./rename-pool";
import type { CopySpawn, SeedCopyGate } from "./seed-copy-gate";

// A removed checkout's installed dependency store, handed to the next checkout
// instead of being deleted while that checkout installs one from scratch.
//
// WHY. A cold `bun install` of this repo writes its store by `clonefile(2)`-ing
// every package directory out of bun's global cache (1,106 of them, 75k
// entries). A directory clone holds the volume's rename lock for as long as it
// runs, so every `rename` on the disk — main's `writeAtomic`, `cloneNamedBinary`
// — waits behind it: measured 2026-11-05, a probe renaming in a disjoint dir was
// held 183–542 ms by each of three warm-cache installs (1.9 s by a foreground
// one), and 6–32 ms by the same install with any non-directory-clone backend.
// It ran ~100 times a day (a spare refill or a cold add per launch), each
// followed days later by an `rm -rf` of the same 75k entries at reap. Reusing
// the store makes both rare: the next install re-links it, cloning only what
// the lock changed (1 package, 0.7–2 s, against a 4-day-old store), and the
// result is the clean install's tree entry for entry.
// research/2026-11-05-global-bulk-tree-mutations-rename-lock.md.
//
// ONLY THE STORE (`node_modules/.bun`, the isolated linker's content-addressed
// `<name>@<version>` dirs) moves. Everything else in `node_modules` — the
// top-level links, `.bin`, and every workspace-local `node_modules` — is links
// bun recreates, and bun never prunes a top-level entry the lock no longer
// names (measured), so carrying them over could keep a removed dependency
// resolvable. A store entry nothing links to is inert, and bun re-links each
// entry's own dependency links on every install (measured: a planted stale
// link was repaired).
//
// ONE STORE STAYS, AS THE SEED. Supply is demand three days late, and the
// fleet grows, so the pool ran dry most days: 11-05..11-10 still had 40–80 cold
// installs a day (the job logs), and every rename stall the fs-latency monitor
// caught in that time was a cold install's directory clones. So one store
// waiting is never handed away: an adopter that finds nothing else gets a
// copy of it, made by
// `cp -cR` — APFS clones of each FILE, plus mkdir and symlink. A file clone
// holds no rename lock (measured 2026-11-11 with a 10 Hz probe renaming in a
// disjoint dir: 7 copies of a 66k-entry store, 28–59 s each, probe max 6–173 ms
// against bun's directory clones of the same store, 1,974 ms), and costs
// ~150 MB of metadata, no data blocks. The install then re-links the copy like
// any adopted store. task-1794358998-iwey1b.
//
// THE SEED IS A NAME, NOT A COMPUTATION. It is the pool's `seed` entry
// (`rename-pool.ts`): made by a publish when there is none (or by the sweep,
// promoting the newest entry, once it retired one), never taken by an adopter,
// and retired only by the sweep — past the age bound, and only once no copy
// holds its readers' lock. A copy holds that lock (shared) from before it
// reads the seed until its `cp` exits, so the seed cannot move from under it.
//
// The versions before derived it: "the oldest entry within 7 days", each
// adopter from its own clock. A claim-and-put-back to learn "it was the last"
// moved the seed from under every copy in flight (29 of 154 seed copies on
// main failed on ENOENT, 11-11..11-15; task-1794700081-cr2q5z); and with that
// fixed, two adopters whose clocks disagreed at the 7-day boundary still
// disagreed on which entry the seed was — one copying what the other took —
// and a harvest stamped before its long walk could publish an entry older
// than the seed, making the seed claimable (task-1794700748-n65pps).
//
// A COPY IS MOVED IN ONLY WHOLE. It is written under an owned transient name
// (`holdTransient`: its writer holds a flock the sweep must take before it
// deletes the dir), so a machine asleep mid-`cp` — past the sweep's 1 h
// wall-clock grace, while the copy's timeout counts awake time — no longer
// lets the sweep `rm -rf` the copy as `cp` writes it. With the source and the
// destination both held, `cp` exiting 0 is a complete store; only then is it
// renamed into the checkout (bun trusts an existing package dir).
//
// THE POOL'S NAMES and how an entry is taken: `rename-pool.ts`, shared with
// the tree pool (`tree-pool.ts`).
//
// ONE COPY AT A TIME, HOST-WIDE. A copy is ~140k per-file clones (30–75 s in
// the foreground) and its load is filesystem metadata, which slows every
// other process's lstat and rename: 2026-12-20 12:57–13:29, 2–4 copies ran at
// once and main's reads took 0.7–1.4 s (task-1797773143-ytvy0p). So a copy
// holds the host's `dep-store-copy` slot (seed-copy-gate.ts) — a launch's at
// `normal` priority, a spare refill's at `low` — and, once admitted, looks for
// a published entry again first: a store reaped while it waited is a rename,
// not a copy. Not a directory `clonefile` of the whole store either: measured
// 2026-12-20, it was 2.6 s, and a rename elsewhere on the volume waited all
// 2.6 s (the rename lock, above).

const STORE_REL = join("node_modules", ".bun");
const NODE_MODULES = "node_modules";
// `ensureDeps`' stamp (bootstrap's STAMP_REL — a `cli` barrel this server code
// may not import): written once an install has fully succeeded, so its presence
// is "this store is complete", and its mtime is when it was last made correct.
const STAMP_REL = INSTALL_STAMP_REL;

// HOW MANY WAIT: every one harvested, until it ages out — the pool has no count
// bound, because supply IS demand, three days late. A store is produced when
// its checkout is reaped, and the reaper takes a finished checkout only once it
// is SAFE_REAP_AGE_MS (72 h) old: measured 2026-11-05..08, all 260 harvests came
// from checkouts made 72–80 h earlier. It is consumed when a checkout is made.
// Every checkout made is reaped once, so the two rates are the same series,
// shifted by 72 h — and launches swing 3 → 88 a day, so the shifted series and
// today's disagree by tens of stores either way. A constant bound (it was 2)
// cannot hold a quiet day's reaps for the busy day after: replaying those four
// days' events, 2 deleted 231 of 260 stores while 164 of 193 installs ran cold
// (the real counts: 63, 73, 0, 26 cold a day); keeping each store until it ages
// out gives 0 cold installs once the pool has stock (11-08: 26 → 0).
//
// That holds only if the stock is spent before it ages out. Taking the newest
// entry first, it was not: the oldest sank and expired unreached while the
// newest went, so a busy week found the pool empty though six weeks of reaps
// had outnumbered checkouts (11-05..12-20: 335 stores expired, 167 seed copies
// in the replay; on 12-20 every checkout copied the seed for 30–390 s). Takers
// take the oldest within the bound (`takeOldest`, rename-pool.ts), which
// expires none while demand keeps up: the same replay, 0 expired, 0 seed
// copies after the pool's first two days.
//
// What that holds is bounded by the age bound below: at most the reaps of
// POOL_MAX_AGE_MS, and in practice the swing of ~3 days of launches (at most
// ~174 in the replay). A waiting store costs ~18 MB on disk (its files are APFS
// clones of bun's cache; only the metadata is its own) and no CPU. A store
// demand never comes back for is deleted once, by the reaper's sweep
// (`emptyDepStorePool`) — never on the harvest path, which only renames.

/**
 * Older than this, a waiting store is deleted rather than adopted: it has
 * drifted far enough behind `main` that its re-link clones much of what a cold
 * install would.
 */
const POOL_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

const STORE_DIR = "store";

/** Where harvested stores wait: beside the worktree trash, on the same volume, so every move is one `rename`. */
export function depStorePoolDir(repoRoot: AppPath): AppPath {
  return joinAppPath(repoRoot, ".claude", "worktree-dep-stores");
}

/**
 * A copy of a store that holds no rename lock: `cp -cR` clones each file
 * (APFS) and makes each dir and symlink — never a directory `clonefile`. Null
 * where there is no such copy (off macOS): the last store is then handed away
 * like any other.
 */
const FILE_CLONE_ARGV: readonly string[] | null =
  process.platform === "darwin" ? ["cp", "-cR"] : null;

// ~30–60 s measured under load; counted in awake time, like the pool's deletes.
const CLONE_TIMEOUT_MS = 30 * 60_000;

function depStorePool(repoRoot: AppPath): RenamePool {
  return {
    what: "dependency store",
    dir: depStorePoolDir(repoRoot),
    maxAgeMs: POOL_MAX_AGE_MS,
    // A seed only where it can be copied without a rename lock.
    seeded: FILE_CLONE_ARGV !== null,
  };
}

export type HarvestResult =
  /** `seed`: it became the pool's seed (there was none). */
  | { kind: "harvested"; entry: string; seed: boolean }
  | { kind: "skipped"; why: string }
  /** The harvest itself threw; the store is deleted with the checkout. */
  | { kind: "failed"; error: string };

/**
 * The first store entry changed after `sinceMs`, store-relative; null when none.
 * A file edited in place under a package (a debugging patch) is the one change
 * bun's re-link would not undo — it trusts an existing `<name>@<version>` dir —
 * so a store with one is not handed on. Stops at the first.
 *
 * Not caught: an edit followed by a later successful install in the same
 * checkout, which rewrites the stamp after it. Only content hashes would see
 * that; the store is the one the checkout itself was running on.
 */
async function firstChangedEntry(
  store: string,
  sinceMs: number,
): Promise<string | null> {
  const dirs = [store];
  for (let dir = dirs.pop(); dir !== undefined; dir = dirs.pop()) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if ((await lstat(path)).mtimeMs > sinceMs) {
        return path.slice(store.length + 1);
      }
      if (entry.isDirectory()) dirs.push(path);
    }
  }
  return null;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return false;
  }
}

/**
 * Move `checkout`'s dependency store into the pool, for `adoptDepStore` to hand
 * the next checkout. `checkout` is a removed checkout (a trash entry), so
 * nothing else touches it. Skipped — the store is then deleted with the rest of
 * the checkout, as before — when it may not be what its install made: no
 * stamp (the install never finished), or an entry changed since the stamp.
 *
 * Never throws: the removal it follows is already committed (the checkout is
 * out of `.claude/worktrees/` and git), so a failure here is reported as a
 * result for the caller to log, and costs only the reuse.
 */
export async function harvestDepStore(
  repoRoot: AppPath,
  checkout: string,
  clock: () => number,
): Promise<HarvestResult> {
  try {
    return await harvest(repoRoot, checkout, clock);
  } catch (err) {
    if (!(err instanceof Error)) throw err;
    return { kind: "failed", error: err.message };
  }
}

async function harvest(
  repoRoot: AppPath,
  checkout: string,
  clock: () => number,
  // Runs once the store is judged reusable, just before it moves.
  beforeMove: () => Promise<void> = async () => {},
): Promise<HarvestResult> {
  const store = join(checkout, STORE_REL);
  if (!(await exists(store))) {
    return { kind: "skipped", why: "no dependency store" };
  }
  let stampMs: number;
  try {
    stampMs = (await stat(join(checkout, STAMP_REL))).mtimeMs;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return { kind: "skipped", why: "no install stamp" };
  }
  // A second of slack: the stamp is written right after the install's last write.
  const changed = await firstChangedEntry(store, stampMs + 1000);
  if (changed !== null) {
    return { kind: "skipped", why: `changed after its install: ${changed}` };
  }

  await beforeMove();
  // Staged then published by one rename, so an adopter never sees an entry
  // without its store; named by the clock at that rename, after the walk.
  const { entry, seed } = await publishEntry(
    depStorePool(repoRoot),
    basename(checkout),
    clock,
    (staging) => rename(store, join(staging, STORE_DIR)),
  );
  return { kind: "harvested", entry, seed };
}

// STOCKED FROM FINISHED CHECKOUTS, NOT ONLY FROM REAPED ONES.
//
// A reap is the slow source: it takes a checkout 72 h after its attempt was
// closed, a wait that protects the checkout's work (uncommitted files, a
// detached HEAD's commits) and is nothing to do with its `node_modules`,
// which any install rebuilds. Meanwhile the store sat unused in a checkout
// nobody works in, while launches found the pool empty: 2026-12-20 17:30,
// 281 closed-and-done attempts' checkouts each held a whole store, the pool
// held only its seed, and every fresh checkout since 11:41 copied the seed
// (64 that day, 35–118 s each, behind one copy slot) — the agent's first
// tool call waited for it through the install gate (106 s and 122 s
// measured on conv-1797786288-hejbab and conv-1797781891-2modkw).
//
// So the reaper's sweep tops the pool up from finished checkouts
// (`stockDepStorePool`): an attempt the user closed whose task is done or
// dropped (the same proof that drops its fork database — the caller's). Its
// store moves to the pool under the checkout's install gate, and the rest of
// its `node_modules` goes: a resume's prepare run then adopts a store like any
// checkout without one and re-installs (`setupWorktree`'s `existing` path).
//
// STOCK, NOT ALL. Taking every finished store at once would walk each (the
// changed-entry check, ~75k lstats) in one sweep and deep-age the pool past
// its bound unused. The pool is filled to `DEP_STORE_POOL_STOCK` each sweep,
// freshest-closed checkout first; the rest stay where they are and are still
// harvested at their reap.

/**
 * How many takeable stores the hourly sweep keeps waiting: above the busiest
 * hour of checkouts on record (launches and spare refills that took a store
 * or copied the seed: 20 in an hour, 11-17 12:00 UTC; 18 on 12-03, 11-14).
 */
export const DEP_STORE_POOL_STOCK = 24;

export type StockResult = {
  /** Takeable stores before the sweep topped it up, and after. */
  before: number;
  after: number;
  /** One per checkout it tried, in order. */
  harvests: { checkout: string; result: HarvestResult }[];
};

/**
 * Top the pool up to `DEP_STORE_POOL_STOCK` takeable stores from `checkouts`
 * — paths of FINISHED attempts' checkouts (nobody will work in them unless a
 * resume comes, which re-installs), preferred first. A checkout without a
 * store (harvested before, never installed) is passed over at the cost of one
 * stat; one with a store is taken only if `stillFinished(checkout)` says so,
 * asked while its install locks are held — the caller's list is a scan that
 * may be minutes old, and a resume since (which holds the gate to install)
 * must keep its store. Never throws for one checkout: each answers a
 * `HarvestResult`.
 */
export async function stockDepStorePool(
  repoRoot: AppPath,
  checkouts: readonly string[],
  clock: () => number,
  stillFinished: (checkout: string) => Promise<boolean>,
): Promise<StockResult> {
  const pool = depStorePool(repoRoot);
  const before = await countTakeable(pool, clock());
  let after = before;
  const harvests: StockResult["harvests"] = [];
  for (const checkout of checkouts) {
    if (after >= DEP_STORE_POOL_STOCK) break;
    if (!(await exists(join(checkout, STORE_REL)))) continue;
    const result = await harvestFinishedStore(
      repoRoot,
      checkout,
      clock,
      stillFinished,
    );
    harvests.push({ checkout, result });
    if (result.kind === "harvested" && !result.seed) after++;
  }
  return { before, after, harvests };
}

/**
 * Move a finished checkout's store into the pool, in place: the checkout
 * stays. Under its install gate (`setupWorktree`'s: a resume) and `ensureDeps`'
 * install lock (any `./equin` installing), both tried, never waited for; then
 * `stillFinished` is asked, under them, so a resume that came since the scan
 * keeps its store. The stamp goes first, so from then on the checkout reads
 * not installed; then the store moves; then the rest of `node_modules` (its
 * links to the store, `.bin`, caches), so the next install adopts a store
 * instead of cloning every package again. The workspace-local links bun
 * re-makes on that install.
 */
async function harvestFinishedStore(
  repoRoot: AppPath,
  checkout: string,
  clock: () => number,
  stillFinished: (checkout: string) => Promise<boolean>,
): Promise<HarvestResult> {
  try {
    const gate = await tryHoldInstallGate(checkout);
    if (gate.kind === "not-a-checkout")
      return { kind: "skipped", why: "not a git checkout" };
    if (gate.kind === "busy")
      return { kind: "skipped", why: "being installed (its gate is held)" };
    try {
      const lock = await tryHoldInstallLock(checkout);
      if (lock.kind === "busy")
        return { kind: "skipped", why: "being installed (its lock is held)" };
      try {
        if (!(await stillFinished(checkout)))
          return { kind: "skipped", why: "no longer finished" };
        const r = await harvest(repoRoot, checkout, clock, () =>
          unlink(join(checkout, STAMP_REL)),
        );
        if (r.kind !== "harvested") return r;
        try {
          await rm(join(checkout, NODE_MODULES), {
            recursive: true,
            force: true,
          });
        } catch (err) {
          if (!(err instanceof Error)) throw err;
          return {
            kind: "failed",
            error: `its store is in the pool as ${r.entry}, but removing the rest of its node_modules failed (its next install clones instead of adopting): ${err.message}`,
          };
        }
        return r;
      } finally {
        lock.release();
      }
    } finally {
      gate.release();
    }
  } catch (err) {
    if (!(err instanceof Error)) throw err;
    return { kind: "failed", error: err.message };
  }
}

export type AdoptResult =
  | { kind: "adopted"; entry: string; ageMs: number }
  /**
   * The pool's seed, copied file by file; it stays in the pool. `queuedMs`:
   * the wait for the host's one copy slot.
   */
  | { kind: "cloned"; entry: string; ageMs: number; queuedMs: number }
  /** The checkout already has a `node_modules`: its own tree is newer than anything waiting. */
  | { kind: "present" }
  /** Nothing waiting (or every entry was taken first): the install is a cold one. */
  | { kind: "none" };

/**
 * Give `checkout` the oldest waiting store within the age bound as its
 * `node_modules/.bun` (`takeOldest`: the order that lets none expire), before
 * its install runs: the install then re-links it and clones only what the lock
 * changed. A no-op for a checkout that already has a `node_modules` (a claimed
 * spare, a resumed checkout). With no published entry left, the checkout gets
 * a copy of the pool's seed (`cloneSeed`), which is never moved — so the pool
 * never runs dry between reaps.
 *
 * An entry is taken by renaming it to a claimed name first: two adopters, or
 * an adopter and a delete, are told apart by that rename — the loser's source
 * is gone (ENOENT) and it tries the next entry. The seed is not a published
 * entry, so no take can reach it.
 */
export async function adoptDepStore(
  repoRoot: AppPath,
  checkout: string,
  now: number,
  // Whoever waits on the checkout (checkout-tier.ts): a launch's copy goes
  // before a spare refill's in the copy slot's line.
  tier: CheckoutTier,
  copyGate: SeedCopyGate,
  signal?: AbortSignal,
): Promise<AdoptResult> {
  if (await exists(join(checkout, NODE_MODULES))) return { kind: "present" };
  const pool = depStorePool(repoRoot);
  const taken = await takeOldest(pool, now);
  if (taken !== null) return moveIn(pool, taken, checkout);
  // No lock-free copy (off macOS): the pool keeps no seed, and the last
  // store is handed away like any other.
  if (FILE_CLONE_ARGV === null) return { kind: "none" };
  const argv = FILE_CLONE_ARGV;
  const t0 = performance.now();
  return copyGate(
    tier === "foreground" ? "normal" : "low",
    async (spawn) => {
      const queuedMs = Math.round(performance.now() - t0);
      // Harvested while this waited: a rename instead of a copy. Its age is
      // judged by the caller's clock plus the wait.
      const late = await takeOldest(pool, now + queuedMs);
      if (late !== null) return moveIn(pool, late, checkout);
      return cloneSeed(pool, argv, spawn, checkout, now, queuedMs);
    },
    signal,
  );
}

async function moveIn(
  pool: RenamePool,
  taken: TakenEntry,
  checkout: string,
): Promise<AdoptResult> {
  try {
    await mkdir(join(checkout, NODE_MODULES));
    await rename(join(taken.claimed, STORE_DIR), join(checkout, STORE_REL));
  } catch (err) {
    // Unexpected (the checkout vanished, or grew a node_modules since the
    // check): the store goes back to the pool, and the install fails loudly.
    await putBack(pool, taken);
    throw err;
  }
  await rm(taken.claimed, { recursive: true, force: true });
  return { kind: "adopted", entry: taken.entry, ageMs: taken.ageMs };
}

/**
 * Copy the pool's seed into `checkout` without taking it; `none` when there is
 * no seed. Both ends are held for the whole copy: the seed by its readers'
 * lock (the sweep cannot retire it), the copy by its owner lock (the sweep
 * cannot delete it). So a `cp` that exits 0 made a whole store, and any other
 * end is a real failure, which throws. The copy is moved in by one rename, so
 * a checkout never holds a partial store (bun trusts an existing package dir).
 */
async function cloneSeed(
  pool: RenamePool,
  argv: readonly string[],
  spawn: CopySpawn,
  checkout: string,
  now: number,
  queuedMs: number,
): Promise<AdoptResult> {
  const seed = await holdSeed(pool);
  if (seed === null) return { kind: "none" };
  let copy: HeldTransient;
  try {
    copy = await holdTransient(pool, `clone-${basename(checkout)}`, now);
  } catch (err) {
    seed.release();
    throw err;
  }
  const copied = join(copy.path, STORE_DIR);
  try {
    let r;
    try {
      r = await spawn([...argv, join(seed.path, STORE_DIR), copied], {
        timeoutMs: CLONE_TIMEOUT_MS,
      });
    } finally {
      // Read: the sweep may retire it from here on.
      seed.release();
    }
    if (r.timedOut || r.exitCode !== 0) {
      throw new Error(
        `copying the pool's seed dependency store ${seed.entry} ${
          r.timedOut
            ? `timed out after ${CLONE_TIMEOUT_MS} ms`
            : `exited ${r.exitCode}`
        }: ${r.stderr.trim() || "<no stderr>"}`,
      );
    }
    await mkdir(join(checkout, NODE_MODULES));
    await rename(copied, join(checkout, STORE_REL));
  } finally {
    // What is left: the owner file, or a partial copy after a failure.
    await copy.discard();
  }
  return {
    kind: "cloned",
    entry: seed.entry,
    ageMs: now - seed.madeAt,
    queuedMs,
  };
}

/**
 * Delete what should not wait any more: stores past the age bound, and
 * transient names a dead process left (`sweep`). Called by the reaper once per
 * sweep, beside the trash. Returns how many it deleted.
 */
export function emptyDepStorePool(
  repoRoot: AppPath,
  now: number,
): Promise<number> {
  return sweep(depStorePool(repoRoot), now);
}

/** One line for a job's log: what a checkout's install started from. */
export function describeAdoption(r: AdoptResult): string {
  switch (r.kind) {
    case "adopted":
      return `dependency store adopted from ${r.entry} (harvested ${Math.round(r.ageMs / 60_000)} min ago)`;
    case "cloned":
      return `dependency store cloned file by file from ${r.entry} (harvested ${Math.round(r.ageMs / 60_000)} min ago; kept as the pool's seed; waited ${(r.queuedMs / 1000).toFixed(1)} s for the copy slot)`;
    case "present":
      return "dependency store already in place";
    case "none":
      return "no dependency store waiting — cold install";
  }
}

/** One line for a job's log: what became of a removed checkout's store. */
export function describeHarvest(r: HarvestResult): string {
  switch (r.kind) {
    case "harvested":
      return `dependency store kept for the next checkout (${r.entry}${r.seed ? "; it is the pool's seed" : ""})`;
    case "skipped":
      return `dependency store deleted with the checkout — ${r.why}`;
    case "failed":
      return `dependency store deleted with the checkout — keeping it FAILED: ${r.error}`;
  }
}
