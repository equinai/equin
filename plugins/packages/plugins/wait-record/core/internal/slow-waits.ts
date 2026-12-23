import { createSlowSpans, type SlowSpanSink } from "./slow-spans";
import { waitWords, type WaitRecorder } from "./wait";

/** A wait shorter than this is not recorded. */
export const SLOW_WAIT_MS = 1_000;

/** The most waits one process records; a loop over a busy lock stops there. */
export const MAX_SLOW_WAITS = 200;

/** A recorder handing `sink` each wait that lasts `SLOW_WAIT_MS`, once it has. */
export function createSlowWaits(sink: SlowSpanSink): WaitRecorder {
  const spans = createSlowSpans(sink, {
    minMs: SLOW_WAIT_MS,
    max: MAX_SLOW_WAITS,
    what: "wait",
  });
  return (on) => {
    const span = spans(() => waitWords(on));
    return { blocked: span.begin, promoted: () => {}, end: span.end };
  };
}
