import {
  installPaintedFrames,
  type PaintedFrames,
} from "@plugins/primitives/plugins/dom/plugins/after-layout/core";
import { hasLayoutEngine } from "@plugins/primitives/plugins/dom/plugins/box-presence/web";

/**
 * The page's painted-frame watch, installed when this module evaluates — no
 * install step to forget. after-layout.ts imports this module, so it
 * evaluates BEFORE after-layout's delivery watch replaces `ResizeObserver`
 * again: the watch's own observer is the browser's, outside the after-layout
 * phase. Null without a layout engine (jsdom: no rendering step).
 */
const installed: PaintedFrames | null =
  hasLayoutEngine() && typeof globalThis.ResizeObserver === "function"
    ? installPaintedFrames(globalThis)
    : null;

/**
 * Hand `onFrame` every painted frame from the next rendering step on, until
 * the returned stop: `measure` reads the frame inside its rendering step
 * after the step's last `ResizeObserver` callback (after-layout's writes
 * included), `onFrame` gets that value in a task after the paint. `measure`
 * may run several times a step, so it only reads; `onFrame` reads nothing
 * (the page then may hold a layout never painted). See core's
 * `installPaintedFrames`.
 *
 * Under jsdom (no rendering step) each animation frame measures and hands
 * the value over at once.
 */
export function watchPaintedFrames<T>(
  measure: () => T,
  onFrame: (painted: T) => void,
): () => void {
  if (installed !== null) return installed.watch(measure, onFrame);
  let live = true;
  let frame = requestAnimationFrame(function tick() {
    onFrame(measure());
    if (live) frame = requestAnimationFrame(tick);
  });
  return () => {
    live = false;
    cancelAnimationFrame(frame);
  };
}
