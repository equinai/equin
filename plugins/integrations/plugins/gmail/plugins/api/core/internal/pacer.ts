import { createRateWindow } from "@plugins/integrations/plugins/billing/core";
import { continuousNow } from "@plugins/packages/plugins/sleep-clock/plugins/history/core";
import { GMAIL_USER_UNITS_PER_MINUTE } from "./quota";

/**
 * Who is waiting, highest first. Each tier has its own admission rule over
 * the one 60 s window:
 * - `foreground`: a read or write a person waits on (a window being filled,
 *   an archive). Admitted while the whole window has room.
 * - `background`: upkeep nobody waits on but that keeps what is shown
 *   correct (a change sync step, a re-list). Admitted only while no
 *   foreground call waits, and while its OWN charges stay within
 *   `backgroundShare` of the window (and the whole window has room).
 * - `speculative`: work that may be wasted (body prefetch). Admitted only
 *   while nothing above it waits, and only while the WHOLE window — every
 *   tier's charges — stays within `speculativeShare`: it spends what is idle.
 *
 * Why no tier starves the one above it:
 * - A lower tier is admitted only while every higher queue is empty (a head
 *   that does not fit holds every tier below it).
 * - Foreground: background charges never exceed `backgroundShare` and
 *   speculative ones `speculativeShare`, so foreground always finds
 *   `1 - backgroundShare - speculativeShare` of the window no lower tier can
 *   hold.
 * - Background: speculative charges never count against its share, so
 *   prefetch never delays a sync step — only a full window can, and
 *   speculative charges are at most `speculativeShare` of it. (Before this
 *   tier, prefetch shared the background FIFO and share, and a 2-unit sync
 *   step waited 53 s behind it: task-1795743099-v6pv5z.)
 * - Speculative waits as long as the tiers above keep the window busy: it is
 *   the work meant to yield.
 */
export type GmailPriority = "foreground" | "background" | "speculative";

/** The priorities, highest first: the order the pacer admits queued calls in. */
const PRIORITIES: readonly GmailPriority[] = [
  "foreground",
  "background",
  "speculative",
];

/**
 * The clock the pacer waits on; a test hands it a fake one. Monotonic: a
 * wall clock stepped back (NTP, a manual change) would leave charges in the
 * "future" and stall admission for the size of the jump. And running while
 * the machine sleeps, as Google's minute does: on `performance.now`, which
 * pauses, charges Google had long forgotten held calls back for a minute of
 * AWAKE time after every sleep (main, 2026-12-27 08:05 UTC: two waits of 60 s
 * awake took 49 min of a Mac waking for seconds at a time). A timer set
 * across a sleep fires on wake.
 */
export type PacerClock = {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

const systemClock: PacerClock = {
  now: continuousNow,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type QuotaPacerOptions = {
  /** Units admitted per rolling 60 s. Default: Gmail's per-user budget. */
  unitsPerMinute?: number;
  /** The part of the window background calls' own charges may fill (0–1]. Default 0.5. */
  backgroundShare?: number;
  /**
   * The part of the window under which a speculative call is admitted,
   * counting every tier's charges (0–1]. Default half of `backgroundShare`.
   */
  speculativeShare?: number;
  clock?: PacerClock;
  /**
   * The account's rate meters (`gmail.user-rate`, its day's busiest minute on
   * Debug → Subscriptions & quotas, and the project's), told what the window
   * held. Absent in a probe script or a test.
   */
  meter?: PacerMeter;
};

/**
 * What a pacer tells its rate meters: each admitted charge with the units
 * the window holds after it, and — when a call has to wait for this minute —
 * the units it asked of the window, its own included (above the limit: the
 * minute was full, so calls waited).
 */
export type PacerMeter = {
  charged(units: number, windowUnits: number): void;
  held(demandUnits: number): void;
};

export type QuotaPacerStats = {
  /** Units admitted in the last 60 s. */
  windowUnits: number;
  /** Units admitted since the pacer was made (what a probe reports). */
  spentUnits: number;
  queued: Record<GmailPriority, number>;
  /** While Google asked us to back off: how long until admission resumes. */
  pausedForMs: number | null;
};

/**
 * Who spent the window: every charge in the last 60 s of one caller at one
 * priority, summed. The caller is what `acquire`'s `by` named (the transport
 * passes the runtime profiler's entry label: `mail.threads`,
 * `mail-cache:sync`, …), `null` for a charge that named none.
 */
export type QuotaSpender = {
  by: string | null;
  priority: GmailPriority;
  units: number;
  calls: number;
  /** How long ago its oldest charge in the window was admitted (ms). */
  oldestMs: number;
};

/**
 * A wait on a spent minute, described by who spent it — read as the call
 * QUEUES: a wait is filed as it ends, once the oldest charges have aged out
 * of the window and the waiter's own charge is in it, so the window read
 * then would name the wrong spenders.
 * - `variant` (the slow-op aggregate's split, bounded): the priority that
 *   spent the most units — `foreground` (people's own reads: the fix is
 *   what they read), `background` / `speculative` (upkeep or prefetch: the
 *   fix is the pacer's shares).
 * - `subject` (the trace's detail): every spender, the most units first.
 */
export function describeQuotaSpenders(
  spenders: readonly QuotaSpender[],
): { variant: string; subject: string } | undefined {
  const top = spenders[0];
  if (top === undefined) return undefined;
  const byPriority = new Map<GmailPriority, number>();
  for (const s of spenders) {
    byPriority.set(s.priority, (byPriority.get(s.priority) ?? 0) + s.units);
  }
  const [most] = [...byPriority.entries()].sort((a, b) => b[1] - a[1])[0]!;
  return {
    variant: `minute spent by ${most}`,
    subject: spenders
      .map(
        (s) =>
          `${s.by ?? "(no entry)"} · ${s.priority} · ${s.units} units in ${s.calls} calls`,
      )
      .join("; "),
  };
}

/** What held a queued call as it queued: this pacer's minute, or Google's rate refusal. */
export type PacerWaitReason = "budget" | "paused";

export type QuotaPacer = {
  /**
   * Resolves once `units` fit in the window for `priority`, and charges them.
   * Charge before the call: Google counts a call it refuses too. Rejects with
   * the signal's reason when `signal` aborts while waiting.
   */
  acquire(
    units: number,
    opts: {
      priority: GmailPriority;
      signal?: AbortSignal;
      /**
       * Called only when the call has to wait — never for one admitted at
       * once — and its return called once the wait ends (admitted or
       * aborted). The transport meters the wait through it, so a request
       * held by the account's budget names the budget instead of booking the
       * wait as its own time. `why` is what held it as it queued: `budget`
       * (this pacer's minute is spent) or `paused` (Google refused a call for
       * rate — usually another process spending the same account's budget,
       * which this pacer cannot see).
       */
      /** `until`: when it should be admitted, in epoch ms (an estimate). */
      onQueued?: (why: PacerWaitReason, until?: number) => () => void;
      /**
       * Who takes the units, for `spenders()`: a wait on a spent minute is
       * attributed to what spent it, never only to who waited. Before this,
       * naming the spender of a person's 42 s Inbox wait took a trace dig
       * (report-1795741309-f9e293, 2026-12-02 16:30 UTC).
       */
      by?: string;
    },
  ): Promise<void>;
  /**
   * Admit nothing for `ms`. Called when Google refuses a call for rate (429,
   * 403 rateLimitExceeded): the budget is per user, so every caller backs off,
   * not only the one that was refused. A later, shorter pause never shortens
   * an earlier one.
   */
  pause(ms: number): void;
  /** The most units one `priority` call may ask for: its share of the window. */
  capacity(priority: GmailPriority): number;
  stats(): QuotaPacerStats;
  /** The window's charges by caller and priority, the most units first. */
  spenders(): QuotaSpender[];
};

const WINDOW_MS = 60_000;

type Waiter = {
  units: number;
  by: string | null;
  resolve: () => void;
  reject: (reason: unknown) => void;
  detach: () => void;
};

/**
 * One account's Gmail quota pacer: a sliding 60 s window of admitted units —
 * exactly Gmail's "units per user per minute", whatever window Google keeps —
 * with one FIFO queue per priority (`GmailPriority`, highest first) and a
 * shared pause.
 *
 * Make ONE per account per process and pass it to every client of that
 * account: two pacers over one account would each spend the whole budget.
 * Waits are timers set for the instant room opens (the oldest charge leaving
 * the window, or a pause ending), never a polling tick.
 */
export function createQuotaPacer(opts: QuotaPacerOptions = {}): QuotaPacer {
  const limit = opts.unitsPerMinute ?? GMAIL_USER_UNITS_PER_MINUTE;
  const share = opts.backgroundShare ?? 0.5;
  const clock = opts.clock ?? systemClock;
  if (!(limit > 0)) throw new Error(`unitsPerMinute must be > 0, got ${limit}`);
  if (!(share > 0 && share <= 1)) {
    throw new Error(`backgroundShare must be in (0, 1], got ${share}`);
  }
  const speculative = opts.speculativeShare ?? share / 2;
  if (!(speculative > 0 && speculative <= 1)) {
    throw new Error(`speculativeShare must be in (0, 1], got ${speculative}`);
  }
  const capOf = (p: GmailPriority) =>
    p === "foreground"
      ? limit
      : p === "background"
        ? limit * share
        : limit * speculative;

  /** The one 60 s window (billing's shared primitive), each charge tagged with its tier and caller. */
  const slide = createRateWindow<{
    priority: GmailPriority;
    by: string | null;
  }>({ windowSeconds: WINDOW_MS / 1000 });
  let spentUnits = 0;
  let pausedUntil = 0;
  const queues: Record<GmailPriority, Waiter[]> = {
    foreground: [],
    background: [],
    speculative: [],
  };
  const anyQueued = () => PRIORITIES.some((p) => queues[p].length > 0);
  let timer: { handle: unknown; at: number } | null = null;

  function charge(
    now: number,
    units: number,
    priority: GmailPriority,
    by: string | null,
  ) {
    const windowUnits = slide.add(now, units, { priority, by });
    spentUnits += units;
    opts.meter?.charged(units, windowUnits);
  }

  const ownBackground = (t: { priority: GmailPriority }) =>
    t.priority === "background";

  /** When `priority`'s head of `units` is admissible: now, or the instant room opens. */
  function admissibleAt(
    priority: GmailPriority,
    units: number,
    now: number,
  ): number {
    switch (priority) {
      case "foreground":
        return slide.roomAt(now, units, limit);
      case "background":
        return Math.max(
          slide.roomAt(now, units, capOf("background"), ownBackground),
          slide.roomAt(now, units, limit),
        );
      case "speculative":
        return slide.roomAt(now, units, capOf("speculative"));
    }
  }

  /**
   * When a queued `waiter` should be admitted, as things stand: the room for
   * its units plus every unit queued ahead of it (its own tier's earlier
   * waiters and every higher tier's) — an estimate, since a higher-priority
   * call arriving later goes first. Undefined when what is ahead could never
   * fit its tier's window at once (no single instant to name).
   */
  function expectedAt(
    priority: GmailPriority,
    waiter: Waiter,
    now: number,
  ): number | undefined {
    let units = 0;
    for (const p of PRIORITIES) {
      for (const w of queues[p]) {
        units += w.units;
        if (w === waiter) break;
      }
      if (p === priority) break;
    }
    if (units > capOf(priority)) return undefined;
    return admissibleAt(priority, units, now);
  }

  function arm(at: number) {
    if (timer && timer.at <= at) return;
    if (timer) clock.clearTimeout(timer.handle);
    const handle = clock.setTimeout(
      () => {
        timer = null;
        pump();
      },
      Math.max(0, at - clock.now()),
    );
    timer = { handle, at };
  }

  function pump() {
    const now = clock.now();
    if (now < pausedUntil) {
      if (anyQueued()) arm(pausedUntil);
      return;
    }
    for (;;) {
      // Strictly by priority: a head that does not fit holds every tier
      // below it too, so a lower tier never takes the room it waits for.
      const priority = PRIORITIES.find((p) => queues[p].length > 0);
      if (priority === undefined) return;
      const head = queues[priority][0]!;
      const at = admissibleAt(priority, head.units, now);
      if (at > now) {
        arm(at);
        return;
      }
      queues[priority].shift();
      head.detach();
      charge(now, head.units, priority, head.by);
      head.resolve();
    }
  }

  return {
    acquire(units, { priority, signal, onQueued, by }) {
      if (!(Number.isInteger(units) && units > 0)) {
        throw new Error(
          `quota pacer: units must be a positive integer, got ${units}`,
        );
      }
      const cap = capOf(priority);
      if (units > cap) {
        throw new Error(
          `quota pacer: a ${priority} call of ${units} units can never fit in its ${cap}-unit window; split it`,
        );
      }
      signal?.throwIfAborted();
      return new Promise<void>((resolve, reject) => {
        let settled = false;
        let endWait: (() => void) | null = null;
        const settle = () => {
          settled = true;
          endWait?.();
          endWait = null;
        };
        const onAbort = () => {
          const q = queues[priority];
          const i = q.indexOf(waiter);
          if (i >= 0) q.splice(i, 1);
          settle();
          reject(signal!.reason);
          // The head may have been the one blocking the next caller.
          pump();
        };
        const waiter: Waiter = {
          units,
          by: by ?? null,
          resolve: () => {
            settle();
            resolve();
          },
          reject,
          detach: () => signal?.removeEventListener("abort", onAbort),
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        queues[priority].push(waiter);
        pump();
        // Still queued after the pump: it waits for room. Held by this
        // minute (not a pause): what it asked of the window is the meter's.
        if (!settled && clock.now() >= pausedUntil)
          opts.meter?.held(slide.total(clock.now()) + units);
        if (!settled && onQueued) {
          const now = clock.now();
          // The pacer's clock has its own origin (it is not the wall clock): `until` is
          // said in epoch ms, what a reader counts down against.
          const epoch = (at: number | undefined) =>
            at === undefined ? undefined : Date.now() + (at - now);
          endWait =
            now < pausedUntil
              ? onQueued("paused", epoch(pausedUntil))
              : onQueued("budget", epoch(expectedAt(priority, waiter, now)));
        }
      });
    },
    pause(ms) {
      const until = clock.now() + ms;
      if (until <= pausedUntil) return;
      pausedUntil = until;
      if (anyQueued()) arm(pausedUntil);
    },
    capacity: capOf,
    stats() {
      const now = clock.now();
      return {
        windowUnits: slide.total(now),
        spentUnits,
        queued: {
          foreground: queues.foreground.length,
          background: queues.background.length,
          speculative: queues.speculative.length,
        },
        pausedForMs: now < pausedUntil ? pausedUntil - now : null,
      };
    },
    spenders() {
      const now = clock.now();
      const by = new Map<string, QuotaSpender>();
      for (const c of slide.charges(now)) {
        const { priority, by: caller } = c.tag;
        const key = `${priority}\0${caller ?? ""}`;
        const s = by.get(key);
        if (s) {
          s.units += c.units;
          s.calls += 1;
        } else {
          // Charges are in admission order: the first seen is the oldest.
          by.set(key, {
            by: caller,
            priority,
            units: c.units,
            calls: 1,
            oldestMs: now - c.at,
          });
        }
      }
      return [...by.values()].sort((a, b) => b.units - a.units);
    },
  };
}
