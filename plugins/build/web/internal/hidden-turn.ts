// Hidden tabs update one at a time.
//
// A main restart serves a new build to every open tab at once, and every
// HIDDEN tab's policy says "reload now" (update-policy.ts). Before turns, each
// of them reloaded in the same second: on main, 2026-12-20 12:56 UTC, 13
// hidden tabs reloaded 5 s after the restart and subscribed ~2,100 reads in
// 12 s — three times the restart's own replay (~690 answers) — on the new
// backend and the one socket every tab of the origin shares. The visible tab
// the person was reading waited behind them: its live updates came 1.1–2 s
// late through the server and 1.3–2 s late on the socket, seven at once
// (report-1797771384-76cesp, report-1797377408-9o2qlj, …), at every restart
// that day (13–14 hidden reloads at 12:52, 12:54, 12:56, 13:07).
//
// A hidden tab's update is work nobody waits on, so it takes a TURN: one page
// per origin boots from an automatic hidden update at a time. A tab takes the
// turn under a Web Lock it holds until its page unloads (so check-and-take is
// atomic across tabs and processes), writes the turn's record, and reloads;
// the page it loads gives the turn back once its first live reads have
// answered (`releaseHiddenTurnWhenLive`). The next waiter,
// told by the record's removal (the storage event — no polling), takes it.
//
// Bound: a turn the loaded page never gives back (the tab was closed while it
// loaded, the new page crashed) is free again `HIDDEN_TURN_MAX_MS` after it
// was taken — a peer this tab does not control, so a bound, not the signal.
//
// A visible tab never waits for a turn: a person is on it. Nor does a
// `required` update: the old build already fails here.

import { z } from "zod";
import { clientLog } from "@plugins/primitives/plugins/log-channels/web";
import { defineStore } from "@plugins/primitives/plugins/dom/plugins/web-storage/web";
import { getTabId } from "@plugins/primitives/plugins/scope/plugins/tab-id/web";
import {
  locksRefused,
  webLocks,
} from "@plugins/primitives/plugins/dom/plugins/web-locks/core";
import {
  pendingMountSnapshot,
  subscribePendingMounts,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  getDeferredLoadState,
  subscribeDeferredLoadState,
} from "@plugins/framework/plugins/web-sdk/core";

/** How long a turn stands without its page giving it back. */
export const HIDDEN_TURN_MAX_MS = 30_000;

const TURN_LOCK = "equin.build.hidden-update-turn";
const TURN_ID = "turn";
/** The update policy's channel (`components/update-policy-root.tsx`). */
const LOG = "tab-update";

const turnStore = defineStore({
  owner: "build.hidden-update-turn",
  pageWide: {
    reason: "the origin's tabs take turns reloading into a newer build",
  },
  label: "Update turns of hidden tabs",
  area: "local",
  cap: "1 KB",
  ttl: HIDDEN_TURN_MAX_MS,
  whenFull: "refuse",
  schema: z.object({
    /** The tab (its id survives the reload) whose page holds the turn. */
    tab: z.string(),
    /** `Date.now()` when it was taken. */
    since: z.number(),
  }),
});

/**
 * Runs `fn` while no other tab of the origin runs it. Without Web Locks here
 * (iOS Lockdown Mode, some in-app webviews) or with them refused (site data
 * blocked), no tab can be coordinated with atomically: `fn` runs at once, and
 * the turn's record alone makes the other tabs wait.
 */
async function underTurnLock(
  signal: AbortSignal,
  fn: () => Promise<void>,
): Promise<void> {
  const here = webLocks();
  if (here.kind === "unsupported") return fn();
  try {
    await here.locks.request(TURN_LOCK, { signal }, fn);
  } catch (err) {
    if (!locksRefused(err)) throw err;
    await fn();
  }
}

/** How long the recorded turn still stands; 0 or less when none does. */
function turnLeftMs(): number {
  const read = turnStore.read(TURN_ID);
  return read.kind === "value"
    ? read.value.since + HIDDEN_TURN_MAX_MS - Date.now()
    : 0;
}

/** Resolves once no turn stands (none recorded, or its bound has passed), or rejects on abort. */
function turnFree(signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      clearTimeout(timer);
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = (): void => {
      done();
      reject(signal.reason);
    };
    const check = (): void => {
      if (signal.aborted) return;
      const read = turnStore.read(TURN_ID);
      const left = turnLeftMs();
      clearTimeout(timer);
      if (left <= 0) {
        // Never given back: its page's reads never all answered, or it is gone.
        if (read.kind === "value")
          clientLog(
            LOG,
            `the hidden-update turn of tab ${read.value.tab} lapsed after ${HIDDEN_TURN_MAX_MS} ms without being given back`,
          );
        done();
        resolve();
        return;
      }
      timer = setTimeout(check, left);
    };
    const unsubscribe = turnStore.subscribe(TURN_ID, check);
    signal.addEventListener("abort", onAbort);
    if (signal.aborted) onAbort();
    else check();
  });
}

/** Ends this page's hold of the turn lock, while it holds it. */
let endHold: (() => void) | null = null;

/**
 * Wait for the origin's hidden-update turn and take it: resolves once this
 * tab holds it (its record written), so the caller reloads now. Rejects if
 * aborted while waiting (the tab was shown, the update went away) — nothing
 * is taken then.
 *
 * The lock stays held until this page unloads (or the turn's bound passes,
 * or `giveBackHiddenTurn`): the next tab takes the lock only once this one is
 * gone, so it never reads the record before this tab's write has reached it
 * (localStorage crosses processes asynchronously).
 */
export async function takeHiddenTurn(signal: AbortSignal): Promise<void> {
  for (;;) {
    // Waited out OUTSIDE the lock: a waiting tab the browser freezes holds
    // up nobody. The lock only makes check-and-take atomic.
    await turnFree(signal);
    const taken = await new Promise<boolean>((resolve, reject) => {
      underTurnLock(signal, async () => {
        if (turnLeftMs() > 0) {
          resolve(false); // another tab took it first: wait again
          return;
        }
        // A refused write (storage unavailable) is announced by the store
        // itself; the turn is then not recorded, and the next tab does not
        // wait for it once this page is gone.
        turnStore.write(TURN_ID, { tab: getTabId(), since: Date.now() });
        await new Promise<void>((ended) => {
          const timer = setTimeout(end, HIDDEN_TURN_MAX_MS);
          function end(): void {
            clearTimeout(timer);
            removeEventListener("pagehide", end);
            if (endHold === end) endHold = null;
            ended();
          }
          endHold = end;
          addEventListener("pagehide", end);
          resolve(true);
        });
      }).then(undefined, reject);
    });
    if (taken) return;
  }
}

/** Give the turn back, if this tab's page holds it. */
function releaseTurn(): void {
  const read = turnStore.read(TURN_ID);
  if (read.kind === "value" && read.value.tab === getTabId())
    turnStore.remove(TURN_ID);
}

/**
 * Give back a turn this page took and will not use (its reload was called
 * off): the record goes, and the lock is let go.
 */
export function giveBackHiddenTurn(): void {
  releaseTurn();
  endHold?.();
}

/**
 * For a page loaded by a hidden update: give the turn back once its live
 * reads have first answered — the deferred plugin tier settled (its panes
 * and chrome mount their reads only then) and the pending-mount count back
 * at zero — so the next hidden tab boots after this one's reads, not on top
 * of them. Returns a stop that only stops watching: a page leaving before
 * its reads answered keeps the turn, which then lapses at its bound.
 */
export function releaseHiddenTurnWhenLive(): () => void {
  let watching = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    if (!watching) return;
    watching = false;
    clearTimeout(timer);
    unsubscribePending();
    unsubscribeDeferred();
  };
  const judge = (): void => {
    if (!watching) return;
    if (!getDeferredLoadState().deferredComplete) return;
    if (pendingMountSnapshot().pending !== 0) return;
    stop();
    releaseTurn();
  };
  // Judged a macrotask after each change, once every read of the commit it
  // caused has mounted and counted: zero then means nothing is waiting.
  const later = (): void => {
    clearTimeout(timer);
    timer = setTimeout(judge, 0);
  };
  const unsubscribePending = subscribePendingMounts(later);
  const unsubscribeDeferred = subscribeDeferredLoadState(later);
  later();
  return stop;
}

/** Tests only: forget the recorded turn. */
export function resetHiddenTurnForTest(): void {
  endHold?.();
  turnStore.remove(TURN_ID);
}
