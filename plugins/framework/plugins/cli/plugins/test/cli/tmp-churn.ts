import { writeFileSync } from "fs";
import { realpathSync } from "@plugins/packages/plugins/timed-fs/core";
import { join, relative } from "path";
import {
  watchForCommand,
  type FileWatcher,
} from "@plugins/infra/plugins/file-watcher/cli";

/**
 * How many FSEvents each test file caused in its own scratch dir, and how many
 * NEW paths they named — the work fseventsd does for a test.
 *
 * Why it exists (2026-11-30): fseventsd ran at 60–106 % CPU and grew to 4–5 GB,
 * fed by test temp-dir churn from parallel push test runs; one file,
 * regen-pipeline.test.ts (a `git clone` of the checkout per run), made 20k of
 * 30k FSEvents in a 60 s sample. Nothing said which test made them until
 * fseventsd broke. What grows it is event VOLUME: on a freshly restarted
 * fseventsd, 25.6k never-seen paths left its memory within noise of the same
 * paths churned (task-1796078307-mczsj6), so files rank by events.
 *
 * Every path under a run's scratch root is new by construction (the root is
 * `<pid>-<random>`, see run-tmpdir.ts), and each bun:test file gets a subdir
 * of its own as TMPDIR, so the distinct paths FSEvents reports under that
 * subdir are the new paths that file made — its subprocesses' included (a
 * `git clone`), and those it deleted again. Ranked by events, paths beside.
 * Paths a test writes OUTSIDE os.tmpdir() (the checkout, ~/.equin) are not
 * seen here.
 *
 * A guard, not the fix. Compensates for: nothing in the test API stops a suite
 * from building a fresh tree per run (a clone or copy under mkdtemp); the fix
 * for that shape is a shared fixture (task-1796078307-mczsj6). This only makes
 * the cost visible in every `./equin test`, so a new heavy suite is seen when
 * it lands rather than when fseventsd falls over.
 */

export interface TmpChurnEntry {
  /** A test file, or `bun:dom (N files, one dir)` for the DOM runner's one shared dir. */
  label: string;
  /** FSEvents reported under its dir (a path can have several): what it is ranked by. */
  events: number;
  /** Distinct paths FSEvents reported under its dir: every one a new path. */
  paths: number;
}

export interface TmpChurnResult {
  /** Highest first; dirs with no event left out. */
  entries: TmpChurnEntry[];
  /**
   * Whether every event of the run had arrived when it was read: fseventsd
   * delivered the flush cookie within FLUSH_BOUND_MS. False is itself the
   * signal that fseventsd is behind — the counts are then lower bounds.
   */
  complete: boolean;
  /** FSEvents reported dropped events: the counts are lower bounds. */
  dropped: boolean;
  flushMs: number;
}

export interface TmpChurnWatch {
  /** Count events under `<root>/<subdir>/` for `label`. */
  track(subdir: string, label: string): void;
  /** Wait (bounded) for every event so far to arrive, then stop watching. */
  finish(): Promise<TmpChurnResult>;
  stop(): Promise<void>;
}

/** A run's churn watch, or why there is none: a count never stops the tests. */
export type TmpChurnStart =
  | { kind: "watching"; watch: TmpChurnWatch }
  | { kind: "uncounted"; why: string };

// A bound on a peer we do not control (fseventsd's delivery). A healthy
// daemon answers in ~1 s; a stuck one in minutes (145 s measured on
// 2026-11-30), and a test run must not wait on it.
const FLUSH_BOUND_MS = 10_000;
const COOKIE = ".tmp-churn-flush";

/**
 * Watch `root` (a run's scratch root) recursively, with the repo's watch
 * engine (FSEvents on darwin). darwin only: fseventsd is what this measures;
 * elsewhere `uncounted`, as where the watch cannot be armed.
 *
 * The engine hands over parcel's batches, which fold a path's events within
 * one batch: a path created and removed inside one batch window can go
 * unreported, so the count is of paths that lived long enough to be seen
 * (a fixture tree lives until its suite's teardown) — a lower bound.
 */
export async function watchTmpChurn(root: string): Promise<TmpChurnStart> {
  if (process.platform !== "darwin")
    return {
      kind: "uncounted",
      why: `not on ${process.platform}: it measures macOS's FSEvents`,
    };
  const tracked = new Map<
    string,
    { label: string; paths: Set<string>; events: number }
  >();
  // FSEvents names paths by their real path (/private/var/… for /var/…).
  const roots = [...new Set([root, realpathSync(root)])];
  let cookieSeen: (() => void) | null = null;
  const take = (path: string): void => {
    for (const r of roots) {
      const rel = relative(r, path);
      if (rel.startsWith("..") || rel === "") continue;
      if (rel === COOKIE) {
        cookieSeen?.();
        return;
      }
      const slash = rel.indexOf("/");
      if (slash === -1) return;
      const entry = tracked.get(rel.slice(0, slash));
      if (entry === undefined) return;
      entry.events += 1;
      entry.paths.add(rel);
      return;
    }
  };
  let watcher: FileWatcher;
  try {
    watcher = await watchForCommand({
      name: "test.tmp-churn",
      dirs: [root],
      debounceMs: 0,
      onChange: (events) => {
        for (const e of events) take(e.path);
      },
    });
  } catch (err) {
    return {
      kind: "uncounted",
      why: `no watch could be armed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const watch: TmpChurnWatch = {
    track(subdir, label) {
      if (subdir.includes("/"))
        throw new Error(`tmp-churn: a tracked dir is one segment: ${subdir}`);
      tracked.set(subdir, { label, paths: new Set(), events: 0 });
    },
    async finish() {
      const started = performance.now();
      const complete = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), FLUSH_BOUND_MS);
        cookieSeen = () => {
          clearTimeout(timer);
          resolve(true);
        };
        writeFileSync(join(root, COOKIE), "");
      });
      cookieSeen = null;
      await watcher.stop();
      const entries = [...tracked.values()]
        .filter((e) => e.events > 0)
        .map((e) => ({ label: e.label, paths: e.paths.size, events: e.events }))
        .sort((a, b) => b.events - a.events || b.paths - a.paths);
      return {
        entries,
        complete,
        // Dropped events (FSEvents' MustScanSubDirs) make it a lower bound too.
        dropped: watcher.losses() > 0,
        flushMs: performance.now() - started,
      };
    },
    stop: () => watcher.stop(),
  };
  return { kind: "watching", watch };
}

const SHOWN = 5;

/** The summary lines `./equin test` prints for a run's churn. */
export function tmpChurnLines(result: TmpChurnResult): string[] {
  const { entries, complete, dropped, flushMs } = result;
  const n = (v: number) => v.toLocaleString("en-US");
  const lines = [
    "",
    "Temp-dir churn — FSEvents each test file caused under its TMPDIR, and the new paths they named, heaviest first:",
  ];
  if (entries.length === 0) lines.push("  none");
  for (const e of entries.slice(0, SHOWN))
    lines.push(
      `  ${n(e.events).padStart(8)} events ${`(${n(e.paths)} paths)`.padEnd(17)} ${e.label}`,
    );
  if (entries.length > SHOWN) {
    const rest = entries.slice(SHOWN);
    const events = rest.reduce((s, e) => s + e.events, 0);
    lines.push(
      `  ${n(events).padStart(8)} events across ${rest.length} more file${rest.length === 1 ? "" : "s"}`,
    );
  }
  if (!complete)
    lines.push(
      `  (incomplete: fseventsd had not delivered this run's events after ${Math.round(flushMs / 1000)} s — it is behind, so these are lower bounds)`,
    );
  if (dropped)
    lines.push(
      "  (incomplete: FSEvents reported dropped events — these are lower bounds)",
    );
  lines.push(
    "  A guard: it shows the cost and stops nothing. A suite that builds a fresh tree per run (a clone or copy under mkdtemp) wants a shared fixture instead.",
  );
  return lines;
}
