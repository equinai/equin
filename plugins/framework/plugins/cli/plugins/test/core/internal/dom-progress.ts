/**
 * What the DOM suites' workers say while `bun test --parallel` runs them, and
 * how `./equin test` tells a STUCK worker from a slow one.
 *
 * Why it exists. One test in an endless loop (microtasks included) stalls a
 * whole `--parallel` run: bun's per-test limit is a timer on the same loop, so
 * it never fires, and bun waits for that worker for ever. But a worker that is
 * killed is reported by bun as that file's failure, and a new worker takes the
 * remaining files. So the run only needs to know WHICH process to kill, and
 * when: the preload (`test/bun-dom-preload.ts`) runs once per file, in the
 * worker, and appends a line per step to one file of the run's.
 *
 * Stuck is one of three, none of them "slow":
 * - `loop`: the worker spent {@link STUCK_CPU_MS} of CPU and its event loop did
 *   not turn once. CPU, not the wall clock, so a starved host never looks like
 *   a loop.
 * - `load`: the file is still loading after {@link LOOP_STOPPED_AFTER_MS}
 *   (a top-level `await` that never settles: the loop turns, and no test
 *   limit applies yet).
 * - `silent`: no sign of life for {@link LOOP_STOPPED_AFTER_MS} (parked in
 *   native code), the bound the bun:test files have too.
 */
import { LOOP_STOPPED_AFTER_MS } from "./loop-heartbeat";

/** How often a worker says its loop still turns, while it has a file open. */
export const DOM_BEAT_EVERY_MS = 10_000;

/**
 * The CPU a worker may spend with its loop not turning. bun's limit for a
 * whole test is 5 s, and the longest synchronous block of the suite is far
 * under it; a machine under load makes CPU slower to get, never larger.
 */
export const STUCK_CPU_MS = 60_000;

/** What `stuck` holds a worker to. */
export interface StuckBounds {
  /** CPU spent with the loop not turning. */
  cpuMs: number;
  /** Time without progress. */
  silentMs: number;
}
export const STUCK_BOUNDS: StuckBounds = {
  cpuMs: STUCK_CPU_MS,
  silentMs: LOOP_STOPPED_AFTER_MS,
};

/** `start`: the worker takes the file · `loaded`: its tests begin · `end`: they are over. */
export type DomProgressStep = "start" | "loaded" | "beat" | "end";

export interface DomProgressLine {
  step: DomProgressStep;
  pid: number;
  /** The test file, repo-relative. */
  file: string;
  /** The CPU time the process had spent when it wrote the line. */
  cpuMs: number;
}

const STEPS: readonly string[] = ["start", "loaded", "beat", "end"];

export function formatDomProgress(line: DomProgressLine): string {
  return `${line.step} ${line.pid} ${Math.round(line.cpuMs)} ${line.file}\n`;
}

/** Throws on anything but what {@link formatDomProgress} writes. */
export function parseDomProgress(text: string): DomProgressLine {
  const m = /^(\w+) (\d+) (\d+) (.+)$/.exec(text);
  if (m === null || !STEPS.includes(m[1]!))
    throw new Error(`malformed DOM progress line: ${JSON.stringify(text)}`);
  return {
    step: m[1] as DomProgressStep,
    pid: Number(m[2]),
    cpuMs: Number(m[3]),
    file: m[4]!,
  };
}

export type StuckKind = "loop" | "load" | "silent";

export interface StuckWorker {
  pid: number;
  file: string;
  kind: StuckKind;
  /** What was seen, for a person: no file name in it. */
  why: string;
}

interface Worker {
  file: string;
  phase: "loading" | "running" | "ended";
  /** The CPU it had spent at its last line: its loop turned then. */
  cpuMs: number;
  /** When a line last counted as progress (a beat does not while loading). */
  progressAt: number;
}

export interface DomProgress {
  /** Take what was appended since the last call (it may end mid-line). */
  feed(text: string, now: number): void;
  /** Files whose tests are over. */
  filesDone(): number;
  /** Are this file's tests over? */
  isDone(file: string): boolean;
  /**
   * The workers to end now. `cpuMsOf` answers a live worker's CPU time, or
   * null when it cannot be read (then only the two time bounds apply).
   */
  stuck(now: number, cpuMsOf: (pid: number) => number | null): StuckWorker[];
  /** The process is gone: its file, if any was open, is bun's to report. */
  forget(pid: number): void;
  /** Every worker not forgotten, with a file open or not. */
  pids(): number[];
  /** When any worker last wrote a line, or null before the first. */
  lastLineAt(): number | null;
}

export function createDomProgress(
  bounds: StuckBounds = STUCK_BOUNDS,
): DomProgress {
  const workers = new Map<number, Worker>();
  const done = new Set<string>();
  let partial = "";
  let lastLineAt: number | null = null;

  const take = (line: DomProgressLine, now: number): void => {
    lastLineAt = now;
    const known = workers.get(line.pid);
    if (line.step === "end") done.add(line.file);
    if (line.step === "beat" && known !== undefined) {
      known.cpuMs = line.cpuMs;
      if (known.phase !== "loading") known.progressAt = now;
      return;
    }
    workers.set(line.pid, {
      file: line.file,
      phase:
        line.step === "end"
          ? "ended"
          : line.step === "start"
            ? "loading"
            : "running",
      cpuMs: line.cpuMs,
      progressAt: now,
    });
  };

  const minutes = (ms: number): string => `${(ms / 60_000).toFixed(1)} min`;

  return {
    feed(text, now) {
      const lines = (partial + text).split("\n");
      partial = lines.pop()!;
      for (const line of lines) take(parseDomProgress(line), now);
    },
    filesDone: () => done.size,
    isDone: (file) => done.has(file),
    stuck(now, cpuMsOf) {
      const out: StuckWorker[] = [];
      for (const [pid, w] of workers) {
        // Also once its file has ended: what a test left behind can loop
        // before the worker takes its next file. An idle worker spends none.
        const cpu = cpuMsOf(pid);
        const spent = cpu === null ? 0 : cpu - w.cpuMs;
        const idle = now - w.progressAt;
        if (spent >= bounds.cpuMs)
          out.push({
            pid,
            file: w.file,
            kind: "loop",
            why: `an endless loop: it spent ${Math.round(spent / 1000)} s of CPU without its event loop turning once, so no test limit could fire`,
          });
        else if (w.phase !== "ended" && idle >= bounds.silentMs)
          out.push({
            pid,
            file: w.file,
            kind: w.phase === "loading" ? "load" : "silent",
            why:
              w.phase === "loading"
                ? `it never finished loading (${minutes(idle)}): a top-level await that never settles, or an import that hangs`
                : `no sign of life for ${minutes(idle)}: its event loop is stopped`,
          });
      }
      return out;
    },
    forget: (pid) => void workers.delete(pid),
    pids: () => [...workers.keys()],
    lastLineAt: () => lastLineAt,
  };
}
