import { waitWords, type WaitRecorder } from "./wait";

/** A wait shorter than this is not recorded. */
export const SLOW_WAIT_MS = 1_000;

/** The most waits one process records; a loop over a busy lock stops there. */
export const MAX_SLOW_WAITS = 200;

/**
 * A wait worth recording began at `atMs` (wall, epoch ms), some time ago. The
 * returned function ends it, with its awake length.
 */
export type SlowWaitSink = (
  words: string,
  atMs: number,
) => (durationMs: number) => void;

/**
 * A recorder handing `sink` each wait that lasts `SLOW_WAIT_MS`, once it has.
 * Any number may be open at a time.
 */
export function createSlowWaits(sink: SlowWaitSink): WaitRecorder {
  let recorded = 0;
  return (on) => {
    let since: { wallMs: number; perfMs: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let close: ((durationMs: number) => void) | undefined;
    let ended = false;
    const open = (): void => {
      if (since === null || close !== undefined) return;
      if (recorded === MAX_SLOW_WAITS)
        console.error(
          `[wait-record] ${MAX_SLOW_WAITS} waits recorded; this process records no more`,
        );
      recorded++;
      close =
        recorded > MAX_SLOW_WAITS
          ? () => {}
          : sink(waitWords(on), since.wallMs);
    };
    return {
      blocked: () => {
        if (ended || since !== null) return;
        since = { wallMs: Date.now(), perfMs: performance.now() };
        timer = setTimeout(() => {
          // Outside the caller's stack, where `askWait` cannot catch it.
          try {
            open();
          } catch (err) {
            ended = true;
            console.error("[wait-record] a wait was not recorded:", err);
          }
        }, SLOW_WAIT_MS);
        // A wait must not keep a finished process alive.
        timer.unref();
      },
      promoted: () => {},
      end: () => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        if (since === null) return;
        const durationMs = performance.now() - since.perfMs;
        // The timer is late when the event loop was busy.
        if (durationMs >= SLOW_WAIT_MS) open();
        close?.(durationMs);
      },
    };
  };
}
