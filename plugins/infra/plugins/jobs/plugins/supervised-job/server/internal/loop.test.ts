/**
 * The spawn / wait / re-read loop, driven with a real step log, real marker
 * files and real child processes.
 *
 * The database is deliberately absent. A step is "run once per name, replay the
 * recorded result after that" and a wait is "return when something says look
 * again" — both are contracts, not machinery, so an in-memory step log exercises
 * the real algorithm while the parts that must not be faked (a marker on disk, a
 * pid in the process table) stay real. Same trade
 * `run/supervisor.test.ts` makes for the reconciler.
 */
import { runtimeNamespace } from "@plugins/infra/plugins/runtime-identity/core";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { worktreeArtifacts } from "@plugins/infra/plugins/paths/core";
import {
  HARD_KILL_EXIT_CODE,
  SUPERVISED_EXIT_SLEPT_THROUGH,
  SUPERVISED_EXIT_SUPERSEDED,
  type RunTerminal,
} from "../../core";
import type { LogChannel } from "@plugins/primitives/plugins/log-channels/server";
import { defineSupervisedRunKind } from "./run/registry";
import {
  awaitSupervisedRun,
  backoffMsAfter,
  SLEPT_THROUGH_CHECKS,
  sleptThroughPauseMs,
  SUPERSEDED_RESPAWNS,
  supersededBackoffMs,
  superviseRuns,
  type LoopCtx,
  type RunVerdict,
  type StartedRunAttempt,
} from "./loop";

const worktree = runtimeNamespace();
const KIND_ID = "supjobloop";

// A stub rather than a real `defineLogSink`: nothing in this file publishes, and
// a real sink would claim a durable channel id for a test.
const channel = { publishAll: () => {} } as unknown as LogChannel;

/**
 * A REGISTERED kind, because `awaitSupervisedRun` asserts registration on the
 * way in — a kind nobody registered is one whose runs nothing reconciles and
 * whose end nothing announces, so the wait would burn its timeout forever.
 */
const kind = defineSupervisedRunKind({
  id: KIND_ID,
  channel,
  listUnfinished: () => Promise.resolve([]),
  setPid: () => Promise.resolve(),
  finish: () => Promise.resolve(),
});
// AWAITED: `Registration.register()` is declared `void | Promise<void>`, so the
// call site carries a maybe-Promise however synchronous this one is.
await kind.register();

const created: string[] = [];
const children: Bun.Subprocess[] = [];

function uniqueRunId(tag: string): string {
  return `r-${tag}-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function writeMarker(runId: string, body: string): void {
  mkdirSync(worktreeArtifacts.runsDir(worktree), { recursive: true });
  const path = worktreeArtifacts.runTerminal(worktree, KIND_ID, runId);
  created.push(path);
  writeFileSync(path, body);
}

/** A real, long-lived child, so `isRunAlive` answers about a real process. */
function spawnLiveChild(): Bun.Subprocess {
  const proc = Bun.spawn(["sleep", "30"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  children.push(proc);
  return proc;
}

/**
 * The durable job context, in memory.
 *
 * `step` is the real contract: run `fn` the first time a name is seen, replay
 * the recorded value every time after. `waitFor` records the durable wait NAME
 * it was asked for and hands control to `onWait`, which is where a test says
 * what the world looks like by the time the handler runs again (usually: the
 * marker has landed). Driving the real `ctx.waitFor` rather than an injected
 * seam is what puts the wait-name derivation itself under test — the part most
 * likely to break under replay.
 */
function createCtx(onWait?: (name: string) => void): {
  ctx: LoopCtx;
  steps: string[];
  waits: string[];
  sleeps: number[];
} {
  const recorded = new Map<string, unknown>();
  const steps: string[] = [];
  const waits: string[] = [];
  const sleeps: number[] = [];
  return {
    steps,
    waits,
    sleeps,
    ctx: {
      // The durable sleep, recorded and returned at once — a replay re-walks
      // the same sleeps in the same order, which is what a test observes.
      sleep: (ms: number): Promise<void> => {
        sleeps.push(ms);
        return Promise.resolve();
      },
      async step<R>(name: string, fn: () => Promise<R> | R): Promise<R> {
        steps.push(name);
        if (recorded.has(name)) return recorded.get(name) as R;
        const result = await fn();
        recorded.set(name, result);
        return result;
      },
      waitFor: <T extends Record<string, unknown>>(
        _event: unknown,
        opts: Parameters<LoopCtx["waitFor"]>[1],
      ): Promise<T | null> => {
        // A run's end must be re-read once the wait is armed (`settled`).
        if (!("recheck" in opts.settled))
          throw new Error("wait without recheck");
        const name = opts.name ?? "";
        waits.push(name);
        onWait?.(name);
        // `null` is the timeout arm, and the loop must treat it exactly as it
        // treats a delivered event: go and read the marker.
        return Promise.resolve(null);
      },
    } as LoopCtx,
  };
}

/** Records every attempt the loop closed. */
interface EndedRecord {
  runId: string;
  attempt: number;
  exitCode: number;
  signalCode: string | null;
}

/** `finishedAt` is the marker file's mtime, so it is dropped from assertions. */
function record(
  started: StartedRunAttempt,
  terminal: RunTerminal,
  attempt: number,
): EndedRecord {
  return {
    runId: started.runId,
    attempt,
    exitCode: terminal.exitCode,
    signalCode: terminal.signalCode,
  };
}

/** The exit-code verdict an own-ledger job answers. */
function verdictOf(terminal: RunTerminal): RunVerdict {
  return terminal.exitCode === 0 ? "done" : "retry";
}

/** A machine fully awake, for a test no sleep cuts. */
const AWAKE = {
  inDarkWake: () => false,
  wasCancelled: () => Promise.resolve(false),
  onRespawn: () => {},
};

/** What a `run` body's job hands the loop: nothing cancelled, nothing logged. */
const RUN_BODY = {
  wasCancelled: () => Promise.resolve(false),
  onRespawn: () => {},
};

afterEach(async () => {
  for (const proc of children.splice(0)) {
    proc.kill("SIGKILL");
    await proc.exited;
  }
  for (const path of created.splice(0)) if (existsSync(path)) rmSync(path);
});

describe("superviseRuns", () => {
  test("a lost claim is a clean return — nothing spawned, nothing ended", async () => {
    const { ctx, waits } = createCtx();
    const ended: EndedRecord[] = [];

    const result = await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => Promise.resolve(null),
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve(verdictOf(terminal));
      },
    });

    expect(result).toEqual({ outcome: "not-claimed" });
    expect(ended).toEqual([]);
    // No wait was ever armed, so nothing durable outlives a job that ran nothing.
    expect(waits).toEqual([]);
  });

  test("the marker is read on the wake, and the wake's payload is never needed", async () => {
    const runId = uniqueRunId("marker");
    const proc = spawnLiveChild();
    const ended: EndedRecord[] = [];
    // What a `supervisedRun.ended` event means in practice: the marker is on
    // disk by the time the handler runs again. The event itself says nothing.
    const { ctx, waits } = createCtx(() => writeMarker(runId, "0 -\n"));

    const result = await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => Promise.resolve({ runId, pid: proc.pid }),
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve(verdictOf(terminal));
      },
    });

    // The exact durable wait name, asserted as a literal: this is the spelling
    // an in-flight workflow's recorded waits are keyed by, so it may not drift.
    expect(waits).toEqual(["run-ended:1:0"]);
    expect(ended).toEqual([
      { runId, attempt: 1, exitCode: 0, signalCode: null },
    ]);
    expect(result).toEqual(
      expect.objectContaining({ outcome: "ended", runId, attempt: 1 }),
    );
  });

  test("a lost event costs one timeout, not the run", async () => {
    const runId = uniqueRunId("lost");
    const proc = spawnLiveChild();
    const ended: EndedRecord[] = [];
    let wakes = 0;
    // The first wake is the bounded wait expiring with no event ever emitted —
    // the child is still going and nothing announced anything. The loop must go
    // back to waiting rather than deciding anything.
    const { ctx, waits } = createCtx(() => {
      wakes += 1;
      if (wakes === 2) writeMarker(runId, "1 -\n");
    });

    await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => Promise.resolve({ runId, pid: proc.pid }),
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve(verdictOf(terminal));
      },
    });

    expect(waits).toEqual(["run-ended:1:0", "run-ended:1:1"]);
    expect(ended).toEqual([
      { runId, attempt: 1, exitCode: 1, signalCode: null },
    ]);
  });

  test("a hard-killed child ends the run with no wake at all", async () => {
    const runId = uniqueRunId("hardkill");
    const proc = spawnLiveChild();
    proc.kill("SIGKILL");
    await proc.exited;
    const { ctx, waits } = createCtx();
    const ended: EndedRecord[] = [];

    const result = await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => Promise.resolve({ runId, pid: proc.pid }),
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve(verdictOf(terminal));
      },
    });

    expect(waits).toEqual([]);
    expect(ended).toEqual([
      {
        runId,
        attempt: 1,
        exitCode: HARD_KILL_EXIT_CODE,
        // Never "KILL": nothing observed a signal, and the missing marker is the
        // only evidence there is.
        signalCode: null,
      },
    ]);
    expect(result).toEqual(
      expect.objectContaining({ outcome: "ended", attempt: 1 }),
    );
  });

  test("runAttempts: 2 respawns as a genuinely different run", async () => {
    const first = uniqueRunId("attempt1");
    const second = uniqueRunId("attempt2");
    const spawned: string[] = [];
    const { ctx, steps, waits } = createCtx();
    const ended: EndedRecord[] = [];

    const result = await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 2,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: (attempt) => {
        const runId = attempt === 1 ? first : second;
        spawned.push(runId);
        // The marker exists before the loop looks, which is the fast-child case:
        // a run can be over before the handler ever suspends.
        writeMarker(runId, attempt === 1 ? "2 -\n" : "0 -\n");
        return Promise.resolve({ runId, pid: process.pid });
      },
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve(verdictOf(terminal));
      },
    });

    expect(spawned).toEqual([first, second]);
    expect(steps).toEqual(["spawn:1", "spawn:2"]);
    expect(waits).toEqual([]);
    // Each attempt's own row is closed before the next one claims — the kind's
    // in-flight index would refuse the second claim otherwise.
    expect(ended).toEqual([
      { runId: first, attempt: 1, exitCode: 2, signalCode: null },
      { runId: second, attempt: 2, exitCode: 0, signalCode: null },
    ]);
    expect(result).toEqual(
      expect.objectContaining({ outcome: "ended", runId: second, attempt: 2 }),
    );
  });

  test("a run started from a superseded main slot is started again in the same attempt, with no onEnded (report-1796597815-6echjp)", async () => {
    const ids: [string, string, string] = [
      uniqueRunId("sup0"),
      uniqueRunId("sup1"),
      uniqueRunId("sup2"),
    ];
    const markers = [
      `${String(SUPERVISED_EXIT_SUPERSEDED)} -\n`,
      `${String(SUPERVISED_EXIT_SUPERSEDED)} -\n`,
      "0 -\n",
    ];
    let n = 0;
    const closed: string[] = [];
    const superseded: string[] = [];
    const { ctx, steps, sleeps } = createCtx();
    const ended: EndedRecord[] = [];

    const result = await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: (runId) => {
        closed.push(runId);
        return Promise.resolve();
      },
      ctx,
      spawn: () => {
        const runId = ids[n] ?? "";
        writeMarker(runId, markers[n]!);
        n++;
        return Promise.resolve({ runId, pid: process.pid });
      },
      superseded: {
        wasCancelled: () => Promise.resolve(false),
        onRespawn: (started) => superseded.push(started.runId),
      },
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve(verdictOf(terminal));
      },
    });

    // An attempt that never met one replays under its old names.
    expect(steps).toEqual([
      "spawn:1",
      "spawn:1:superseded:0",
      "spawn:1:superseded:1",
    ]);
    expect(sleeps).toEqual([supersededBackoffMs(0), supersededBackoffMs(1)]);
    expect(superseded).toEqual([ids[0], ids[1]]);
    expect(closed).toEqual([ids[0], ids[1]]);
    // The superseded runs never ran the work: only the re-run's end is one.
    expect(ended).toEqual([
      { runId: ids[2], attempt: 1, exitCode: 0, signalCode: null },
    ]);
    expect(result).toEqual(
      expect.objectContaining({ outcome: "ended", runId: ids[2], attempt: 1 }),
    );
  });

  test("a superseded run past its re-runs ends as the attempt's run — the policy sees exit 80", async () => {
    let n = 0;
    const { ctx, steps } = createCtx();
    const ended: EndedRecord[] = [];
    await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => {
        const runId = uniqueRunId(`spent${String(n++)}`);
        writeMarker(runId, `${String(SUPERVISED_EXIT_SUPERSEDED)} -\n`);
        return Promise.resolve({ runId, pid: process.pid });
      },
      superseded: RUN_BODY,
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve("done");
      },
    });
    expect(steps).toHaveLength(1 + SUPERSEDED_RESPAWNS);
    expect(ended).toHaveLength(1);
    expect(ended[0]!.exitCode).toBe(SUPERVISED_EXIT_SUPERSEDED);
  });

  test("a superseded run's re-run that loses its claim ends not-claimed, its waits to be released", async () => {
    let n = 0;
    const { ctx } = createCtx();
    const result = await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => {
        if (n++ > 0) return Promise.resolve(null);
        const runId = uniqueRunId("lost");
        writeMarker(runId, `${String(SUPERVISED_EXIT_SUPERSEDED)} -\n`);
        return Promise.resolve({ runId, pid: process.pid });
      },
      superseded: RUN_BODY,
      onEnded: () => Promise.reject(new Error("no outcome to record")),
    });
    expect(result).toEqual({ outcome: "not-claimed", afterRuns: true });
  });

  test("a superseded run a user cancelled is not started again: it ends as the cancelled run", async () => {
    const runId = uniqueRunId("supcancel");
    let spawns = 0;
    const { ctx, steps } = createCtx();
    const ended: EndedRecord[] = [];
    await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => {
        spawns++;
        writeMarker(runId, `${String(SUPERVISED_EXIT_SUPERSEDED)} -\n`);
        return Promise.resolve({ runId, pid: process.pid });
      },
      superseded: { ...RUN_BODY, wasCancelled: () => Promise.resolve(true) },
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve("done");
      },
    });
    expect(spawns).toBe(1);
    expect(steps).toEqual(["spawn:1", "spawn:1:superseded:0"]);
    expect(ended).toHaveLength(1);
  });

  test("an argv child's exit 80 is its own: never started again", async () => {
    const runId = uniqueRunId("argv80");
    const { ctx, steps } = createCtx();
    const ended: EndedRecord[] = [];
    await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => {
        writeMarker(runId, `${String(SUPERVISED_EXIT_SUPERSEDED)} -\n`);
        return Promise.resolve({ runId, pid: process.pid });
      },
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve("done");
      },
    });
    expect(steps).toEqual(["spawn:1"]);
    expect(ended).toHaveLength(1);
  });

  test("a signalled exit 80 is not superseded: it is the attempt's end", async () => {
    const runId = uniqueRunId("sig80");
    const { ctx, steps } = createCtx();
    const ended: EndedRecord[] = [];
    await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => {
        writeMarker(runId, `${String(SUPERVISED_EXIT_SUPERSEDED)} TERM\n`);
        return Promise.resolve({ runId, pid: process.pid });
      },
      superseded: RUN_BODY,
      onEnded: (started, terminal, attempt) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve("done");
      },
    });
    expect(steps).toEqual(["spawn:1"]);
    expect(ended).toHaveLength(1);
  });

  describe("a repo script the machine slept through", () => {
    const CUT = `${String(SUPERVISED_EXIT_SLEPT_THROUGH)} -\n`;

    /** One workflow whose successive children end with `markers`. */
    async function runMarkers(
      markers: readonly string[],
      opts: {
        repoScript?: false;
        dark?: () => boolean;
        cancelled?: boolean;
      } = {},
    ) {
      const { ctx, steps, sleeps } = createCtx();
      const ended: EndedRecord[] = [];
      const ids: string[] = [];
      const closed: string[] = [];
      const result = await superviseRuns({
        kind,
        sleptThrough: {
          inDarkWake: opts.dark ?? (() => false),
          wasCancelled: () => Promise.resolve(opts.cancelled ?? false),
          onRespawn: () => {},
        },
        runAttempts: 1,
        closeRow: (runId) => {
          closed.push(runId);
          return Promise.resolve();
        },
        ctx,
        spawn: () => {
          const marker = markers[ids.length];
          if (marker === undefined) return Promise.resolve(null);
          const runId = uniqueRunId("slept");
          ids.push(runId);
          writeMarker(runId, marker);
          return Promise.resolve(
            opts.repoScript === false
              ? { runId, pid: process.pid }
              : { runId, pid: process.pid, repoScript: true as const },
          );
        },
        onEnded: (started, terminal, attempt) => {
          ended.push(record(started, terminal, attempt));
          return Promise.resolve("done");
        },
      });
      return {
        result,
        steps,
        sleeps,
        ids,
        closed,
        exits: ended.map((e) => e.exitCode),
      };
    }

    test("is run once more, and only the re-run's end is one (report-1798492902-mrm4xd)", async () => {
      const r = await runMarkers([CUT, "0 -\n"]);
      expect(r.steps).toEqual(["spawn:1", "spawn:1:slept:0"]);
      expect(r.sleeps).toEqual([sleptThroughPauseMs(0)]);
      expect(r.closed).toEqual([r.ids[0]!]);
      expect(r.exits).toEqual([0]);
    });

    test("a replay walks the same names and starts no other child", async () => {
      const run = uniqueRunId("cut");
      const rerun = uniqueRunId("rerun");
      const proc = spawnLiveChild();
      const { ctx, steps, waits } = createCtx(() =>
        writeMarker(rerun, "0 -\n"),
      );
      writeMarker(run, CUT);
      let spawns = 0;
      const spec = {
        kind,
        sleptThrough: AWAKE,
        runAttempts: 1,
        closeRow: () => Promise.resolve(),
        ctx,
        spawn: () =>
          Promise.resolve({
            runId: spawns++ === 0 ? run : rerun,
            pid: proc.pid,
            repoScript: true as const,
          }),
        onEnded: () => Promise.resolve("done" as const),
      };
      const first = await superviseRuns(spec);
      expect(waits).toEqual(["run-ended:1:slept:0"]);
      expect(await superviseRuns(spec)).toEqual(first);
      expect(spawns).toBe(2);
      expect(steps.slice(2)).toEqual(steps.slice(0, 2));
    });

    test("a re-run that fails without a sleep is the attempt's failure", async () => {
      expect((await runMarkers([CUT, "1 -\n"])).exits).toEqual([1]);
    });

    test("is run once more only: a second cut run ends the attempt", async () => {
      const r = await runMarkers([CUT, CUT, "0 -\n"]);
      expect(r.ids).toHaveLength(2);
      expect(r.exits).toEqual([SUPERVISED_EXIT_SLEPT_THROUGH]);
    });

    test("waits out dark wakes, and not forever", async () => {
      let looks = 0;
      const r = await runMarkers([CUT, "0 -\n"], { dark: () => looks++ < 2 });
      expect(r.sleeps).toEqual([0, 1, 2].map(sleptThroughPauseMs));
      const always = await runMarkers([CUT, "0 -\n"], { dark: () => true });
      expect(always.sleeps).toHaveLength(SLEPT_THROUGH_CHECKS);
      expect(always.exits).toEqual([0]);
    });

    test("a cancelled one is not run again; a lost claim ends quietly", async () => {
      const cancelled = await runMarkers([CUT, "0 -\n"], { cancelled: true });
      expect(cancelled.ids).toHaveLength(1);
      expect(cancelled.exits).toEqual([SUPERVISED_EXIT_SLEPT_THROUGH]);
      const lost = await runMarkers([CUT]);
      expect(lost.result).toEqual({ outcome: "not-claimed", afterRuns: true });
    });

    test("a plain failure, a signalled 81 and another command's 81 stand", async () => {
      for (const [marker, repoScript] of [
        ["1 -\n", undefined],
        [`${String(SUPERVISED_EXIT_SLEPT_THROUGH)} TERM\n`, undefined],
        [CUT, false],
      ] as const) {
        const r = await runMarkers([marker, "0 -\n"], { repoScript });
        expect(r.steps).toEqual(["spawn:1"]);
        expect(r.exits).toHaveLength(1);
      }
    });
  });

  test("a second attempt's waits are named apart from the first's", async () => {
    const first = uniqueRunId("waitname1");
    const second = uniqueRunId("waitname2");
    const proc = spawnLiveChild();
    // Every attempt suspends once before its marker lands, so the two attempts'
    // durable wait names must not collide — a replay walks them in order.
    const { ctx, waits } = createCtx((name) => {
      writeMarker(name.startsWith("run-ended:1") ? first : second, "1 -\n");
    });

    await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 2,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: (attempt) =>
        Promise.resolve({
          runId: attempt === 1 ? first : second,
          pid: proc.pid,
        }),
      onEnded: (_started, terminal) => Promise.resolve(verdictOf(terminal)),
    });

    expect(waits).toEqual(["run-ended:1:0", "run-ended:2:0"]);
  });

  test("a success stops the ladder: a second attempt is never spawned", async () => {
    const runId = uniqueRunId("firsttry");
    const { ctx, steps } = createCtx();
    let spawns = 0;

    await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 3,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => {
        spawns += 1;
        writeMarker(runId, "0 -\n");
        return Promise.resolve({ runId, pid: process.pid });
      },
      onEnded: (_started, terminal) => Promise.resolve(verdictOf(terminal)),
    });

    expect(spawns).toBe(1);
    expect(steps).toEqual(["spawn:1"]);
  });

  test("a `done` verdict on a failed run stops the ladder — a cancel is not retried", async () => {
    const runId = uniqueRunId("cancelled");
    const { ctx, steps } = createCtx();
    let spawns = 0;

    const result = await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 3,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: () => {
        spawns += 1;
        writeMarker(runId, "143 TERM\n");
        return Promise.resolve({ runId, pid: process.pid });
      },
      onEnded: () => Promise.resolve("done"),
    });

    expect(spawns).toBe(1);
    expect(steps).toEqual(["spawn:1"]);
    expect(result).toEqual(
      expect.objectContaining({ outcome: "ended", runId, attempt: 1 }),
    );
  });

  test("a replay does not spawn a second child for a run it already started", async () => {
    const runId = uniqueRunId("replay");
    const proc = spawnLiveChild();
    // ONE ctx across both passes — that is what a resume is: the same workflow
    // run, re-entered from the top with its recorded steps intact.
    const suspend = new Error("suspended");
    const { ctx, steps } = createCtx(() => {
      // A suspension is a throw that leaves `run`; this stands for it.
      throw suspend;
    });
    let spawns = 0;
    const ended: EndedRecord[] = [];

    const spec = {
      kind,
      sleptThrough: AWAKE,
      runAttempts: 1,
      closeRow: () => Promise.resolve(),
      ctx,
      spawn: (): Promise<StartedRunAttempt> => {
        spawns += 1;
        return Promise.resolve({ runId, pid: proc.pid });
      },
      onEnded: (
        started: StartedRunAttempt,
        terminal: RunTerminal,
        attempt: number,
      ) => {
        ended.push(record(started, terminal, attempt));
        return Promise.resolve(verdictOf(terminal));
      },
    };

    await expect(superviseRuns(spec)).rejects.toMatchObject({
      message: "suspended",
    });

    // The wake arrives: same workflow, same steps, and the marker is now there.
    writeMarker(runId, "0 -\n");
    await superviseRuns(spec);

    expect(spawns).toBe(1);
    expect(steps).toEqual(["spawn:1", "spawn:1"]);
    expect(ended).toEqual([
      { runId, attempt: 1, exitCode: 0, signalCode: null },
    ]);
  });
});

describe("the retry ladder", () => {
  test("closes the previous attempt's row after a durable backoff, before the next claim", async () => {
    const first = uniqueRunId("ladder1");
    const second = uniqueRunId("ladder2");
    const events: string[] = [];
    const { ctx, sleeps } = createCtx();
    const sleep = ctx.sleep;
    ctx.sleep = (ms) => {
      events.push(`sleep:${ms}`);
      return sleep(ms);
    };

    await superviseRuns({
      kind,
      sleptThrough: AWAKE,
      runAttempts: 2,
      ctx,
      spawn: (attempt) => {
        const runId = attempt === 1 ? first : second;
        events.push(`spawn:${runId}`);
        writeMarker(runId, attempt === 1 ? "1 -\n" : "0 -\n");
        return Promise.resolve({ runId, pid: process.pid });
      },
      closeRow: (runId, terminal) => {
        events.push(`close:${runId}:${terminal.exitCode}`);
        return Promise.resolve();
      },
      onEnded: (started, terminal) => {
        events.push(`ended:${started.runId}`);
        return Promise.resolve(verdictOf(terminal));
      },
    });

    expect(events).toEqual([
      `spawn:${first}`,
      `ended:${first}`,
      "sleep:2718",
      `close:${first}:1`,
      `spawn:${second}`,
      `ended:${second}`,
    ]);
    expect(sleeps).toEqual([2718]);
  });

  test("a retry that loses its claim throws instead of ending quietly", async () => {
    const first = uniqueRunId("lostretry");
    const { ctx } = createCtx();

    await expect(
      superviseRuns({
        kind,
        sleptThrough: AWAKE,
        runAttempts: 2,
        ctx,
        spawn: (attempt) => {
          if (attempt === 2) return Promise.resolve(null);
          writeMarker(first, "1 -\n");
          return Promise.resolve({ runId: first, pid: process.pid });
        },
        closeRow: () => Promise.resolve(),
        onEnded: (_started, terminal) => Promise.resolve(verdictOf(terminal)),
      }),
    ).rejects.toThrow("attempt 2 lost its claim");
  });

  test("the backoff is e^attempt seconds, capped at a minute", () => {
    expect([1, 2, 3, 4, 5, 10].map(backoffMsAfter)).toEqual([
      2718, 7389, 20086, 54598, 60000, 60000,
    ]);
  });

  test("a replay re-walks the same backoffs and spawns nothing twice", async () => {
    const ids = [1, 2, 3].map((n) => uniqueRunId(`replaybackoff${n}`));
    const { ctx, sleeps } = createCtx();
    let spawns = 0;
    const spec = {
      kind,
      sleptThrough: AWAKE,
      runAttempts: 3,
      ctx,
      spawn: (attempt: number): Promise<StartedRunAttempt> => {
        spawns += 1;
        const runId = ids[attempt - 1]!;
        writeMarker(runId, "1 -\n");
        return Promise.resolve({ runId, pid: process.pid });
      },
      closeRow: () => Promise.resolve(),
      onEnded: (_started: StartedRunAttempt, terminal: RunTerminal) =>
        Promise.resolve(verdictOf(terminal)),
    };

    await superviseRuns(spec);
    await superviseRuns(spec);

    expect(spawns).toBe(3);
    expect(sleeps).toEqual([2718, 7389, 2718, 7389]);
  });
});

describe("awaitSupervisedRun", () => {
  test("names its waits from the caller's own prefix", async () => {
    // Deploy's legs are `converge` and `ship` in one workflow, so the prefix is
    // what keeps their durable waits apart.
    const runId = uniqueRunId("prefix");
    const proc = spawnLiveChild();
    let wakes = 0;
    const { ctx, waits } = createCtx(() => {
      wakes += 1;
      if (wakes === 2) writeMarker(runId, "0 -\n");
    });

    const terminal = await awaitSupervisedRun(ctx, {
      kind,
      runId,
      pid: proc.pid,
      name: "converge",
    });

    expect(waits).toEqual(["converge:0", "converge:1"]);
    expect(terminal.exitCode).toBe(0);
  });

  test("a marker already on disk returns without waiting", async () => {
    const runId = uniqueRunId("already");
    writeMarker(runId, "3 -\n");
    const { ctx, waits } = createCtx();

    const terminal = await awaitSupervisedRun(ctx, {
      kind,
      runId,
      pid: process.pid,
      name: "ship",
    });

    expect(waits).toEqual([]);
    expect(terminal.exitCode).toBe(3);
  });
});
