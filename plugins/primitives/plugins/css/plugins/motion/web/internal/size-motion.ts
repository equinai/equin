import { useLayoutEffect, useRef, type RefObject } from "react";
import { useResizeObserver } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import {
  afterLayout,
  watchMutations,
  type AfterLayoutRead,
} from "@plugins/primitives/plugins/dom/plugins/after-layout/web";
import { DEFERRED_ATTR } from "@plugins/primitives/plugins/dom/plugins/in-view/core";
import { prefersReducedMotion } from "./reduced-motion";

/** How long a surface takes to reach its new size, and along what curve —
 *  the glide the hints stage and the sonata dock already move on. */
export const SIZE_MS = 240;
export const SIZE_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** A tween that lands catches up with the content only when a mutation
 *  inside the surface landed this recently past its own run (a commit and its
 *  layout are one frame apart; a window resize carries no mutation at all). */
const CONTENT_WINDOW_MS = 120;

/** What stands in for content: a loader, or a part deferred off screen. */
const STAND_IN = `[aria-busy="true"], [${DEFERRED_ATTR}]`;

interface Box {
  w: number;
  h: number;
  /** The corner radius as drawn — capped at half the shorter side, so a
   *  pill's `9999px` reads as the half-height it paints. */
  r: number;
  /** The box held a placeholder ({@link STAND_IN}: an `aria-busy` region —
   *  every `<Loading>` variant is one — or a deferred part): its size is the placeholder's guess, not
   *  the content's, so the content landing in it lands at once. */
  loading: boolean;
}

function measure(el: HTMLElement): Box {
  // offset* = the border box, immune to a running `scale` (an enter).
  // eslint-disable-next-line element-size/no-rounded-width-in-measure -- an animation's from/to box: it decides no layout, so nothing it reads moves with what it sets
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const r = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  const loading = el.matches(STAND_IN) || el.querySelector(STAND_IN) !== null;
  return { w, h, r: Math.min(r, w / 2, h / 2), loading };
}

const LAYOUT_PROPERTY =
  /^(width|height|min-?width|min-?height|max-?width|max-?height|margin.*|padding.*|flex.*|grid.*|inset|top|bottom|left|right)$/i;

/** Whether an animation inside the surface is moving its layout — a fold
 *  (`FoldMotion` tweens `max-height`), a row glide. Opacity, scale and
 *  colour don't change the surface's size. */
function animatesLayout(a: Animation): boolean {
  if (typeof CSSTransition !== "undefined" && a instanceof CSSTransition) {
    return LAYOUT_PROPERTY.test(a.transitionProperty);
  }
  const effect = a.effect;
  if (typeof KeyframeEffect === "undefined") return false;
  if (!(effect instanceof KeyframeEffect)) return false;
  return effect
    .getKeyframes()
    .some((frame) =>
      Object.keys(frame).some(
        (k) =>
          k !== "offset" &&
          k !== "computedOffset" &&
          k !== "easing" &&
          k !== "composite" &&
          LAYOUT_PROPERTY.test(k),
      ),
    );
}

interface Watch {
  el: HTMLElement | null;
  /** The last resting box, the next tween's start. */
  rest: Box | null;
  /** When the content last changed (a mutation inside the surface). */
  changedAt: number;
  /** The running tween — kept until its landing is measured after layout. */
  running: Animation | null;
  /** Stops the content watch (`watchMutations`). */
  stopMutations: (() => void) | null;
  /** The after-layout reads queued for this watch, by kind — at most one
   *  of each (a resting box, a tween's landing). */
  reads: Partial<Record<ReadKind, () => void>>;
}

type ReadKind = "rest" | "landing";

/** Queue `read` for this frame's after-layout phase as the watch's one read
 *  of `kind` (replacing a queued one), cancelled with the watch. */
function readAfterLayout(
  w: Watch,
  kind: ReadKind,
  el: HTMLElement,
  read: AfterLayoutRead,
): void {
  w.reads[kind]?.();
  w.reads[kind] = afterLayout(
    () => {
      delete w.reads[kind];
      return read();
    },
    () => el,
  );
}

function sameBox(a: Box, b: Box): boolean {
  return a.w === b.w && a.h === b.h && a.r === b.r;
}

function othersMoveLayout(w: Watch, el: HTMLElement): boolean {
  return el
    .getAnimations({ subtree: true })
    .some(
      (a) => a !== w.running && a.playState === "running" && animatesLayout(a),
    );
}

/** Whether a tween must clip the content meanwhile — read with the boxes. */
function showsOverflow(el: HTMLElement): boolean {
  return getComputedStyle(el).overflow === "visible";
}

/** Starts the tween: a write, run by the after-layout phase after every read
 *  of the frame, inside its commit — so a resize it causes above a running
 *  ResizeObserver delivery is answered there, never a "ResizeObserver loop". */
function tween(
  w: Watch,
  el: HTMLElement,
  from: Box,
  to: Box,
  clip: boolean,
): void {
  const start: Keyframe = {};
  const end: Keyframe = {};
  if (from.w !== to.w) {
    Object.assign(start, {
      width: `${from.w}px`,
      minWidth: "0px",
      maxWidth: "none",
    });
    Object.assign(end, {
      width: `${to.w}px`,
      minWidth: "0px",
      maxWidth: "none",
    });
  }
  if (from.h !== to.h) {
    Object.assign(start, {
      height: `${from.h}px`,
      minHeight: "0px",
      maxHeight: "none",
    });
    Object.assign(end, {
      height: `${to.h}px`,
      minHeight: "0px",
      maxHeight: "none",
    });
  }
  if (from.r !== to.r) {
    start.borderRadius = `${from.r}px`;
    end.borderRadius = `${to.r}px`;
  }
  // A box that shows its overflow would spill the content laid out at the
  // new size past the old one; one that already clips or scrolls keeps its
  // own overflow (and its scroll position).
  if (clip) {
    start.overflow = "clip";
    end.overflow = "clip";
  }
  const anim = el.animate([start, end], {
    duration: SIZE_MS,
    easing: SIZE_EASING,
  });
  w.running = anim;
  // The landing is measured after layout (the finish event runs before the
  // frame's style and layout): the tween counts as running until then, so
  // the size report of the box it lands on is not taken as a new rest.
  anim.onfinish = () => {
    // A stale finish (a tween already replaced) must not cancel the live
    // tween's queued landing.
    if (w.running !== anim) return;
    readAfterLayout(w, "landing", el, () => {
      if (w.running !== anim) return undefined;
      w.running = null;
      // A content change that landed mid-tween is caught up in a second one.
      const now = measure(el);
      const target = w.rest ?? now;
      w.rest = now;
      if (
        sameBox(target, now) ||
        target.loading ||
        performance.now() - w.changedAt >= SIZE_MS + CONTENT_WINDOW_MS
      )
        return undefined;
      const clip = showsOverflow(el);
      return () => tween(w, el, target, now, clip);
    });
  };
}

/** The content changed (`watchMutations`: once per frame, after layout and
 *  before paint): measure the new box — free there, where a read in a raw
 *  MutationObserver callback, on React's commit path, forced a full style
 *  and layout recalc of the dirty document (181–544 ms inside a click that
 *  switched apps and closed the launcher's popover in the same commit,
 *  report-1796597581-e8nnxm) — and tween to it from the last resting one.
 *  The tween starts as the phase's write, so the first frame painted is
 *  already the old box; a resize it causes above a running delivery is the
 *  phase's to answer (`commitInPhase`), never a "ResizeObserver loop" (a
 *  tween started from the size report instead raised it on every grow /
 *  shrink). The read was queued when the mutation was delivered, before the
 *  frame's size reports, so it runs before any rest read they queue. */
function onContentChange(
  w: Watch,
  el: HTMLElement,
): ReturnType<AfterLayoutRead> {
  w.changedAt = performance.now();
  if (w.el !== el || w.running) return undefined;
  const to = measure(el);
  const from = w.rest;
  w.rest = to;
  if (from === null || sameBox(from, to)) return undefined;
  // A placeholder's box is a guess at the content's: tweening from it is the
  // panel opening at the skeleton's size and then shrinking (or growing) to
  // its real one. The content lands at once — it IS the first real size.
  if (from.loading) return undefined;
  if (from.w === 0 || from.h === 0 || to.w === 0 || to.h === 0)
    return undefined;
  if (prefersReducedMotion() || othersMoveLayout(w, el)) return undefined;
  const clip = showsOverflow(el);
  return () => tween(w, el, from, to, clip);
}

/** A size report (or the first layout): the new resting box, landed at
 *  once. It never animates — a size change with no content change behind it
 *  (a window resize, a parent's re-layout) is the layout's. Read as a queued
 *  after-layout read, not inline in the report: a content change's read,
 *  queued when its mutation was delivered, then runs first in the same batch
 *  — so the box a content change produced becomes a tween, not a rest. */
function queueRest(w: Watch, el: HTMLElement): void {
  readAfterLayout(w, "rest", el, () => {
    if (w.el === el && !w.running) w.rest = measure(el);
    return undefined;
  });
}

/** Stops what a watch runs: its observer, its tween, its queued reads. */
function stopWatch(w: Watch): void {
  w.stopMutations?.();
  w.stopMutations = null;
  w.running?.cancel();
  w.running = null;
  for (const cancel of Object.values(w.reads)) cancel();
  w.reads = {};
}

/**
 * Tweens the size of the element `target` holds whenever its CONTENT changes
 * it — a card turning into a pill, a list drilling into a detail, a thread
 * growing — instead of letting it jump. `enabled` false watches nothing.
 *
 * - `watchMutations` sees the content change and runs once per frame in the
 *   after-layout phase (`dom/after-layout`): it measures the new box there —
 *   never a forced layout on the commit path — and starts the tween before
 *   paint, so the first frame drawn is already the old size. The size report
 *   (`useResizeObserver`) only records the resting box, as an after-layout
 *   read queued behind the content's. A window resize or a parent's re-layout
 *   lands at once.
 * - The tween runs on the element itself: width / height / corner radius
 *   from the last resting box to the new one, the content clipped meanwhile.
 *   Only the dimensions that changed move, so a width the layout owns stays
 *   responsive.
 * - While it runs, size reports are its own and ignored; when it lands, a
 *   content change that arrived meanwhile is caught up in a second tween.
 * - Something inside already moving the layout (a fold) means the surface
 *   just follows it frame by frame — two tweens of one size would fight.
 * - Never from or to an empty box, never away from a loading placeholder
 *   (the content landing in a skeleton is the surface's first real size),
 *   and never under reduced motion.
 */
export function useSizeMotion(
  target: RefObject<HTMLElement | null>,
  enabled: boolean,
): void {
  const watch = useRef<Watch>({
    el: null,
    rest: null,
    changedAt: Number.NEGATIVE_INFINITY,
    running: null,
    stopMutations: null,
    reads: {},
  });
  // After each commit: follow whatever element the ref names now (a remount
  // starts a fresh watch; the same element keeps its own).
  useLayoutEffect(() => {
    const w = watch.current;
    const el = enabled ? target.current : null;
    if (w.el === el) return;
    stopWatch(w);
    w.el = el;
    w.rest = null;
    if (el) {
      // The first resting box, read after layout (not here, on the commit
      // path); a content change before it has no start and lands at once.
      queueRest(w, el);
      w.stopMutations = watchMutations(
        el,
        { childList: true, subtree: true, characterData: true },
        () => onContentChange(w, el),
      );
    }
  });
  useLayoutEffect(() => {
    const w = watch.current;
    return () => {
      stopWatch(w);
      w.el = null;
    };
  }, []);
  useResizeObserver(
    () => (enabled ? target.current : null),
    () => {
      const w = watch.current;
      if (w.el !== null) queueRest(w, w.el);
    },
    { debounce: false, deps: [enabled] },
  );
}
