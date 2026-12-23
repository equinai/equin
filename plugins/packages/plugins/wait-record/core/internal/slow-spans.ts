/**
 * A span worth reporting began at `atMs` (wall, epoch ms), some time ago. The
 * returned function ends it, with its awake length.
 */
export type SlowSpanSink = (
  words: string,
  atMs: number,
) => (durationMs: number) => void;

/** One stretch of time. Neither method throws. */
export interface SlowSpan {
  begin(): void;
  /** Idempotent; a span never begun may end too. */
  end(): void;
}

/**
 * Hands `sink` each span that lasts `minMs`, once it has, and at most `max` of
 * them. Any number may be open at a time.
 */
export function createSlowSpans(
  sink: SlowSpanSink,
  { minMs, max, what }: { minMs: number; max: number; what: string },
): (words: () => string) => SlowSpan {
  let reported = 0;
  return (words) => {
    let since: { wallMs: number; perfMs: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let close: ((durationMs: number) => void) | undefined;
    let ended = false;
    const open = (): void => {
      if (since === null || close !== undefined) return;
      if (reported === max)
        console.error(
          `[wait-record] ${max} ${what}s recorded; this process records no more`,
        );
      reported++;
      close = reported > max ? () => {} : sink(words(), since.wallMs);
    };
    return {
      begin: () => {
        if (ended || since !== null) return;
        since = { wallMs: Date.now(), perfMs: performance.now() };
        timer = setTimeout(() => {
          // Outside the caller's stack, where it cannot be caught.
          try {
            open();
          } catch (err) {
            ended = true;
            console.error(`[wait-record] a ${what} was not recorded:`, err);
          }
        }, minMs);
        // It must not keep a finished process alive.
        timer.unref();
      },
      end: () => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        if (since === null) return;
        const durationMs = performance.now() - since.perfMs;
        // The timer is late when the event loop was busy.
        if (durationMs >= minMs) open();
        close?.(durationMs);
      },
    };
  };
}
