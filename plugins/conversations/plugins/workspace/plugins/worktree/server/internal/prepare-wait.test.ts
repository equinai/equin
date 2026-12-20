import { clockStamp } from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";
import { describe, expect, test } from "bun:test";
import { isNonRetryableError } from "@plugins/infra/plugins/jobs/server";
import type { SupervisedRunRow } from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import type {
  CheckoutInstall,
  CheckoutState,
} from "@plugins/infra/plugins/worktree/server";
import {
  SUPERVISED_EXIT_SUPERSEDED,
  SUPERVISED_EXIT_TEMPFAIL,
} from "@plugins/infra/plugins/jobs/plugins/supervised-job/core";
import {
  MAX_PREPARE_REQUESTS,
  MAX_TEMPFAIL_REQUESTS,
  PENDING_REQUEST_AWAKE_MS,
  PREPARE_WAIT_MS,
  prepareWorktree,
  SUPERSEDED_WAITS,
  tempfailBackoffMs,
  type PrepareDeps,
} from "./prepare-wait";

/**
 * What one prepare child does when it runs: make the checkout, fail, or be
 * refused a database connection because the database is full (`tempfail`:
 * EX_TEMPFAIL, nothing recorded — the row is in the database that refused it).
 */
type Outcome =
  | "ok"
  | "tempfail"
  /** Started from a main slot main moved past (exit 80): the JOB starts it again. */
  | "superseded"
  /** Exit 80 with the job's re-runs spent: no run follows on its own. */
  | "superseded-spent"
  | { error: string };

/**
 * A fake world for the loop: the checkout on disk, the prepare runs, and the
 * durable ctx. Each wait is where time passes — a requested run is claimed,
 * an open run ends with the next scripted outcome.
 */
function world(opts: {
  state: CheckoutState;
  /**
   * The install's state at the start. Default: a complete checkout is
   * installed (a resume's), any other is not.
   */
  install?: CheckoutInstall;
  outcomes?: Outcome[];
  openRun?: boolean;
  /**
   * An "ok" run writes the checkout's files at one wake and ends at the next
   * (the install between), instead of both at once.
   */
  writesFirst?: boolean;
  /**
   * The open run ends while `filesReady` starts the agent — between the
   * loop's read of the run and its wait (a spare checkout's usual timing).
   */
  endsDuringFilesReady?: boolean;
  /**
   * An "ok" run writes the files, then takes the install gate at the next
   * wake (a cold add's files read complete before its gate is held).
   */
  gatesAfterWrite?: boolean;
  /** Requests are absorbed: no run ever claims one (a lost claim). */
  lostClaims?: boolean;
  /**
   * Each wait SUSPENDS, as the real job's does: once time has passed it
   * throws, and the caller walks the loop again from the top (`walk`) —
   * memoized steps and resolved waits read back, all in-memory state lost.
   */
  suspends?: boolean;
  /** How long the machine sleeps inside each wait that times out. */
  napPerTimeoutMs?: number;
}) {
  let state = opts.state;
  // An "ok" run gates the install as it writes the files (`installing`), and
  // leaves it `installed`; a failed one leaves an install it gated undone.
  let install: CheckoutInstall =
    opts.install ?? (state === "complete" ? "installed" : "not-installed");
  const outcomes = [...(opts.outcomes ?? [])];
  let run: (SupervisedRunRow & { outcome?: Outcome }) | null = null;
  let pendingRequest = false;
  let pendingRespawn = false;
  let nextId = 0;
  const log: string[] = [];
  const steps = new Map<string, unknown>();
  // Both clocks: a wait that times out spends PREPARE_WAIT_MS of wall time,
  // `napPerTimeoutMs` of it asleep.
  const clock = { wallMs: Date.parse("2026-11-21T23:38:47Z"), asleepMs: 0 };

  const startRun = (): void => {
    run = {
      id: `run-${nextId++}`,
      startedAt: new Date(),
      open: true,
      exitCode: null,
      errorMessage: null,
      cancelled: false,
    };
  };
  if (opts.openRun) startRun();

  let written = false;
  /** Time passing: the next thing that happens in the world, if anything. */
  const advance = (): boolean => {
    if (
      run?.open &&
      opts.writesFirst &&
      !written &&
      (outcomes[0] ?? "ok") === "ok"
    ) {
      written = true;
      state = "complete";
      if (!opts.gatesAfterWrite) install = "installing";
      log.push(`written:${run.id}`);
      return true;
    }
    if (run?.open && written && install !== "installing") {
      install = "installing";
      log.push(`gated:${run.id}`);
      return true;
    }
    if (run?.open) {
      written = false;
      const outcome = outcomes.shift() ?? "ok";
      if (outcome === "ok") {
        state = "complete";
        install = "installed";
        run = { ...run, open: false, exitCode: 0 };
      } else if (outcome === "tempfail") {
        if (install === "installing") install = "not-installed";
        run = { ...run, open: false, exitCode: SUPERVISED_EXIT_TEMPFAIL };
      } else if (outcome === "superseded" || outcome === "superseded-spent") {
        run = { ...run, open: false, exitCode: SUPERVISED_EXIT_SUPERSEDED };
        // The job's own re-run, on the backend main serves now.
        if (outcome === "superseded") pendingRespawn = true;
      } else {
        if (install === "installing") install = "not-installed";
        state = "unfinished";
        run = {
          ...run,
          open: false,
          exitCode: 1,
          errorMessage: outcome.error,
        };
      }
      log.push(`ended:${run.id}`);
      return true;
    }
    if (pendingRespawn) {
      pendingRespawn = false;
      startRun();
      log.push(`respawned:${run!.id}`);
      return true;
    }
    if (pendingRequest) {
      pendingRequest = false;
      startRun();
      log.push(`claimed:${run!.id}`);
      return true;
    }
    return false;
  };

  const deps: PrepareDeps = {
    kindId: "worktreeprepare",
    checkoutState: () => Promise.resolve(state),
    latestRun: () =>
      Promise.resolve(
        run === null
          ? null
          : {
              id: run.id,
              startedAt: run.startedAt,
              open: run.open,
              exitCode: run.exitCode,
              errorMessage: run.errorMessage,
              cancelled: run.cancelled,
            },
      ),
    request: () => {
      log.push("request");
      pendingRequest = !opts.lostClaims;
      return Promise.resolve();
    },
    installState: () => Promise.resolve(install),
    filesReady: () => {
      log.push("files-ready");
      if (opts.endsDuringFilesReady) advance();
      return Promise.resolve();
    },
    now: () =>
      clockStamp(clock.wallMs, { boot: "B", asleepMs: clock.asleepMs }),
  };

  const resolvedWaits = new Set<string>();
  const ctx = {
    step: async <R>(name: string, fn: () => Promise<R> | R): Promise<R> => {
      if (steps.has(name)) return steps.get(name) as R;
      const value = await fn();
      steps.set(name, value);
      return value;
    },
    // `ctx.waitFor`'s contract: once armed, the wait asks its recheck; what
    // happened before that is otherwise unheard. Then time passes — and a
    // wait woken by nothing that happened is its timeout.
    waitFor: async <T>(
      _event: unknown,
      waitOpts: {
        where?: Partial<T>;
        name?: string;
        settled: { recheck: () => Promise<boolean> } | { noRecheck: string };
      },
    ): Promise<T | null> => {
      if (opts.suspends && resolvedWaits.has(waitOpts.name ?? "")) return null;
      log.push(`wait:${JSON.stringify(waitOpts.where)}`);
      if ("recheck" in waitOpts.settled && (await waitOpts.settled.recheck())) {
        log.push("rechecked");
        return null;
      }
      if (!advance()) {
        log.push("timeout");
        clock.wallMs += PREPARE_WAIT_MS;
        clock.asleepMs += Math.min(opts.napPerTimeoutMs ?? 0, PREPARE_WAIT_MS);
      }
      if (opts.suspends) {
        resolvedWaits.add(waitOpts.name ?? "");
        log.push("suspended");
        throw SUSPENDED;
      }
      return null;
    },
    sleep: (ms: number): Promise<void> => {
      log.push(`sleep:${String(ms)}`);
      return Promise.resolve();
    },
  };
  return { deps, ctx, log, steps };
}

const SUSPENDED = new Error("suspended");

/** The spawn job over a suspending world: each suspend replays the loop from the top. */
async function walk(w: ReturnType<typeof world>): Promise<void> {
  for (;;) {
    try {
      await prepareWorktree(w.ctx, "att-1", w.deps);
      return;
    } catch (err) {
      if (err !== SUSPENDED) throw err;
    }
  }
}

describe("prepareWorktree", () => {
  test("replayed after each suspend, it is usable once the files are written and the install gated — not at the run's end", async () => {
    // 2026-12-20, conv-1797775349-864lgu on the first build of this change:
    // the replay after the wait did not know its request yet, took the open
    // run for someone else's and waited for its end (prompt at +68.7 s,
    // prepare-ended +68.4 s).
    const w = world({ state: "absent", writesFirst: true, suspends: true });
    await walk(w);
    expect(w.log).toEqual([
      "request",
      'wait:{"attemptId":"att-1"}',
      "claimed:run-0",
      "suspended",
      'wait:{"attemptId":"att-1"}',
      "written:run-0",
      "suspended",
      "files-ready",
    ]);
    expect(w.log).not.toContain("ended:run-0");
  });

  test("a complete, installed checkout (a resume) still gets a prepare run — nothing in process — and is usable once that run holds its gate", async () => {
    const w = world({ state: "complete", writesFirst: true });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log).toEqual([
      // The files are already there: the agent may start before any run.
      "files-ready",
      "request",
      'wait:{"attemptId":"att-1"}',
      "claimed:run-0",
      // Its older stamp is no answer: the run re-installs it under the gate.
      'wait:{"attemptId":"att-1"}',
      "written:run-0",
    ]);
    expect(w.log).not.toContain("ended:run-0");
  });

  test("a claimed spare reads complete with its own older stamp before its gate is held — not usable until it is", async () => {
    // Review of this change: the spare's stamp made the window between the
    // claim's lock and the gate read usable, and the frozen re-install ran
    // under the agent's first tool call.
    const w = world({
      state: "absent",
      writesFirst: true,
      gatesAfterWrite: true,
    });
    const installState = w.deps.installState;
    // The spare came installed: once its files are there, its stamp is.
    w.deps.installState = async () => {
      const i = await installState();
      return i === "not-installed" && w.log.includes("written:run-0")
        ? "installed"
        : i;
    };
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log.slice(-3)).toEqual([
      "files-ready",
      'wait:{"attemptId":"att-1"}',
      "gated:run-0",
    ]);
  });

  test("an absent checkout is requested once, waited on, then done", async () => {
    const w = world({ state: "absent" });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log).toEqual([
      "request",
      // Before its files: wait for the attempt's checkout to move.
      'wait:{"attemptId":"att-1"}',
      "claimed:run-0",
      'wait:{"attemptId":"att-1"}',
      "ended:run-0",
      "files-ready",
    ]);
  });

  test("the files written with their install gated are usable — the run's install and end are not waited for", async () => {
    // 2026-12-20, conv-1797771984-pjjmhv: the prompt waited 105 s past a
    // ready CLI for the run's dep-store, install and fsmonitor.
    const w = world({ state: "absent", writesFirst: true });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log).toEqual([
      "request",
      'wait:{"attemptId":"att-1"}',
      "claimed:run-0",
      'wait:{"attemptId":"att-1"}',
      "written:run-0",
      // The checkout reads complete under an open run holding its gate: the
      // agent starts, and the loop returns — the spawn sends the prompt.
      "files-ready",
    ]);
    expect(w.log).not.toContain("ended:run-0");
  });

  test("files written before their install is gated are not usable — waited on until the gate is held", async () => {
    const w = world({
      state: "absent",
      writesFirst: true,
      gatesAfterWrite: true,
    });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log).toEqual([
      "request",
      'wait:{"attemptId":"att-1"}',
      "claimed:run-0",
      'wait:{"attemptId":"att-1"}',
      "written:run-0",
      "files-ready",
      // No stamp, no gate: a tool call now would find nothing to wait on.
      'wait:{"attemptId":"att-1"}',
      "gated:run-0",
    ]);
    expect(w.log).not.toContain("timeout");
  });

  test("a run that ends while the agent starts is seen — never waited out to its timeout", async () => {
    // 2026-11-20: a quarter of spare launches waited exactly PREPARE_WAIT_MS
    // — the run's end was announced before the wait was armed.
    const w = world({
      state: "absent",
      writesFirst: true,
      gatesAfterWrite: true,
      endsDuringFilesReady: true,
    });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log.slice(-4)).toEqual([
      "files-ready",
      "gated:run-0",
      'wait:{"attemptId":"att-1"}',
      "rechecked",
    ]);
    expect(w.log).not.toContain("timeout");
  });

  test("files ready is called once per walk, however many passes see them", async () => {
    const w = world({
      state: "unfinished",
      writesFirst: true,
      outcomes: [{ error: "install" }, "ok"],
    });
    // A failed run leaves the written files complete (its install failed).
    const checkoutState = w.deps.checkoutState;
    w.deps.checkoutState = async () =>
      (await checkoutState()) === "unfinished" &&
      w.log.includes("written:run-0")
        ? "complete"
        : checkoutState();
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log.filter((l) => l === "files-ready")).toHaveLength(1);
    expect(w.log.filter((l) => l === "request")).toHaveLength(2);
    expect(w.log.at(-1)).toBe("files-ready");
  });

  test("an open run over an installed checkout is usable once it holds the gate — no second run is requested beside it", async () => {
    const w = world({ state: "complete", openRun: true, writesFirst: true });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log).toEqual([
      "files-ready",
      'wait:{"attemptId":"att-1"}',
      "written:run-0",
    ]);
  });

  test("an open run whose checkout is not installed nor gated is waited on — never raced", async () => {
    const w = world({
      state: "complete",
      install: "not-installed",
      openRun: true,
    });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log).toEqual([
      "files-ready",
      'wait:{"attemptId":"att-1"}',
      "ended:run-0",
      // Not ours: a run of its own is still asked for, and waited on.
      "request",
      'wait:{"attemptId":"att-1"}',
      "claimed:run-1",
      'wait:{"attemptId":"att-1"}',
      "ended:run-1",
    ]);
  });

  test("a run of ours that failed after the checkout was written is requested again, not taken as done", async () => {
    // The child's checkout completed but its install failed: the disk reads
    // complete, the run says it is not installed.
    const w = world({
      state: "complete",
      install: "not-installed",
      outcomes: [{ error: "install" }, "ok"],
    });
    // `world` marks a failed run's checkout unfinished; keep it complete here.
    const checkoutState = w.deps.checkoutState;
    w.deps.checkoutState = async () =>
      (await checkoutState()) === "unfinished" ? "complete" : checkoutState();
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log.filter((l) => l === "request")).toHaveLength(2);
    // Complete from the start: its files were ready before any run.
    expect(w.log[0]).toBe("files-ready");
    expect(w.log.at(-1)).toBe("ended:run-1");
  });

  test("a failed run is requested again; the last failure is non-retryable and names its error", async () => {
    const w = world({
      state: "absent",
      outcomes: [
        { error: "first" },
        { error: "second" },
        { error: "install failed" },
      ],
    });
    const err = await prepareWorktree(w.ctx, "att-1", w.deps).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isNonRetryableError(err)).toBe(true);
    expect((err as Error).message).toContain("install failed");
    expect(w.log.filter((l) => l === "request")).toHaveLength(
      MAX_PREPARE_REQUESTS,
    );
  });

  test("a failed run then a good one ends done", async () => {
    const w = world({
      state: "unfinished",
      outcomes: [{ error: "cut" }, "ok"],
    });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log.filter((l) => l === "request")).toHaveLength(2);
    expect(w.log.slice(-2)).toEqual(["ended:run-1", "files-ready"]);
  });

  test("a replay re-reads its memoized request instead of making it again", async () => {
    const w = world({ state: "absent" });
    // The first dispatch suspends at its first wait (the jobs plugin's suspend
    // signal leaves the handler); the replay walks the loop from the top with
    // the same step log.
    const suspend = new Error("suspend");
    const waitFor = w.ctx.waitFor;
    let suspended = false;
    const firstCtx = {
      step: w.ctx.step,
      sleep: w.ctx.sleep,
      waitFor: <T>(event: unknown, o: Parameters<typeof waitFor<T>>[1]) => {
        if (!suspended) {
          suspended = true;
          // Time passes while suspended: the request is claimed.
          void waitFor(event, o);
          return Promise.reject(suspend);
        }
        return waitFor(event, o);
      },
    };
    const thrown = await prepareWorktree(firstCtx, "att-1", w.deps).then(
      () => null,
      (e: unknown) => e,
    );
    expect(thrown).toBe(suspend);
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log.filter((l) => l === "request")).toHaveLength(1);
    expect(w.log.slice(-2)).toEqual(["ended:run-0", "files-ready"]);
  });

  test("a request no run claims is made again after its awake budget, and the last one fails loudly", async () => {
    const w = world({ state: "absent", lostClaims: true });
    const thrown = await prepareWorktree(w.ctx, "att-1", w.deps).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isNonRetryableError(thrown)).toBe(true);
    expect(w.log.filter((l) => l === "request")).toHaveLength(
      MAX_PREPARE_REQUESTS,
    );
    // Each request waited out its awake budget, one timeout at a time.
    const waitsPerRequest = PENDING_REQUEST_AWAKE_MS / PREPARE_WAIT_MS;
    expect(w.log.filter((l) => l === "timeout")).toHaveLength(
      MAX_PREPARE_REQUESTS * waitsPerRequest,
    );
  });

  test("a request memoized before requests were stamped is asked again at once — never aged from each replay's now", async () => {
    const w = world({ state: "absent", lostClaims: true });
    w.steps.set("prepare:request:0", { after: null });
    await prepareWorktree(w.ctx, "att-1", w.deps).then(
      () => null,
      (e: unknown) => e,
    );
    // Request 0 (memoized) is past its budget: request 1 is made before any wait.
    expect(w.log[0]).toBe("request");
    expect(w.log.filter((l) => l === "request")).toHaveLength(
      MAX_PREPARE_REQUESTS - 1,
    );
  });

  test("timeouts the machine slept through spend no request (report-1795305324-8wpwx2)", async () => {
    // Every wait's 30 s is 29.7 s asleep: forty of them are 12 s awake —
    // under the budget, so the one request is still waited on, never remade.
    const w = world({
      state: "absent",
      lostClaims: true,
      napPerTimeoutMs: PREPARE_WAIT_MS - 300,
    });
    let waits = 0;
    const waitFor = w.ctx.waitFor;
    const ctx = {
      ...w.ctx,
      waitFor: <T>(event: unknown, o: Parameters<typeof waitFor<T>>[1]) => {
        if (++waits > 40) return Promise.reject(new Error("enough"));
        return waitFor(event, o);
      },
    };
    await prepareWorktree(ctx, "att-1", w.deps).then(
      () => null,
      (e: unknown) => e,
    );
    expect(w.log.filter((l) => l === "request")).toHaveLength(1);
    expect(w.log.filter((l) => l === "timeout")).toHaveLength(40);
  });

  test("a run refused a database connection (EX_TEMPFAIL) is re-requested after a pause, without spending a request", async () => {
    const w = world({
      state: "absent",
      outcomes: ["tempfail", "tempfail", "ok"],
    });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log.filter((l) => l === "request")).toHaveLength(3);
    expect(w.log.filter((l) => l.startsWith("sleep:"))).toEqual([
      `sleep:${String(tempfailBackoffMs(0))}`,
      `sleep:${String(tempfailBackoffMs(1))}`,
    ]);
    expect(w.log.slice(-2)).toEqual(["ended:run-2", "files-ready"]);
  });

  test("a run started from a superseded main slot is waited on to the job's own re-run — no second request (report-1796597815-6echjp)", async () => {
    const w = world({ state: "absent", outcomes: ["superseded", "ok"] });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log.filter((l) => l === "request")).toHaveLength(1);
    expect(w.log.filter((l) => l.startsWith("sleep:"))).toEqual([]);
    expect(w.log).toContain("respawned:run-1");
    expect(w.log.slice(-2)).toEqual(["ended:run-1", "files-ready"]);
  });

  test("a superseded run whose re-runs the job spent is requested again after its waits, as back-pressure", async () => {
    const w = world({ state: "absent", outcomes: ["superseded-spent", "ok"] });
    await prepareWorktree(w.ctx, "att-1", w.deps);
    expect(w.log.filter((l) => l === "timeout")).toHaveLength(SUPERSEDED_WAITS);
    expect(w.log.filter((l) => l === "request")).toHaveLength(2);
    expect(w.log.filter((l) => l.startsWith("sleep:"))).toEqual([
      `sleep:${String(tempfailBackoffMs(0))}`,
    ]);
  });

  test("EX_TEMPFAIL runs do not count against the failure budget", async () => {
    // The 2026-10-28 shape: a launch storm refuses the first runs; real
    // failures afterwards still get their full MAX_PREPARE_REQUESTS.
    const w = world({
      state: "absent",
      outcomes: [
        "tempfail",
        "tempfail",
        { error: "a" },
        { error: "b" },
        { error: "install failed" },
      ],
    });
    const err = await prepareWorktree(w.ctx, "att-1", w.deps).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isNonRetryableError(err)).toBe(true);
    expect((err as Error).message).toContain("install failed");
    expect(w.log.filter((l) => l === "request")).toHaveLength(
      MAX_PREPARE_REQUESTS + 2,
    );
  });

  test("a database full for longer than the tempfail budget fails loudly, naming it", async () => {
    const w = world({
      state: "absent",
      outcomes: Array.from(
        { length: MAX_TEMPFAIL_REQUESTS + 1 },
        () => "tempfail",
      ),
    });
    const err = await prepareWorktree(w.ctx, "att-1", w.deps).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isNonRetryableError(err)).toBe(true);
    expect((err as Error).message).toContain("EX_TEMPFAIL");
    expect(w.log.filter((l) => l.startsWith("sleep:"))).toHaveLength(
      MAX_TEMPFAIL_REQUESTS,
    );
    expect(w.log.filter((l) => l === "request")).toHaveLength(
      MAX_TEMPFAIL_REQUESTS + 1,
    );
  });

  test("the tempfail pause doubles from 15 s and caps at 2 min", () => {
    expect([0, 1, 2, 3, 4, 7].map(tempfailBackoffMs)).toEqual([
      15_000, 30_000, 60_000, 120_000, 120_000, 120_000,
    ]);
  });
});
