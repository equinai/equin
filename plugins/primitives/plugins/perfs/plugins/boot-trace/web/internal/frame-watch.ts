import {
  createFrameWatch,
  FRAME_WATCH_BEAT_MS,
  type FramelessStretch,
  type FrameWatch,
} from "../../core";

/**
 * Whether the browser drew frames between the route's content commit and the
 * first contentful paint: one `requestAnimationFrame` per frame, from that
 * commit until the paint is in. No performance entry says it: a visible page
 * the browser draws no frame for has a late paint and nothing else recorded.
 *
 * Beside it a timer asks the thread to answer, for as long as the watch lasts
 * (tens of ms on a normal load): whether the thread was free is an absence only
 * a clock can see, and the browser's own record is not proof of it — no Long
 * Tasks API in Safari and Firefox, and a Chrome that reported none through an
 * 11 s freeze (report-1797989879-tsh42p).
 */
let watch: FrameWatch | null = null;

/** A page that never gets a contentful paint stops asking after this long. */
const MAX_WATCH_MS = 10 * 60 * 1000;

/**
 * Where the browser's own record of the page's first content paint stands:
 * stamped once that frame is on screen (`subscribeBootTrace` tells when it
 * lands). `untimed`: this browser keeps none.
 */
export function firstPaintRecord(): "recorded" | "awaited" | "untimed" {
  const timed =
    typeof PerformanceObserver !== "undefined" &&
    (PerformanceObserver.supportedEntryTypes?.includes("paint") ?? false);
  if (!timed) return "untimed";
  return performance.getEntriesByName("first-contentful-paint").length > 0
    ? "recorded"
    : "awaited";
}

/** Start watching, at the content commit. Once per page; nothing to watch once painted. */
export function watchFramesUntilPaint(contentMs: number): void {
  // Untimed paint: nothing would end the watch.
  if (watch !== null || firstPaintRecord() !== "awaited") return;
  const w = createFrameWatch(contentMs);
  watch = w;
  let on = true;
  const stopIfDone = (now: number) => {
    if (firstPaintRecord() === "awaited" && now - contentMs <= MAX_WATCH_MS)
      return;
    on = false;
    clearInterval(beats);
    w.end(now);
  };
  const beats = setInterval(() => {
    const now = performance.now();
    w.beat(now);
    stopIfDone(now);
  }, FRAME_WATCH_BEAT_MS);
  const onFrame = () => {
    if (!on) return;
    const now = performance.now();
    w.frame(now);
    stopIfDone(now);
    if (on) requestAnimationFrame(onFrame);
  };
  requestAnimationFrame(onFrame);
}

/**
 * The longest stretch with no frame drawn between the route's content commit
 * and the first contentful paint, inside `[fromMs, untilMs]` (`performance.now()`
 * clock).
 * Null when it was not watched: no content commit yet, painted before it, or
 * a browser that does not time paint.
 */
export function readFramelessStretch(
  fromMs: number,
  untilMs: number,
): FramelessStretch | null {
  return watch?.longest(fromMs, untilMs) ?? null;
}
