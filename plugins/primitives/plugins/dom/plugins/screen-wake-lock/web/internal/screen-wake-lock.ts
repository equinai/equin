// ── Keep the screen awake while something runs ──────────────────────────────
//
// An OS puts the display to sleep (and then the machine) after a spell with no
// input, whatever the page is doing: audio played through Web Audio keeps
// nothing awake. The Screen Wake Lock API asks it not to — but only while the
// page is visible: the browser releases the lock itself whenever the page is
// hidden, so a holder must ask again each time it is shown. This module owns
// that dance once.
//
// `navigator.wakeLock` is absent in an insecure context and on older browsers:
// there the hold keeps nothing awake, which is all the browser allows. A
// request the browser refuses (NotAllowedError — battery saver, a permissions
// policy, the page hidden between the check and the request) is the browser's
// answer, not a bug: the hold waits for the next time the page is shown.

import { useEffect } from "react";

/** The part of a document this module reads; injectable for tests. */
export interface WakeLockHost {
  readonly wakeLock: WakeLock | undefined;
  readonly document: Pick<
    Document,
    "visibilityState" | "addEventListener" | "removeEventListener"
  >;
}

function browserHost(): WakeLockHost {
  return {
    // `in` keeps the read honest where lib.dom says it is always there.
    wakeLock: "wakeLock" in navigator ? navigator.wakeLock : undefined,
    document,
  };
}

function isRefusal(err: unknown): boolean {
  return err instanceof DOMException && err.name === "NotAllowedError";
}

/**
 * Keeps the screen awake from now until the returned release is called —
 * re-acquired each time the page is shown again. Call the release once.
 */
export function holdScreenAwake(
  host: WakeLockHost = browserHost(),
): () => void {
  const { wakeLock, document: doc } = host;
  if (wakeLock === undefined) return () => {};

  let released = false;
  let sentinel: WakeLockSentinel | null = null;
  let requesting = false;

  const acquire = () => {
    if (released || requesting || doc.visibilityState !== "visible") return;
    if (sentinel !== null && !sentinel.released) return;
    requesting = true;
    wakeLock.request("screen").then(
      (lock) => {
        requesting = false;
        if (released) {
          void lock.release();
          return;
        }
        sentinel = lock;
      },
      (err: unknown) => {
        requesting = false;
        if (!isRefusal(err)) throw err;
      },
    );
  };

  doc.addEventListener("visibilitychange", acquire);
  acquire();

  return () => {
    if (released) return;
    released = true;
    doc.removeEventListener("visibilitychange", acquire);
    if (sentinel !== null && !sentinel.released) void sentinel.release();
    sentinel = null;
  };
}

/** Keeps the screen awake while `active` (see holdScreenAwake). */
export function useScreenWakeLock(active: boolean): void {
  useEffect(() => (active ? holdScreenAwake() : undefined), [active]);
}
