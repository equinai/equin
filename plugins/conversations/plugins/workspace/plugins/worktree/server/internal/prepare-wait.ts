import {
  NonRetryableError,
  type JobCtx,
} from "@plugins/infra/plugins/jobs/server";
import {
  runEnded,
  type RunEndedPayload,
  type SupervisedRunRow,
} from "@plugins/infra/plugins/jobs/plugins/supervised-job/server";
import type {
  CheckoutInstall,
  CheckoutState,
} from "@plugins/infra/plugins/worktree/server";
import {
  checkoutProgress,
  type CheckoutProgressPayload,
} from "./tables-checkout-progress";
import {
  SUPERVISED_EXIT_SCHEMA_NOT_READY,
  SUPERVISED_EXIT_SUPERSEDED,
  SUPERVISED_EXIT_TEMPFAIL,
} from "@plugins/infra/plugins/jobs/plugins/supervised-job/core";
import {
  awakeBetween,
  unstampedInstant,
  type ClockStamp,
} from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";

/**
 * How long one suspension waits for a prepare run's `supervisedRun.ended`
 * before looking again. The event is only a wake-up (the checkout on disk is
 * the authority), so a lost one costs this much, never the spawn — short,
 * because a launch is waiting on it.
 */
export const PREPARE_WAIT_MS = 30_000;

/**
 * The exits of a prepare run that are back-pressure, not a failed checkout:
 * the child's database refused its connection because it was full
 * (EX_TEMPFAIL), or was not set up for the child's code (a deploy in flight,
 * or — when a backend main is leaving spawned it just before the switch —
 * code main has moved past). The spawn waits each out and requests again
 * (`prepareWorktree`), failing loudly on its own once
 * {@link MAX_TEMPFAIL_REQUESTS} are spent. The same list is the job's
 * `verdictExits`, so the job never dead-letters a run its one consumer
 * re-requests — they read one fact (report-1796065404-z3pzmd: a run spawned by
 * main's outgoing backend 1 s before the switch dead-lettered as "failed"
 * while the spawn re-requested it and launched its agent 18 s later).
 *
 * A run started from a superseded main slot (exit 80) the job itself starts
 * again (supervised-job's `SUPERSEDED_RESPAWNS`), so the waiter first waits
 * for that re-run ({@link SUPERSEDED_WAITS}) rather than requesting a second
 * one. Listed for the run whose re-runs were spent, which the waiter then
 * re-requests like any back-pressure.
 */
export const PREPARE_BACKPRESSURE_EXITS: readonly number[] = [
  SUPERVISED_EXIT_TEMPFAIL,
  SUPERVISED_EXIT_SCHEMA_NOT_READY,
  SUPERVISED_EXIT_SUPERSEDED,
];

/**
 * How many waits (each up to {@link PREPARE_WAIT_MS}) the spawn gives the
 * job's own re-run of a superseded run (exit 80) before it requests one
 * itself: ~3 min, past the job's 75 s of pauses between re-runs and their
 * boots. The re-run is the newest run of the lock, so it is the request's.
 */
export const SUPERSEDED_WAITS = 6;

/** How many prepare runs one spawn requests before it gives up. */
export const MAX_PREPARE_REQUESTS = 3;

/**
 * How many times one spawn re-requests a run that exited EX_TEMPFAIL — the
 * child's database connection was refused because the database was full
 * (pgbouncer's `max_client_conn`). Such a run is back-pressure, not a failed
 * checkout, so it does not count against `MAX_PREPARE_REQUESTS`: on 2026-10-28
 * three requests burned out inside one 15-second storm and the task's launch
 * was lost with them. Its own budget, spread by {@link tempfailBackoffMs}
 * (~12 min in all), outlasts a storm; a database still full after that is
 * something else, and fails loudly.
 */
export const MAX_TEMPFAIL_REQUESTS = 8;

/**
 * The durable pause before the `n`-th (0-based) re-request after an EX_TEMPFAIL
 * run: 15 s doubling, capped at 2 min. A pure function of `n`, so a replay
 * pauses the same sequence.
 */
export function tempfailBackoffMs(n: number): number {
  return Math.min(120_000, 15_000 * 2 ** n);
}

/**
 * How long, in AWAKE time since it was made, a request may go without a run of
 * its own appearing before it counts as lost and is made again.
 * `worktree.prepare` is an `instant` job that claims in milliseconds, so a
 * request still unclaimed after that was absorbed — its claim lost to a run
 * that was already ending — or is stuck behind a wedged queue; either way
 * asking again is the way forward, and it counts against
 * `MAX_PREPARE_REQUESTS`.
 *
 * Awake, not a count of wakes: each wait's timeout is wall time, so a Mac
 * napping through a launch spent one wake per nap with the queue asleep too,
 * and four naps re-requested a run nothing had had the chance to claim
 * (three such rounds lost the launch). Judged from a stamp the request's
 * memoized step stores, so a replay judges the same request by the same
 * instant (`sleep-clock/stamp`).
 */
export const PENDING_REQUEST_AWAKE_MS = 120_000;

/** What the loop reads and does — bound to the real job in `worktree-workspace.ts`. */
export interface PrepareDeps {
  /** Where the checkout stands on disk (`checkoutState`): the authority. */
  checkoutState(): Promise<CheckoutState>;
  /** The newest `worktree.prepare` run for this attempt (`latestSupervisedRun`). */
  latestRun(): Promise<SupervisedRunRow | null>;
  /** Ask for a prepare run (`worktreePrepareJob.enqueue`). */
  request(): Promise<void>;
  /** The prepare job's supervised-run kind id, which `runEnded` filters on. */
  readonly kindId: string;
  /**
   * The checkout's files are on disk (`checkoutState` reads `complete`): the
   * agent process may start in it while the child still installs it. Called
   * at most once per walk of the loop, before it returns — again on a replay,
   * so it must be idempotent.
   */
  filesReady(): Promise<void>;
  /**
   * Where the checkout's install stands (`checkoutInstall`): `installing`
   * while a run holds its install gate — the guard of every tool call waits
   * on it — `installed` with its stamp, else `not-installed`.
   */
  installState(): Promise<CheckoutInstall>;
  /** Both clocks, now (`clockStampNow`): what a request's age is judged on. */
  now(): ClockStamp;
}

/**
 * A request, as its memoized step stores it: the run that was newest when it
 * was made (`null`: none — a run other than that one is the request's), and
 * when it was made. `at` is absent from a step memoized before it existed.
 */
interface PrepareRequest {
  after: string | null;
  at?: ClockStamp;
}

/**
 * Make the attempt's checkout exist, locked and installed — by waiting,
 * durably, on the supervised `worktree.prepare` child that makes it, never by
 * doing any of it here.
 *
 * Observe before waiting (`release`'s `awaitRelease` shape): each pass reads
 * the newest run and the checkout, and only then suspends.
 *
 * Two moments, one loop. The checkout's FILES come first: once
 * `checkoutState` reads `complete` (a claimed spare switched, a cold add's
 * tree written — the child discards only an `unfinished` one, so a complete
 * one stays) `deps.filesReady()` is called, and the agent starts in it while
 * the child goes on installing. Then it is USABLE once a run holds its
 * install gate (`installState` reads `installing`: the child holds it from
 * before it announces the files until its install settled, and every tool
 * call's guard waits on it): the loop returns, and the spawn sends the first
 * prompt. The run's own end (install, fsmonitor, index refresh) is not waited
 * for then — a run that fails after that point dead-letters on its own, and
 * the agent's guard, finding no install, says so on every call (a spare's or
 * a resume's too: `ensureDeps` removes the older stamp before it re-installs,
 * so a failed re-install leaves none). Each wait is on the attempt's
 * `checkoutProgress` (its files written under the gate, or its run ended).
 *
 * - Files written, install gated → done. Before that:
 * - A run is open → wait for it to move (its files and gate, or its end) —
 *   nothing here requests a second run of the same checkout while one runs.
 * - A run THIS spawn requested exited 0 and the checkout is complete → done:
 *   that child made (or found), locked and installed it.
 * - Otherwise a run is needed — a resume too, whose checkout already exists:
 *   the child's `setupWorktree` takes its `existing` path (re-lock, non-frozen
 *   install). Never in process: `./equin install` run from here is a child of
 *   the BACKEND, and a restart signals the backend's whole process group —
 *   the install died with every deploy that overlapped it, and the spawn
 *   recorded a launch failure for what the next attempt then did fine
 *   (2026-11-04 21:09Z: a new launch's checkout was complete and installed
 *   by its child, then re-installed here and killed). Our last request's run
 *   exited EX_TEMPFAIL (the database refused its connection, full) → pause
 *   durably and request again, from its own budget (`MAX_TEMPFAIL_REQUESTS`).
 *   Our last request's run ended any other way → request again, up to
 *   `MAX_PREPARE_REQUESTS`, then a `NonRetryableError` carrying that run's
 *   recorded error (the spawn records it and dead-letters). Our request has
 *   no run yet → wait for one.
 *
 * Replay-safe, which is the point: the spawn's run id is keyed per
 * conversation, so a graphile retry or a resume re-walks this loop from the
 * top. Each request is its own memoized step (`prepare:request:<n>`, whose value
 * is the run that was newest when it was made) walked in order, so a replay re-reads the requests it
 * already made instead of making them again, and the retry ladder lives HERE —
 * a thrown failure would make graphile replay the same memoized request
 * forever. A wait name a replay reaches in a different state is already
 * resolved and just costs a re-look.
 */
export async function prepareWorktree(
  ctx: Pick<JobCtx, "step" | "waitFor" | "sleep">,
  attemptId: string,
  deps: PrepareDeps,
): Promise<void> {
  // Our latest request, as the run that was newest when it was made (`null`:
  // none): a run other than that one is the request's. By identity, not by
  // clock — the run's start is the database's time, the request the backend's.
  let request: { after: string | null; at: ClockStamp } | null = null;
  // Each request is its own memoized step. A step memoized before requests
  // were stamped counts as already past its budget (a stamp at the epoch with
  // no sleep reading is judged on the wall clock): every walk reads it back,
  // so a "now" would never age, and the old counter would have re-asked by now.
  const ask = async (name: string, after: string | null) => {
    const made: PrepareRequest = await ctx.step(name, async () => {
      await deps.request();
      return { after, at: deps.now() };
    });
    return { after: made.after, at: made.at ?? unstampedInstant(0) };
  };
  let requests = 0;
  let tempfails = 0;
  let supersededWaits = 0;
  let filesReady = false;
  for (let i = 0; ; i++) {
    const run = await deps.latestRun();
    // Read after the run, so a run that ended in between is never taken for
    // one whose files are still being written.
    const state = await deps.checkoutState();
    const install =
      state === "complete" ? await deps.installState() : "not-installed";
    if (!filesReady && state === "complete") {
      await deps.filesReady();
      filesReady = true;
    }
    // Usable once the files are written and a run holds their install gate
    // (`installing`): every tool call's guard waits on it, so the prompt
    // goes now and nothing can outrun the install (dep-store, install) or
    // need what follows it (fsmonitor, index refresh). A stamp alone
    // (`installed`) is not enough while a run may still come or run: a
    // claimed spare and a resume carry an older one, which their run
    // re-installs under the gate — so `installed` counts only once a run of
    // ours ended 0 (below). Missing the gate's window (a re-install of a
    // few hundred ms) costs the wait for that run's end, as before.
    if (state === "complete" && install === "installing") return; // What this pass saw, read again once a wait is armed: the run it read
    // having ended (or another one being newest), or the files it found
    // missing being there, is what the wait is for — and an event for it
    // that fired before the wait was armed reaches nobody. The spawn starts
    // its agent between the two reads above and the wait (`filesReady`,
    // ~1.5 s), and a spare's run often ends right there: before this
    // recheck, those launches waited out PREPARE_WAIT_MS (2026-11-20).
    const seen = {
      runId: run?.id ?? null,
      open: run?.open === true,
      filesReady,
      install,
    };
    const moved = async (): Promise<boolean> => {
      const now = await deps.latestRun();
      if ((now?.id ?? null) !== seen.runId) return true;
      if ((now?.open === true) !== seen.open) return true;
      if ((await deps.checkoutState()) !== "complete") return false;
      return !seen.filesReady || (await deps.installState()) !== seen.install;
    };
    if (run?.open) {
      // Its files and its install gate are announced by `checkoutProgress`,
      // its end too (`onEnded`) — the only moves this loop waits for.
      await waitProgress(ctx, attemptId, i, moved);
      continue;
    }
    const ours = request !== null && run !== null && run.id !== request.after;
    if (ours && run.exitCode === 0 && state === "complete") return;
    if (
      request !== null &&
      !ours &&
      awakeBetween(request.at, deps.now()).awakeMs < PENDING_REQUEST_AWAKE_MS
    ) {
      // Requested, not claimed yet: wait for the attempt's checkout to move —
      // its run writing the files, gating the install or ending (a claim
      // lost to a run that was ending: that run is this attempt's, and its
      // end says so). A timeout is a re-look.
      await waitProgress(ctx, attemptId, i, moved);
      continue;
    }
    if (
      ours &&
      run.exitCode === SUPERVISED_EXIT_SUPERSEDED &&
      supersededWaits < SUPERSEDED_WAITS
    ) {
      // Started from a main slot main had moved past: the job starts it
      // again itself, on the backend main serves now. Wait for that run —
      // a request of our own would be a second run of the same checkout.
      supersededWaits++;
      await (filesReady
        ? wait(ctx, deps.kindId, null, i, moved)
        : waitProgress(ctx, attemptId, i, moved));
      continue;
    }
    if (
      ours &&
      run.exitCode !== null &&
      PREPARE_BACKPRESSURE_EXITS.includes(run.exitCode)
    ) {
      // Back-pressure, not a failed checkout: the child could not get a
      // database connection, or its database was not set up for its code yet
      // (a deploy that outlasted the child's own wait). Wait it out and ask
      // again, without spending a request — losing the launch to a full
      // pooler or a slow deploy is what this exists for.
      if (tempfails >= MAX_TEMPFAIL_REQUESTS) {
        throw new NonRetryableError(
          run.exitCode === SUPERVISED_EXIT_SCHEMA_NOT_READY
            ? `The checkout of ${attemptId} could not start: its last ${String(tempfails + 1)} runs ` +
                `(last ${run.id}) found the database not set up for their code, over ` +
                `~${String(Math.round(totalTempfailBackoffMs() / 60_000))} min of waits beyond each run's own. ` +
                "The serving backend has not booted the checkout's code — see the deploy."
            : `The checkout of ${attemptId} could not start: its last ${String(tempfails + 1)} runs ` +
                `(last ${run.id}) were refused a database connection because the database was full ` +
                `(EX_TEMPFAIL), over ~${String(Math.round(totalTempfailBackoffMs() / 60_000))} min. ` +
                "Something is holding the pooler's connections — see pgbouncer's log.",
        );
      }
      await ctx.sleep(tempfailBackoffMs(tempfails));
      request = await ask(`prepare:retry:${String(tempfails)}`, run.id);
      tempfails++;
      continue;
    }
    if (requests >= MAX_PREPARE_REQUESTS) {
      throw new NonRetryableError(
        `The checkout of ${attemptId} was requested ${requests} times and is still not complete. ` +
          (run === null
            ? "No worktree.prepare run ever claimed it — check Debug → Queue."
            : `Last run ${run.id} ${run.exitCode === -1 ? "was killed (no exit marker)" : `exited ${String(run.exitCode)}`}: ` +
              `${run.errorMessage ?? "killed or crashed before recording an error — see its transcript in the runs directory"}`),
      );
    }
    request = await ask(`prepare:request:${requests}`, run?.id ?? null);
    requests++;
  }
}

function totalTempfailBackoffMs(): number {
  let total = 0;
  for (let n = 0; n < MAX_TEMPFAIL_REQUESTS; n++) total += tempfailBackoffMs(n);
  return total;
}

async function wait(
  ctx: Pick<JobCtx, "waitFor">,
  kindId: string,
  runId: string | null,
  i: number,
  recheck: () => Promise<boolean>,
): Promise<void> {
  // The payload is discarded: a wake-up, never the answer. A timeout and an
  // event are the same instruction — go and look.
  await ctx.waitFor<RunEndedPayload>(runEnded, {
    where: runId === null ? { kindId } : { kindId, runId },
    timeoutMs: PREPARE_WAIT_MS,
    name: `prepare:wait:${i}`,
    settled: { recheck },
  });
}

/**
 * Wait for the attempt's checkout to move — its files written, or its run
 * ended (`checkoutProgress`). A wake-up only, like `runEnded`: the next pass
 * reads the disk and the run row. Its own names (`prepare:files:<i>`), so a
 * replay never meets a `runEnded` wait under the same name.
 */
async function waitProgress(
  ctx: Pick<JobCtx, "waitFor">,
  attemptId: string,
  i: number,
  recheck: () => Promise<boolean>,
): Promise<void> {
  await ctx.waitFor<CheckoutProgressPayload>(checkoutProgress, {
    where: { attemptId },
    timeoutMs: PREPARE_WAIT_MS,
    name: `prepare:files:${i}`,
    settled: { recheck },
  });
}
