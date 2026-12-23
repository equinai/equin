import { awakeClock } from "@plugins/packages/plugins/deadline/core";
import { readProcRusageSync } from "@plugins/packages/plugins/proc-rusage/core";
import {
  existsSync,
  readFileSync,
} from "@plugins/packages/plugins/timed-fs/core";
import {
  createDomProgress,
  DOM_BEAT_EVERY_MS,
  STUCK_BOUNDS,
  type StuckBounds,
  type StuckWorker,
} from "@plugins/framework/plugins/cli/plugins/test/core";
import { killDomWorker, trackDomWorkers } from "./dom-workers";
import { sampleAndKill } from "./end-wedged";

/** A stuck file, its process ended. */
export interface StuckFile extends StuckWorker {
  /** Its stack when it was ended; null where none could be taken. */
  sample: string | null;
}

export interface DomWatchResult {
  stuck: StuckFile[];
  /** Why the whole run was killed for going silent, or null. */
  stalled: { why: string } | null;
  /** What the workers' files left running after them, now killed. */
  leftBehind: { pid: number; command: string }[];
}

/** When a run looks at its workers, and what is too long. */
export interface DomWatchBounds extends StuckBounds {
  checkEveryMs: number;
}

const DEFAULT_BOUNDS: DomWatchBounds = {
  ...STUCK_BOUNDS,
  checkEveryMs: DOM_BEAT_EVERY_MS,
};

/**
 * Watches one `bun test --parallel` run through the lines its workers append
 * to `progressPath` (core dom-progress.ts): ends each worker that is stuck —
 * bun then fails that file and gives the rest to a new worker — and, should
 * the run as a whole go silent, ends the run.
 *
 * On a timer, not a watcher: a stopped worker writes nothing, so there is no
 * signal to wait for.
 */
export function watchDomRun(o: {
  progressPath: string;
  /** The runner: only it and its workers are ended. */
  runnerPid: number;
  samplePath: (pid: number) => string;
  onFilesDone: (done: number) => void;
  /** For the suite that drives a real stuck worker without the real wait. */
  bounds?: DomWatchBounds;
}): {
  /** Take the lines written since; also what the live count calls. */
  read: () => void;
  /** The runner has exited: every stuck worker is accounted for. */
  end: () => Promise<DomWatchResult>;
  cancel: () => void;
} {
  const bounds = o.bounds ?? DEFAULT_BOUNDS;
  const progress = createDomProgress(bounds);
  const workers = trackDomWorkers(o.runnerPid);
  // Since when a silence counts: a worker that was ended wrote nothing, and
  // the one that replaces it needs a moment to.
  let quietFrom = awakeClock();
  const ending = new Set<number>();
  const ended: Promise<StuckFile | null>[] = [];
  let stalled: DomWatchResult["stalled"] = null;
  let broken: { error: unknown } | null = null;
  let taken = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const read = (): void => {
    if (!existsSync(o.progressPath)) return;
    // Whole each time: at most a few thousand short lines.
    const text = readFileSync(o.progressPath, "utf8");
    if (text.length === taken) return;
    progress.feed(text.slice(taken), awakeClock());
    taken = text.length;
    // At once: a short run is over before the first check.
    workers.note(progress.pids());
    o.onFilesDone(progress.filesDone());
  };

  /** End the run whole: the workers outlive the runner (dom-workers.ts). */
  const killRun = (): void => {
    try {
      // A worker is known by its lines where processes cannot be listed.
      read();
    } catch (error) {
      // The workers are ended all the same.
      broken ??= { error };
    }
    const refused = workers.killAll();
    if (refused.length > 0)
      console.error(
        `\n[test] the system refused to end DOM worker(s) ${refused.join(", ")}: they may still be running.`,
      );
  };
  // This process going first (a signal turned into an exit): spawn's reaper
  // ends the runner's group, which holds no worker. Before that reaper: a
  // worker not seen yet is known only as the runner's child.
  process.prependListener("exit", killRun);

  /**
   * Kill a worker found stuck, unless it went on while its stack was sampled:
   * then it may hold another file by now. False when it was left alone.
   */
  const endStuck = (w: StuckWorker): boolean => {
    read();
    // Gone: it finished its file and exited, or bun reports the crash.
    if (!workers.live().has(w.pid)) return !progress.isDone(w.file);
    const still = progress
      .stuck(awakeClock(), cpuMsOf)
      .some((s) => s.pid === w.pid && s.file === w.file);
    if (still) killDomWorker(w.pid);
    else console.error(`\n${w.file} went on by itself; left running.`);
    return still;
  };

  const check = (): void => {
    timer = null;
    try {
      read();
      const alive = workers.live();
      // Crashed, or ended here: bun reports its file. Its pid may be reused.
      for (const pid of progress.pids())
        if (!alive.has(pid)) progress.forget(pid);
      const now = awakeClock();
      for (const w of progress.stuck(now, cpuMsOf)) {
        if (ending.has(w.pid)) continue;
        console.error(
          `\n${w.file} is STUCK (pid ${w.pid}): ${w.why}. Ending its process; the other files go on.`,
        );
        ending.add(w.pid);
        let wasEnded = false;
        const file = sampleAndKill({
          pid: w.pid,
          samplePath: o.samplePath(w.pid),
          kill: () => {
            wasEnded = endStuck(w);
          },
        })
          .then((sample) => (wasEnded ? { ...w, sample } : null))
          .finally(() => {
            ending.delete(w.pid);
            quietFrom = awakeClock();
          });
        ended.push(file);
        // Rethrown by `end`; until then a rejection is not unhandled.
        file.catch((error: unknown) => {
          broken ??= { error };
        });
      }
      const silentFor = now - Math.max(quietFrom, progress.lastLineAt() ?? 0);
      if (silentFor >= bounds.silentMs && ending.size === 0) {
        stalled = {
          why: `no worker wrote a line for ${(silentFor / 60_000).toFixed(1)} min`,
        };
        console.error(`\nThe DOM run is STALLED: ${stalled.why}. Killing it.`);
        killRun();
        return;
      }
    } catch (error) {
      // A watch that cannot read cannot vouch for the run: it is ended, and
      // `end` rethrows.
      broken = { error };
      killRun();
      return;
    }
    timer = setTimeout(check, bounds.checkEveryMs);
  };
  timer = setTimeout(check, bounds.checkEveryMs);

  const stopChecks = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const cancel = (): void => {
    stopChecks();
    process.off("exit", killRun);
  };
  return {
    read,
    cancel,
    end: async () => {
      stopChecks();
      try {
        const stuck = (await Promise.all(ended)).filter((s) => s !== null);
        if (broken !== null) throw broken.error;
        read();
        return { stuck, stalled, leftBehind: workers.endLeftovers() };
      } finally {
        // Last: an exit until here still ends the workers.
        cancel();
      }
    },
  };
}

function cpuMsOf(pid: number): number | null {
  const usage = readProcRusageSync(pid);
  return usage.kind === "read" ? usage.cpu.ownNs / 1e6 : null;
}
