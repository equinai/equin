import {
  asPerfMs,
  clockOffset,
  perfNow,
  perfToEpoch,
  type PerfMs,
} from "@plugins/primitives/plugins/perfs/plugins/page-clock/core";
import { coveredMs, pushBounded, type Interval } from "./intervals";
import { createStallRecord } from "./stall-record";

// The page's pauses on the wall clock (epoch ms), recorded from module load:
//
// - HIDDEN: from a `visibilitychange` to hidden (or a Page Lifecycle `freeze`)
//   until the page is visible (or `resume`d) again. A background tab's timers,
//   frames and network callbacks are throttled, so the time a span spent in
//   one measures the browser, not the system.
// - STALLED: a long animation frame of at least `STALL_MIN_MS` — a main thread
//   frozen that long is reported on its own by `reports/main-thread-stall`
//   (its `SLOW_OP_MIN_MS`, which must agree with this), so a span that merely
//   sat behind it is not slow itself.
// - SILENT: this thread ran nothing for `SILENCE_MIN_MS` or more while it
//   believed itself visible. No browser event says so: WebKit suspends a page
//   before telling it that it is hidden, and it learns that only on waking.
//   Only a beat can see an absence, so one runs at 1 Hz while visible. A
//   silence counts as STALLED, never as hidden, even when the page wakes out
//   of view: a busy loop the user switched away from looks the same, and a
//   consumer that drops hidden samples would drop that real freeze.
//
// Rings are bounded (`RING_CAP` each): a consumer asks about a span that just
// ended, never about one older than a few hundred pauses.

/** Agrees with main-thread-stall's `STALL.SLOW_OP_MIN_MS`. */
export const STALL_MIN_MS = 1000;
/** main-thread-stall's `STALL.REPORT_MIN_MS`: its watchdog judges the same silence. */
export const SILENCE_MIN_MS = 5000;
const BEAT_MS = 1000;
const RING_CAP = 100;
// The Long Animation Frames API (Chrome 123+); the Long Tasks API where it is
// missing. Neither ⇒ only silences (below) are seen.
const LOAF = "long-animation-frame";
const LONGTASK = "longtask";

const hidden: Interval[] = [];
/** Stretches in which this thread ran nothing while visible. */
const silences: Interval[] = [];
const stallRecord = createStallRecord({ minMs: STALL_MIN_MS, cap: RING_CAP });
/** Whether this page can observe long frames at all (else there is no entry to wait for). */
let stallsObservable = false;
/** Start of the hidden stretch in progress, or null while visible. */
let hiddenSince: number | null = null;

/** Whether the beat is mounted (`runBeats`): it runs from then on, while visible. */
let beating = false;
/** When this thread last proved it was running, on both clocks; null when not beating or hidden. */
let lastBeat: { at: number; perf: PerfMs } | null = null;
let beatTimer: ReturnType<typeof setInterval> | null = null;

function beginHidden(): void {
  if (hiddenSince !== null) return;
  beat(); // Suspended until now, and told only on waking: that was a silence.
  hiddenSince = Date.now();
  stopBeats();
}

function endHidden(): void {
  if (hiddenSince === null) return;
  pushBounded(hidden, { startMs: hiddenSince, endMs: Date.now() }, RING_CAP);
  hiddenSince = null;
  startBeats();
}

function startBeats(): void {
  if (!beating || hiddenSince !== null) return;
  lastBeat = { at: Date.now(), perf: perfNow() };
  beatTimer ??= setInterval(beat, BEAT_MS);
}

function stopBeats(): void {
  lastBeat = null;
  if (beatTimer !== null) clearInterval(beatTimer);
  beatTimer = null;
}

/** Beat while the page is visible, until the returned stop (mounted once per page). */
export function runBeats(): () => void {
  beating = true;
  startBeats();
  return () => {
    beating = false;
    stopBeats();
  };
}

/** This thread is running: close the silence before now, if there was one. */
function beat(): void {
  if (lastBeat === null) return;
  const at = Date.now();
  const perf = perfNow();
  // On the awake clock: a device sleep is no stall, and the consumers that
  // place a span against the machine's sleeps take it off themselves.
  const silentMs = perf - lastBeat.perf;
  if (silentMs >= SILENCE_MIN_MS)
    pushBounded(silences, { startMs: at - silentMs, endMs: at }, RING_CAP);
  lastBeat = { at, perf };
}

function observeStalls(): void {
  if (typeof PerformanceObserver === "undefined") return;
  const supported = PerformanceObserver.supportedEntryTypes;
  const type = supported.includes(LOAF)
    ? LOAF
    : supported.includes(LONGTASK)
      ? LONGTASK
      : null;
  if (type === null) return;
  stallsObservable = true;
  new PerformanceObserver((list) => {
    // Entry times are on the performance clock: place them on the wall clock
    // from the same instant read on both clocks, now — the entry is delivered
    // just after its frame, so no sleep can sit between the two.
    const offset = clockOffset();
    // Every entry, short ones included: a later frame's arrival is what
    // proves the record complete up to it (`stallsKnownThrough`).
    for (const e of list.getEntries())
      stallRecord.noteFrame(
        perfToEpoch(asPerfMs(e.startTime), offset),
        e.duration,
      );
  }).observe({ type, buffered: true });
}

if (typeof document !== "undefined") {
  // A page loaded in the background has been hidden since it started.
  if (document.visibilityState === "hidden")
    hiddenSince = performance.timeOrigin;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") beginHidden();
    else endHidden();
  });
  document.addEventListener("freeze", beginHidden);
  document.addEventListener("resume", () => {
    if (document.visibilityState !== "hidden") endHidden();
  });
  observeStalls();
}

/** How the page was paused during one span of wall-clock time. */
export interface PagePauses {
  /**
   * ms of the span the page was hidden or frozen (union; a stretch still in
   * progress counts from its start to the span's end). That time measures the
   * browser's throttling, not the system, so a consumer takes it off.
   */
  hiddenMs: number;
  /**
   * ms of the span the main thread spent in stalls ≥ `STALL_MIN_MS`, or silent
   * for ≥ `SILENCE_MIN_MS`, outside the hidden time (union) — disjoint from `hiddenMs`, so the two add up to
   * the span's whole paused time.
   */
  stalledMs: number;
}

/**
 * Resolves once the stall record holds every long frame that ended by `endMs`
 * (epoch ms): ask `pausesDuring` about a span ending there only after it. A
 * long frame's entry reaches the page in a task of its own, after the frame,
 * and late on a page still busy from it — asked before, a stall the span sat
 * behind reads as 0 and is charged to the span (stall-record.ts says what that
 * cost). Immediate where long frames cannot be observed (no entry will come).
 */
export function stallsKnownThrough(endMs: number): Promise<void> {
  return stallsObservable ? stallRecord.knownThrough(endMs) : Promise.resolve();
}

/**
 * The page's pauses inside `[startMs, endMs]` (epoch ms). `hiddenMs` is known
 * at once; `stalledMs` is complete once `stallsKnownThrough(endMs)` resolved.
 */
export function pausesDuring(startMs: number, endMs: number): PagePauses {
  // Asked right after a silence, before the overdue beat ran.
  beat();
  const hiddenNow: Interval[] =
    hiddenSince === null
      ? hidden
      : [...hidden, { startMs: hiddenSince, endMs }];
  const hiddenMs = coveredMs(hiddenNow, startMs, endMs);
  return {
    hiddenMs,
    stalledMs:
      coveredMs(
        [...hiddenNow, ...stallRecord.stalls, ...silences],
        startMs,
        endMs,
      ) - hiddenMs,
  };
}
