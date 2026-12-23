/** An interval on the page's own clock (`performance.now()` ms). */
interface Stretch {
  startMs: number;
  endMs: number;
}

/** A stretch in which the browser drew no frame. */
export interface FramelessStretch extends Stretch {
  /**
   * When the page's thread did not answer inside it: running code, or not
   * run at all (suspended, starved). In the rest the beat saw nothing hold it;
   * tasks too short to tell from timer jitter go unseen.
   */
  threadHeld: readonly Stretch[];
}

/** How often the watch asks the thread to answer. */
export const FRAME_WATCH_BEAT_MS = 100;
/** An answer this late is the thread held (a long task's bar), less is jitter. */
const HELD_MIN_MS = 50;

export interface FrameWatch {
  /** A frame was drawn at `atMs`. */
  frame(atMs: number): void;
  /** The thread answered at `atMs` (every `FRAME_WATCH_BEAT_MS` when free). */
  beat(atMs: number): void;
  /** The watch stopped at `atMs`: what was open is closed there. */
  end(atMs: number): void;
  /**
   * The longest stretch without a frame inside `[fromMs, untilMs]`, the one
   * still open included. Null when nothing of it was watched.
   */
  longest(fromMs: number, untilMs: number): FramelessStretch | null;
}

function clip(s: Stretch, fromMs: number, untilMs: number): Stretch {
  return {
    startMs: Math.max(s.startMs, fromMs),
    endMs: Math.min(s.endMs, untilMs),
  };
}

const lengthOf = (s: Stretch) => s.endMs - s.startMs;

/** Watches frames and the thread from `startMs` on, told of each. PURE. */
export function createFrameWatch(startMs: number): FrameWatch {
  let lastFrame = startMs;
  let lastBeat = startMs;
  let ended = false;
  // Only stretches a reader could care about: a page drawing at 60 Hz keeps none.
  const frameless: Stretch[] = [];
  const held: Stretch[] = [];
  const heldUntil = (atMs: number): Stretch[] => {
    const late = { startMs: lastBeat + FRAME_WATCH_BEAT_MS, endMs: atMs };
    return lengthOf(late) >= HELD_MIN_MS ? [late] : [];
  };
  const beat = (atMs: number) => {
    held.push(...heldUntil(atMs));
    lastBeat = atMs;
  };
  const frame = (atMs: number) => {
    // A frame callback is the thread answering, too.
    beat(atMs);
    if (atMs - lastFrame >= HELD_MIN_MS)
      frameless.push({ startMs: lastFrame, endMs: atMs });
    lastFrame = atMs;
  };
  return {
    beat,
    frame,
    end(atMs) {
      frame(atMs);
      ended = true;
    },
    longest(fromMs, untilMs) {
      const open = ended ? [] : [{ startMs: lastFrame, endMs: untilMs }];
      const heldAll = ended ? held : [...held, ...heldUntil(untilMs)];
      // Cut first, then compared: what lies outside must not win.
      const [longest] = [...frameless, ...open]
        .map((s) => clip(s, fromMs, untilMs))
        .filter((s) => lengthOf(s) > 0)
        .sort((a, b) => lengthOf(b) - lengthOf(a));
      if (!longest) return null;
      return {
        ...longest,
        threadHeld: heldAll
          .map((s) => clip(s, longest.startMs, longest.endMs))
          .filter((s) => lengthOf(s) > 0),
      };
    },
  };
}
