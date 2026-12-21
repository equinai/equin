import { createKeyedCoalescer } from "@plugins/packages/plugins/coalesce/core";
import { GhUnreachableError } from "@plugins/integrations/plugins/github-cli/core";
import {
  sleptBetween,
  type SleepStamp,
} from "@plugins/packages/plugins/sleep-clock/plugins/stamp/core";

/** What the ledger runs and tells: injected, so a test drives it with fakes. */
export interface OwedWorkDeps {
  /** The coalescer's name (its slow-op label). */
  name: string;
  /** The work, in words, for the log line: `catching up equinai/equin`. */
  what(repo: string): string;
  /** One attempt of the work for `repo`. Throws on failure. */
  run(repo: string): Promise<void>;
  /** The machine's sleep clock now; `null` where the platform cannot read it. */
  sleepStamp(): SleepStamp | null;
  /**
   * Why the work must wait for the next wake signal now, or `null` when it may
   * run: asked before an attempt is started (a held signal starts none), again
   * as it runs, and again when one fails — a failure met while held is the
   * hold's doing, logged, never reported.
   */
  held(): string | null;
  /** A failure no sleep explains: the loud path. */
  report(repo: string, err: unknown): void;
  /**
   * A failure a sleep explains (retried at once), or GitHub not reached
   * (owed until the next signal): a line, not a report.
   */
  log(line: string): void;
}

export interface OwedWork {
  /** `repo` owes the work: run it now. */
  owe(repo: string): void;
  /** `repo` no longer owes it, whatever an attempt under way answers. */
  settle(repo: string): void;
  /** Run every attempt still owed (the machine woke). */
  retryOwed(): void;
  /** The forwarders stopped: nothing is owed any more. */
  forgetAll(): void;
  /** The repos whose work has not succeeded since they last owed it. */
  owed(): string[];
  /** Resolves once `repo` has no attempt running or pending (tests). */
  idle(repo: string): Promise<void>;
}

/**
 * Work a forwarder owes GitHub, per repo, until one attempt succeeds: the
 * catch-up a connect owes (a run that ended, a release published while it was
 * not connected) and the ping a ready socket owes (`pingForwarderHook`). Until
 * one attempt succeeds the repo stays owed, and every later signal runs it
 * again — the next owe (a reconnect) and the next wake (`retryOwed`). Never a
 * timer.
 *
 * Which failures are reported is decided by the attempt itself, not by the
 * error's text or by when it surfaced: an attempt the machine SLEPT through
 * (its sleep clock moved between the attempt's start and its failure) was cut
 * by the sleep — a request the machine began in a 2-second dark wake that hung
 * or that GitHub dropped during the nap after it (`connection reset by peer`,
 * or our own 30 s bound expiring at the next wake). It says nothing about
 * GitHub or the request, so it is run again at once, on the machine now
 * awake, and logged. An attempt that never reached GitHub
 * (`GhUnreachableError`: DNS, connect, network unreachable — a laptop whose
 * Wi-Fi is not back yet at the wake, report-1797323411-58wxhu) is no fault
 * either: it stays owed, is logged, and runs again on the next signal (a
 * reconnect, the next wake) — never on a timer, and never reported. Any other
 * failure — one GitHub answered, one an awake machine met, or one where the
 * sleep clock cannot be read — is reported, and stays owed.
 *
 * Work that cannot hold while the machine is in a DARK wake (`held`: a hook
 * made or checked there is lost to the sleep the wake ends in, seconds later)
 * is not attempted then: it stays owed for the next wake signal, which for
 * that work includes the dark wake turning full. A held signal starts no
 * attempt at all, and the hold is logged once per repo until an attempt of it
 * runs: a Mac on a nearly empty battery dark-wakes every ~8 s for minutes
 * (2026-12-21, 101 dark wakes in 20 min), and each wake moves the sleep clock
 * — before, every one ran each owed repo's attempt only for it to find the
 * hold, 111 runs and log lines per 5 min (report-1797885300-7lf0fs). A failure
 * met as the machine turned dark (the graphics-off step of a sleep entry) is
 * logged, not reported.
 *
 * One attempt per repo at a time (a keyed coalescer): an owe or wake landing
 * mid-attempt folds into one more attempt after it.
 */
export function createOwedWork(deps: OwedWorkDeps): OwedWork {
  /** repo → the generation of its latest owe; an attempt clears only its own. */
  const owed = new Map<string, number>();
  let generation = 0;
  /** Repos whose current hold is logged; cleared when an attempt of theirs runs. */
  const holdLogged = new Set<string>();

  function noteHeld(repo: string, holding: string): void {
    if (holdLogged.has(repo)) return;
    holdLogged.add(repo);
    deps.log(`${deps.what(repo)} waits for the next wake: ${holding}`);
  }

  /** Start an attempt for each repo — none while held: they stay owed. */
  function start(repos: readonly string[]): void {
    if (repos.length === 0) return;
    const holding = deps.held();
    if (holding !== null) {
      for (const repo of repos) noteHeld(repo, holding);
      return;
    }
    for (const repo of repos) attempts.trigger(repo);
  }

  const attempts = createKeyedCoalescer<string>({
    name: deps.name,
    run: attempt,
  });

  async function attempt(repo: string): Promise<void> {
    const owedAt = owed.get(repo);
    if (owedAt === undefined) return;
    const holding = deps.held();
    // Asked again: the machine may have turned dark since it was started.
    if (holding !== null) return noteHeld(repo, holding);
    holdLogged.delete(repo);
    const from = deps.sleepStamp();
    try {
      await deps.run(repo);
    } catch (err) {
      // Settled or forgotten meanwhile: nothing to pay off.
      if (!owed.has(repo)) return;
      const heldNow = deps.held();
      if (heldNow !== null) {
        deps.log(
          `${deps.what(repo)} failed as ${heldNow} (${errorText(err)}); owed until the next wake`,
        );
        return;
      }
      const slept = sleptBetween(from, deps.sleepStamp());
      if (slept !== null && slept >= 1) {
        deps.log(
          `${deps.what(repo)} was cut by a ${Math.round(slept / 1000)} s machine sleep (${errorText(err)}); running it again`,
        );
        attempts.trigger(repo);
        return;
      }
      if (err instanceof GhUnreachableError) {
        deps.log(
          `${deps.what(repo)} could not reach GitHub (${err.detail}); owed until the next reconnect or wake`,
        );
        return;
      }
      deps.report(repo, err);
      return;
    }
    // An owe after this attempt began is owed on its own: for a catch-up, the
    // listing this one read may predate what that disconnect missed.
    if (owed.get(repo) === owedAt) owed.delete(repo);
  }

  return {
    owe(repo) {
      generation += 1;
      owed.set(repo, generation);
      start([repo]);
    },
    settle(repo) {
      owed.delete(repo);
      holdLogged.delete(repo);
    },
    retryOwed() {
      start([...owed.keys()]);
    },
    forgetAll() {
      owed.clear();
      holdLogged.clear();
    },
    owed: () => [...owed.keys()],
    idle: (repo) => attempts.idle(repo),
  };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
