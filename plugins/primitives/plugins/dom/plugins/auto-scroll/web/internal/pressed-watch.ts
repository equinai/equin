import { generatesBox } from "@plugins/primitives/plugins/dom/plugins/box-presence/web";
import { listenForNavigation } from "../announce-navigation";
import { SCROLLER_ATTR, SCROLLER_FOLLOWS_ATTR } from "../scroller-marks";
import { PIN_HEAD_ATTR } from "../scroll-owner";
import { contentTopOf, pinHeadOf } from "./owner-sight";
import { watchPaintedFrames } from "@plugins/primitives/plugins/dom/plugins/after-layout/web";
import {
  DRAG_PX,
  listenForReaderInput,
  type ReaderInput,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/plugins/reader-input/web";
import {
  agreedMove,
  contentEndJudge,
  movedPastThreshold,
  peakMove,
  scrollerMoved,
  sameFrame,
  wasReveal,
  type PressFrame,
  type PressMove,
} from "./press-trace";

/**
 * The element the reader pressed moved in its scroller, with no scroll input
 * from them, before the motion the press started settled: what they acted on
 * did not stay where they acted on it. Carried as ELEMENTS (read by the
 * collector while they are live) plus the trace that explains the move.
 */
export interface PressedMovedFault {
  /** The `[data-scroller]` the press landed in. */
  scroller: HTMLElement;
  /** The element pressed (the press target, or its nearest HTML ancestor). */
  pressed: HTMLElement;
  /** Every frame that differed from the one before, from the first one
   *  painted after the press on (bounded by {@link MAX_FRAMES}). */
  frames: PressFrame[];
  /** The frames watched in all, recorded or not. */
  framesWatched: number;
  /** Frames past {@link MAX_FRAMES} that changed and were not recorded. */
  truncated: boolean;
  /** The furthest the element got from where the first frame painted
   *  after the press showed it. */
  peak: PressMove;
  /** Where it ended, relative to that first frame. */
  finalBy: number;
  devicePixelRatio: number;
  /** ms after the press the pointer came up (null: still down). */
  releasedAt: number | null;
  /** `settled`: quiet for {@link SETTLE_MS} after the release. `capped`: the
   *  motion was still going at {@link MAX_MS}. */
  ended: "settled" | "capped";
}

/** Quiet this long after the release (and after the last change) is settled. */
const SETTLE_MS = 600;
/** A press is watched at most this long. */
const MAX_MS = 4000;
/** Recorded frames per press at most: 4 s of change at 60 Hz. */
const MAX_FRAMES = 240;

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** The element's layout top in document terms: offsetTops summed, so no
 *  transform on it or an ancestor counts. */
function offsetsTop(el: HTMLElement): number {
  let y = 0;
  for (let n: Element | null = el; n instanceof HTMLElement; n = n.offsetParent)
    y += n.offsetTop;
  return y;
}

/** The last element of `el`'s offsetParent chain: what its offsets are from. */
function offsetRoot(el: HTMLElement): Element {
  let n: Element = el;
  while (n instanceof HTMLElement && n.offsetParent) n = n.offsetParent;
  return n;
}

/**
 * The element the pressed one is measured from: the scroller's first
 * content box (not the scroll owner's room marker; through a child with no box of
 * its own). It sits at the top of the
 * content, which no layout change moves, so its offsets cancel whatever the
 * engine counts between it and the root — the scroller's own scroll offset
 * included (Blink leaves it out of an offsetTop crossing a non-positioned
 * scroller; another engine need not).
 */
function contentRef(scroller: HTMLElement): HTMLElement | null {
  for (const child of scroller.children) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.hasAttribute("data-scroll-room")) continue;
    if (generatesBox(child)) return child;
    // No box of its own (a `display: contents` wrapper, shiki's <style>): no
    // offsets to measure from; its content may have them.
    const inner = contentRef(child);
    if (inner !== null) return inner;
  }
  return null;
}

function htmlElementOf(target: EventTarget | null): HTMLElement | null {
  for (
    let n: Element | null = target instanceof Element ? target : null;
    n;
    n = n.parentElement
  )
    if (n instanceof HTMLElement) return n;
  return null;
}

interface Watch {
  /** The pointer came up. */
  release(): void;
  /** The pointer is still down. */
  held(): boolean;
  /** Stop without judging: the move, if any, was not the press's fault. */
  stop(): void;
}

function sample(
  scroller: HTMLElement,
  pressed: HTMLElement,
  t0: number,
  ref: HTMLElement,
): PressFrame {
  const box = scroller.getBoundingClientRect();
  const scrollTop = scroller.scrollTop;
  return {
    t: round(performance.now() - t0),
    top: round(offsetsTop(pressed) - offsetsTop(ref) - scrollTop),
    visualTop: round(pressed.getBoundingClientRect().top - box.top),
    scrollTop: round(scrollTop),
    scrollHeight: scroller.scrollHeight,
    clientHeight: scroller.clientHeight,
    height: round(box.height),
    room: scroller.firstElementChild?.hasAttribute("data-scroll-room") ?? false,
    overflowAnchor: scroller.style.overflowAnchor,
  };
}

/** What a press needs of its first painted frame to be watched at all. */
interface PressSetup {
  /** A follower at its end: it follows content arriving, as it should. */
  followingAtEnd: boolean;
  /** The pressed element's offsets and the content's come from different
   *  roots (a `position: fixed` ancestor inside the scroller). */
  otherRoot: boolean;
  width: number;
  dpr: number;
  /** How far the pin head holding the element started above the
   *  scroller's content edge (0: none, or not above). */
  headAbove: number;
  /** The element itself was clipped by the scroller. */
  selfClipped: boolean;
}

/** One painted frame of a watched press, as `measure` read it in the step. */
type Seen =
  /** The press is no longer judged (see `measure`). */
  | { kind: "over" }
  | {
      kind: "frame";
      frame: PressFrame;
      elementHeight: number;
      width: number;
      dpr: number;
      /** Read in the first frame only. */
      setup: PressSetup | null;
    };

function startWatch(
  e: PointerEvent,
  emit: (fault: PressedMovedFault) => void,
  done: () => void,
): Watch | null {
  const target = htmlElementOf(e.target);
  if (target === null) return null;
  const pressed: HTMLElement = target;
  const found = pressed.closest<HTMLElement>(`[${SCROLLER_ATTR}]`);
  // Outside every scroller, or on the scroller itself (its scrollbar: that
  // press IS a scroll).
  if (found === null || found === pressed) return null;
  const scroller: HTMLElement = found;
  // A link asks for a navigation: whatever it moves, it moves on purpose.
  if (pressed.closest("a[href]")) return null;
  const ref = contentRef(scroller);
  if (ref === null) return null;

  // Every layout read is a painted frame's (`watchPaintedFrames`): measured
  // in the frame's rendering step after its last ResizeObserver callback —
  // the after-layout phase's writes, a scroll owner's correction, included —
  // and judged after the paint. A read anywhere else can see a layout never
  // painted: in the frame callback (before the phase's writes), in the
  // phase (reads run before writes: a Mail header "moved −57 px" that was
  // painted still, task-1797374169-4kx109), in a task after the paint (a
  // React commit can run first, task-1797414826-1vu7pb) — or at the press
  // itself, a task like any other. So the baseline is the first frame
  // painted after the press, and nothing here reads layout outside
  // `measure`.
  const t0 = performance.now();
  const href = location.href;
  const x0 = e.clientX;
  const y0 = e.clientY;
  let setup: PressSetup | null = null;
  let first: PressFrame | null = null;
  let last: PressFrame | null = null;
  const frames: PressFrame[] = [];
  let peak: PressMove = { by: 0, at: 0 };
  let lastChange = 0;
  let releasedAt: number | null = null;
  let watched = 0;
  let truncated = false;
  let elementHeight = 0;
  /** The content's-end rule, fed every frame (`movedPastContentEnd`). */
  let endJudge: ReturnType<typeof contentEndJudge> | null = null;

  const measure = (): Seen => {
    // The pressed element left (a Done row, a closed popover's item), or
    // went inert under a modal: its move is its leaving. The content was
    // swapped wholesale (its first child replaced): the element is no
    // longer measured from the same place.
    if (
      !pressed.isConnected ||
      !scroller.isConnected ||
      !generatesBox(pressed) ||
      pressed.closest("[inert]") ||
      contentRef(scroller) !== ref
    )
      return { kind: "over" };
    const frame = sample(scroller, pressed, t0, ref);
    const pressBox = pressed.getBoundingClientRect();
    const width = scroller.getBoundingClientRect().width;
    return {
      kind: "frame",
      frame,
      elementHeight: pressBox.height,
      width,
      dpr: devicePixelRatio,
      setup: setup === null ? readSetup(frame, pressBox.height, width) : null,
    };
  };
  const readSetup = (
    frame: PressFrame,
    height: number,
    width: number,
  ): PressSetup => {
    // Clipped at the press: the element itself, or the head it pins with
    // (`PIN_HEAD_ATTR`, a `PinnedFold` head: an opened Mail message's
    // header) starting above the scroller's content edge. Such a head comes
    // down to where it pins, once (the scroll owner's rule): a pinned head
    // cannot sit above that edge, so the element in it moves by however
    // much of the head was above it — the head's own top inset when the
    // element itself was flush with the edge (Mail: 12 px).
    // Only that step is excused: a move past how far the head was above the
    // edge is still judged.
    const head = pinHeadOf(pressed, scroller, PIN_HEAD_ATTR);
    return {
      followingAtEnd:
        scroller.hasAttribute(SCROLLER_FOLLOWS_ATTR) &&
        frame.scrollHeight - frame.scrollTop - frame.clientHeight <= 2,
      otherRoot: offsetRoot(pressed) !== offsetRoot(ref),
      width,
      dpr: devicePixelRatio,
      headAbove:
        head === null
          ? 0
          : scroller.getBoundingClientRect().top +
            scroller.clientTop +
            contentTopOf(scroller) -
            head.getBoundingClientRect().top,
      selfClipped:
        frame.visualTop < 0 || frame.visualTop + height > frame.height,
    };
  };

  let over = false;
  let stopFrames = (): void => undefined;
  const unlistenNav = listenForNavigation(scroller, () => stop());
  const onMove = (m: PointerEvent) => {
    if (releasedAt !== null || !m.isPrimary) return;
    if (Math.hypot(m.clientX - x0, m.clientY - y0) > DRAG_PX) stop();
  };
  const onStop = () => stop();
  const opts = { capture: true, passive: true } as const;
  addEventListener("pointermove", onMove, opts);
  addEventListener("dragstart", onStop, opts);
  addEventListener("visibilitychange", onStop, opts);

  function stop(): void {
    if (over) return;
    over = true;
    stopFrames();
    unlistenNav();
    removeEventListener("pointermove", onMove, opts);
    removeEventListener("dragstart", onStop, opts);
    removeEventListener("visibilitychange", onStop, opts);
    done();
  }

  function judge(
    ended: PressedMovedFault["ended"],
    s: PressSetup,
    start: PressFrame,
    end: PressFrame,
  ): void {
    stop();
    if (!movedPastThreshold(peak) || !scrollerMoved(frames)) return;
    if (endJudge === null || !endJudge.moved()) return;
    const withinPinStep =
      s.selfClipped ||
      (Math.abs(peak.by) <= s.headAbove + 1 &&
        Math.abs(agreedMove(start, end)) <= s.headAbove + 1);
    const clippedAtPress = s.selfClipped || s.headAbove > 0.5;
    if (
      withinPinStep &&
      wasReveal(clippedAtPress, {
        visualTop: end.visualTop,
        elementHeight,
        viewHeight: end.height,
      })
    )
      return;
    emit({
      scroller,
      pressed,
      frames,
      framesWatched: watched,
      truncated,
      peak,
      finalBy: round(agreedMove(start, end)),
      devicePixelRatio: s.dpr,
      releasedAt,
      ended,
    });
  }

  const onFrame = (seen: Seen): void => {
    if (over) return;
    if (seen.kind === "over") return stop();
    if (seen.setup !== null) {
      setup = seen.setup;
      // Offsets from different roots say nothing about the scroller.
      if (setup.followingAtEnd || setup.otherRoot) return stop();
    }
    const s = setup;
    if (s === null) throw new Error("PressedWatch: a frame before its setup");
    // A navigation, a resize or a zoom moves content for reasons of its own.
    if (
      location.href !== href ||
      Math.abs(seen.width - s.width) >= 0.5 ||
      seen.dpr !== s.dpr
    )
      return stop();
    watched++;
    elementHeight = seen.elementHeight;
    const now = seen.frame;
    if (first === null || last === null) {
      first = now;
      last = now;
      frames.push(now);
      endJudge = contentEndJudge(now);
    } else if (!sameFrame(now, last)) {
      lastChange = now.t;
      peak = peakMove(first, peak, now);
      endJudge?.see(now);
      if (frames.length < MAX_FRAMES) frames.push(now);
      else truncated = true;
      last = now;
    }
    if (now.t >= MAX_MS) return judge("capped", s, first, last);
    if (
      releasedAt !== null &&
      now.t - Math.max(lastChange, releasedAt) >= SETTLE_MS
    )
      return judge("settled", s, first, last);
  };
  stopFrames = watchPaintedFrames(measure, onFrame);

  return {
    held: () => releasedAt === null,
    release() {
      if (releasedAt === null) releasedAt = round(performance.now() - t0);
    },
    stop,
  };
}

/**
 * Watch every press inside a scroller until the motion it started settles,
 * and hand `emit` a fault when the pressed element moved in its scroller with
 * no scroll input from the reader. One press is watched at a time: a new
 * press ends the last watch unjudged.
 *
 * Judged only when the scroller's offset changed while watched
 * (`scrollerMoved`): content reflowing above the element with the offset
 * still is a disclosure's own layout, not a scroller's move. And only for a
 * move the content's end does not explain (`movedPastContentEnd`, the scroll
 * owner's rule the e2e invariant judges by too): at the end, what the
 * reader pressed slides down with the content, never back up.
 *
 * Not a fault, so never judged: the reader scrolling (wheel, touch, a scroll
 * key, find), a drag, the element leaving or going inert, a navigation (a
 * link pressed, the URL changing, `announceNavigation` on the scroller), the
 * scroller's width or the zoom changing, a follower at its end, and a press
 * on a clipped element that ends fully in view (the browser revealing what
 * the press focused, or a pin head partly above the scroller's content edge
 * coming down to where it pins). A popover opening moves nothing in the scroller, and
 * the top is measured in it, so a scroller that moves as a whole (a popover
 * repositioning) does not count.
 */
export function installPressedWatch(
  emit: (fault: PressedMovedFault) => void,
): () => void {
  let current: Watch | null = null;
  const onPointerDown = (e: PointerEvent) => {
    current?.stop();
    current = null;
    if (!e.isPrimary || e.button !== 0) return;
    const watch: Watch | null = startWatch(e, emit, () => {
      if (current === watch) current = null;
    });
    current = watch;
  };
  const onReaderInput = (input: ReaderInput) => {
    if (current === null) return;
    // A press is handled above (it starts the next watch).
    if (input === "press") return;
    if (input === "release") current.release();
    // A tap's own touchstart comes right after its pointerdown: a gesture
    // while the pointer is still down is that tap, or a pan the browser
    // takes over (it cancels the pointer first, so the pan's moves arrive
    // after the release) — a move of the pointer while down is a drag.
    else if (input === "gesture" && current.held()) return;
    else current.stop();
  };
  const opts = { capture: true, passive: true } as const;
  addEventListener("pointerdown", onPointerDown, opts);
  const unlisten = listenForReaderInput(document, onReaderInput);
  return () => {
    current?.stop();
    removeEventListener("pointerdown", onPointerDown, opts);
    unlisten();
  };
}
