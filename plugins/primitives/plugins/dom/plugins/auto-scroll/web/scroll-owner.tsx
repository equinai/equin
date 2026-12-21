/**
 * The scroll owner: ONE writer per scroller
 * (`research/2026-12-15-global-single-scroll-owner.md`, "End state").
 *
 * Per scroller, the position is state (`internal/scroll-owner-machine.ts`:
 * start | end | anchor | offset). Reader input and declared navigations are
 * the only things that change it (`step`); everything else only QUEUES a
 * reconcile, which runs once per frame in the after-layout phase (before
 * paint), measures the anchor and writes the offset at most once, against
 * the anchor's wanted top (`reconcile`), never past the content's edges.
 * The browser's scroll anchoring is on at rest and switched off by the owner alone, only while it holds a
 * claim (plan phase 1).
 *
 * Every vertical `<Scroll>` (css/scroll) not declared `unowned`, or
 * `useScrollOwner(el)` for a scroller not drawn by `<Scroll>`. Nothing else
 * writes an owned scroller: a fold declares its motion
 * (`declareLayoutMotion`), a navigation goes through `reveal` /
 * `revealOffset` or announces itself, a reload keep hands its offset over
 * (`restore`). The compensators that wrote beside it went at stage 3
 * (task-1797538775-gp8lt5).
 */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  layoutRead,
  watchPaintedFrames,
  watchMutations,
  type MutationChanges,
} from "@plugins/primitives/plugins/dom/plugins/after-layout/web";
import {
  useResizeObserver,
  useScrollerPlacement,
} from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import {
  createReaderWindow,
  inputUnheardIn,
  listenForReaderInput,
  pressCanScroll,
  type ReaderInput,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/plugins/reader-input/web";
import { generatesBox } from "@plugins/primitives/plugins/dom/plugins/box-presence/web";
import {
  declaredUnowned,
  isBouncing,
  SCROLL_OWNED_ATTR,
  SCROLL_ROOM_ATTR,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/plugins/owned-mark/core";
import { announceNavigation, listenForNavigation } from "./announce-navigation";
import { useKeptScroll } from "./kept-scroll-content";
import type { KeptInstances } from "./use-scroll-across-reload";
import { findScrollParent } from "./internal/find-scroll-parent";
import {
  scrollChildIntoView,
  type ScrollChildIntoViewOptions,
} from "./scroll-child-into-view";
import {
  afterWrite,
  anchorAt,
  followModeOf,
  halfDevicePx,
  holdsClaim,
  initialOwnerState,
  reconcile,
  step,
  type FollowMode,
  type Frame,
  type Geometry,
  type Intent,
  type OwnerState,
  type PressClaim,
  type RestSight,
  type ScrollWrite,
  type WindowRow,
} from "./internal/scroll-owner-machine";
import {
  boxChildrenOf,
  candidate,
  contentTopOf,
  pinHeadOf,
  actedBox,
  firstOnScreen,
  focusVisibleIn,
  keyOf,
  layoutMotionRuns,
  precedingOf,
  seen,
  viewOf,
  type View,
} from "./internal/owner-sight";

// ── API ─────────────────────────────────────────────────────────────────────

/**
 * Marks a head that pins to its scroller's top once its fold opens
 * (collapsible's `PinnedFold`), pinned or not yet: a press inside it while
 * it starts above the scroller's content edge reveals the head whole there,
 * where it will pin, in one step.
 */
export const PIN_HEAD_ATTR = "data-pin-head";

/**
 * On an owned scroller while it holds its offset with nothing on screen to
 * anchor on (the machine's `held`): a layout the anchor walk cannot read.
 */
const UNANCHORED_ATTR = "data-scroll-unanchored";

/**
 * What a feature may ask of a scroller's owner. Nothing here takes a delta,
 * an anchor to keep or a snapshot: a compensation has no spelling.
 */
export interface ScrollOwner {
  /** A navigation the reader asked for: bring `target` into view. */
  reveal(target: HTMLElement, options?: ScrollChildIntoViewOptions): void;
  /**
   * A navigation the reader asked for, to an offset of the scroller's
   * content: a windowed row the window has not drawn has a place but no
   * element yet (virtual-rows' `scrollToIndex`, and every step of it that
   * re-lands the row as rows above it are measured).
   */
  revealOffset(top: number, options?: { behavior?: ScrollBehavior }): void;
  /**
   * The reader acts on `el` by a gesture that is no press (⌘-wheel zoom, a
   * zoom key, a toggle kept in place): it is kept where it is on screen
   * through what follows — clipped at the top too, never brought down as a
   * pressed one is.
   */
  actOn(el: Element): void;
  /**
   * A windowed region (virtual-rows) in this scroller. Its rows are kept by
   * their key and their offset in it (`WindowedRegion`), and it learns every
   * write of the owner's before the frame paints.
   */
  locate(region: Element, window: WindowedRegion): LocatedRegion;
  /**
   * End mode: the scroller follows its end until the reader leaves it
   * (`useStickyScroll` is this, wired). `onMode` hears the follower's mode
   * now and at every change. `at: "here"` keeps the position the owner has
   * instead of going to the end (a parked follower mounted again).
   */
  follow(options?: FollowOptions): FollowHandle;
  /**
   * Offset mode: `px` is held as content arrives, until reader input (an
   * edit inside included). `onEnd` runs once when the hold ends by itself
   * (the reader took over: a press, their scroll, an edit, a navigation) —
   * never for the release. Returns the release.
   */
  restore(px: number, options?: { onEnd?: () => void }): () => void;
}

export interface FollowOptions {
  /** Distance from the end (px) a reader stopping on the way down still follows. */
  threshold?: number;
  /** Told the follower's mode now, then at every change. */
  onMode?: (mode: FollowMode) => void;
  at?: "end" | "here";
}

/** What a windowed region tells its scroller's owner (`ScrollOwner.locate`). */
export interface WindowedRegion {
  /** The attribute its rows carry their key in (`data-virtual-key`). */
  attr: string;
  /**
   * Where the row of `key` sits, in px from the region's top — drawn or not
   * (an anchor the window stopped drawing is placed by it) — or null when
   * the region has no such row.
   */
  at(key: string): number | null;
  /**
   * The owner just wrote the offset (in its after-layout pass, inside the
   * commit that runs before paint): the region draws the rows it now shows,
   * in this frame — read at the scroll event, a shift past its overscan
   * would paint a blank band first.
   */
  wrote(): void;
}

/** A region the owner keeps rows of (`ScrollOwner.locate`). */
export interface LocatedRegion {
  /**
   * The region re-placed its rows in this after-layout phase, from its own
   * measurement (a window's rows resized: the rows below move by `top`) —
   * after the owner's reconcile of this frame may have read the layout
   * without it. The owner reconciles again in this phase, and a press claim
   * that reconcile ended (it saw nothing move) stands: the click's effect
   * is landing now.
   */
  placed(): void;
  /** Unregister. */
  release(): void;
}

export interface FollowHandle {
  /** The reader asked for the end (a jump-to-bottom button). */
  jump(): void;
  /** Stop following; a follower at its end is anchored on what shows. */
  stop(): void;
}

/** Declared layout motion: ended once the motion is over. Idempotent. */
export interface LayoutMotion {
  end(): void;
}

const owners = new WeakMap<Element, Owner>();

/**
 * The owners that queued a reconcile, an index of who MAY be pending: whether
 * one is (its read queued, or its write not run yet) is its read handle's
 * state, kept by after-layout — which settles every read, one dropped by a
 * looping phase included. So no entry here can hold an owner pending for a
 * read that will never run; one found idle is pruned (`pendingOf`). Of two
 * nested owners keeping the same thing, one waits for the other (`waitsOn`).
 */
const queuedOwners = new Set<Owner>();

/** The owners with a reconcile pending; idle ones pruned. */
function pendingOf(): Owner[] {
  const found: Owner[] = [];
  for (const o of queuedOwners) {
    if (o.readState === "idle") queuedOwners.delete(o);
    else found.push(o);
  }
  return found;
}

/**
 * Whether `owner` must read after `o`, judged by the pair alone: the one
 * whose correction holds the other's goes first. The outer keeps an element
 * inside the inner scroller (it does not overflow, so the outer looked into
 * it): the inner first, the outer keeps what it left. The outer keeps the
 * inner scroller as one box (it overflows): the outer first, since the box
 * moving on screen is the inner's viewport moving, which the inner keeps
 * too while pressed. Never both for one pair: the outer's anchor is either
 * inside the inner scroller or holds it whole.
 */
function waitsFor(owner: Owner, o: Owner): "inner" | "outer" | null {
  if (o === owner) return null;
  if (owner.scroller.contains(o.scroller)) {
    const kept = owner.anchorTarget();
    return kept !== null && kept !== o.scroller && o.scroller.contains(kept)
      ? "inner"
      : null;
  }
  if (o.scroller.contains(owner.scroller)) {
    const kept = o.anchorTarget();
    return kept !== null && kept.contains(owner.scroller) ? "outer" : null;
  }
  return null;
}

/**
 * Whether `owner` waits on a pending owner (`queue`). Pair by pair
 * (`waitsFor`), except an outer-first wait that closes a cycle through three
 * nested owners whose anchors were taken at different moments: dropped, so
 * the phase never loops on owners waiting on each other. A cycle always holds
 * one (inner-first waits only go inward), and what is left is acyclic.
 * No flaw: which correction holds the other's is per pair, read from the
 * anchors at this pass; three anchors taken apart can disagree.
 */
function waitsOn(owner: Owner): boolean {
  const pending = pendingOf();
  const reaches = (from: Owner, to: Owner, seen: Set<Owner>): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return pending.some(
      (o) => waitsFor(from, o) !== null && reaches(o, to, seen),
    );
  };
  return pending.some((o) => {
    const kind = waitsFor(owner, o);
    if (kind === null) return false;
    return kind === "inner" || !reaches(o, owner, new Set());
  });
}
/** Who hears a scroller's owner come and go (`watchScrollOwner`). */
const ownerWatchers = new WeakMap<
  Element,
  Set<(owner: ScrollOwner | null) => void>
>();

function announceOwner(scroller: Element, owner: ScrollOwner | null): void {
  for (const watch of ownerWatchers.get(scroller) ?? []) watch(owner);
}

/**
 * The owner of `scroller` itself, now (called at once) and whenever one
 * attaches or detaches. For a part that writes the scroller itself unless it
 * is owned (virtual-rows): an owner attaches in a layout effect, which can
 * run after the part found its scroller. Returns the unsubscribe.
 */
export function watchScrollOwner(
  scroller: Element,
  onOwner: (owner: ScrollOwner | null) => void,
): () => void {
  let set = ownerWatchers.get(scroller);
  if (!set) {
    set = new Set();
    ownerWatchers.set(scroller, set);
  }
  set.add(onOwner);
  onOwner(owners.get(scroller) ?? null);
  return () => {
    set.delete(onOwner);
  };
}

/** The owner of the nearest owned scroller at or above `el`; throws without one. */
export function scrollOwnerOf(el: Element): ScrollOwner {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const owner = owners.get(n);
    if (owner) return owner;
  }
  throw new Error("scrollOwnerOf: no owned scroller at or above this element");
}

/**
 * The reader acts on `el` by something that is no press (a toggle kept in
 * place whatever activated it, a zoom): the owner of its scroll parent
 * (`findScrollParent`) keeps it where it is on screen through what follows
 * (`ScrollOwner.actOn`). Call it before the change. A scroll parent the owner
 * does not own (declared unowned) is not scrolled for it — nor is any owner
 * above that parent asked, as `keepInPlace` asked none. Replaces
 * `keepInPlace` (stage 3, task-1797538775-gp8lt5): where no owner was, it
 * wrote the offset itself.
 */
export function actOn(el: HTMLElement): void {
  owners.get(findScrollParent(el))?.actOn(el);
}

/** The owner of `scroller` itself, or undefined (internal to auto-scroll). */
export function ownerOfScroller(scroller: Element): Owner | undefined {
  return owners.get(scroller);
}

/**
 * Layout motion `box` runs from now until `end()` — a fold's tween, made by
 * `el.animate()`, fires no event and no mutation. Every owned scroller around
 * `box` reconciles once per frame meanwhile, so what the reader acted on
 * stays still through every frame of it. No owned scroller around: nothing.
 * The fold clock calls it (plan task 5).
 */
export function declareLayoutMotion(box: Element): LayoutMotion {
  const token = {};
  const held: Owner[] = [];
  for (let n = box.parentElement; n; n = n.parentElement) {
    const owner = owners.get(n);
    if (owner) {
      owner.motionStart(token);
      held.push(owner);
    }
  }
  return {
    end: () => {
      for (const owner of held.splice(0)) owner.motionEnd(token);
    },
  };
}

// ── The owner ───────────────────────────────────────────────────────────────

interface Locator extends WindowedRegion {
  region: Element;
}

/**
 * Whether a vertical scroller between the wheel's target and `outer` could
 * still scroll its way: the wheel was its, not `outer`'s.
 */
function innerTakes(e: WheelEvent, outer: Element): boolean {
  for (
    let el = e.target instanceof Element ? e.target : null;
    el !== null && el !== outer;
    el = el.parentElement
  ) {
    if (el.scrollHeight <= el.clientHeight) continue;
    if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
    if (
      e.deltaY > 0
        ? el.scrollTop + el.clientHeight < el.scrollHeight - 1
        : el.scrollTop > 0
    )
      return true;
  }
  return false;
}

/** Two positions keep the same thing (an anchor's heir and top may differ). */
function samePosition(
  a: OwnerState<Element>["position"],
  b: OwnerState<Element>["position"],
): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== "anchor" || (b.kind === "anchor" && a.target === b.target);
}

class Owner implements ScrollOwner {
  private state: OwnerState<Element> = initialOwnerState();
  /** The first read (the position the scroller has) is done. */
  private ready = false;
  /**
   * The reconcile's read, queued at most once at a time. Whether it is
   * queued is after-layout's to know, not a flag here: a read the phase
   * dropped on a loop leaves it idle, and the next trigger queues again.
   */
  /** The first read (`init`): what makes the owner ready. A handle too, so
   * a dropped one is queued again by the next trigger (`queue`). */
  private readonly initRead = layoutRead(
    () => this.init(),
    () => this.scroller,
  );
  private readonly read = layoutRead(
    () => this.reconcilePass(),
    () => this.scroller,
  );
  /** The next frame's reconcile, while motion or a press claim runs. */
  private frame: number | null = null;
  private readonly motions = new Set<object>();
  /** The offset our last write left (read back): its scroll event is ours. */
  private lastWritten: number | null = null;
  /** A scroll no reader signal explained came since the last reconcile. */
  private unexplained = false;
  /**
   * The last write that put back a scroll no reader signal explained: when
   * (`at`, the reconcile's time), how far that scroll went (`by`) and the
   * offset written (`to`). A wheel made before `at` and heard after it
   * explains that scroll after all — the browser delivered the scroll
   * first — and makes it again (`redoUndone`). Cleared by every other write
   * and every reader scroll.
   */
  private undone: { at: number; by: number; to: number } | null = null;
  /**
   * A write the browser snapped back to where it started (a scroller whose
   * offsets are whole CSS px, asked for a fraction): not asked again until
   * the offset or the target changes — a correction that cannot move the
   * anchor stops instead of repeating every reconcile.
   */
  private unmoved: { from: number; px: number } | null = null;
  /**
   * The offset when last read (a reader's scroll event, a reconcile, a
   * write): what a reader scroll moved from.
   */
  private prevTop = 0;
  /**
   * The viewport's top on screen at the last read (a reconcile or a press):
   * how far the scroller itself moved since is the frame's `viewMoved`.
   */
  private viewTop: number | null = null;
  /**
   * Whether a scroll now is the reader's (reader-input's window: open from
   * their input or scroll until READER_SETTLE_MS has passed and a rendering
   * update after it ran — never closed before the frame that delivers the
   * input's own scroll event). Its close settles a drive.
   */
  private readonly reader = createReaderWindow(() => this.onReaderClosed());
  private pressHeld = false;
  /**
   * The held press can scroll (`pressCanScroll`: a scrollbar, a middle
   * button — or any press once it drags): its scrolls are the reader's. A
   * click on content does not scroll, so the browser's own scrolls while it
   * is held (a clamp as a follower's streaming row settles shorter) are not
   * theirs.
   */
  private pressScrolls = false;
  /**
   * A key went down since the last act (a press or an activation key):
   * a focus that follows is the reader's own move (Tab), not the act's.
   */
  private keyedSinceAct = false;
  /** A press claim a reconcile ended, until the next frame is painted. */
  private endedClaim: {
    press: PressClaim;
    position: OwnerState<Element>["position"];
    /** The position the ending gave: revived only while it still stands. */
    after: OwnerState<Element>["position"];
  } | null = null;
  /** Intents decided at the next read (they need a rest sight), in arrival order. */
  private readonly pending = new Set<"settle" | "unfollow" | "edit">();
  /** An act asked while a bounce drew the content displaced. */
  private actWhenAtRest: { el: Element; reveal: boolean } | null = null;
  /** Bumped at detach: a read queued before it writes nothing after it. */
  private epoch = 0;
  /** The scroller's own inline `overflow-anchor` while we hold it at none. */
  private anchoring: string | null = null;
  private readonly locators = new Set<Locator>();
  /** An anchor's offset inside its keyed row, at its last measurement. */
  private readonly inRow = new WeakMap<Element, number>();
  private stops: (() => void)[] = [];
  /** A held offset's `onEnd`, until it ends or is released. */
  private restoreEnd: (() => void) | null = null;
  /** The follower's mode listener, and the mode it was last told. */
  private onMode: ((mode: FollowMode) => void) | null = null;
  private modeShown: FollowMode | null = null;
  private anchorShown: Element | null = null;
  /** The wiring's placement region follows the anchor. */
  private onAnchor: ((el: Element | null) => void) | null = null;
  /** The wiring re-resolves the observed children (`watchFilledContents`). */
  private onFilledContents: (() => void) | null = null;
  /** The room marker: rendered by an owned `<Scroll>`, else made at attach. */
  readonly marker: HTMLElement;
  private readonly madeMarker: boolean;

  constructor(
    readonly scroller: HTMLElement,
    marker: HTMLElement | null,
  ) {
    this.madeMarker = marker === null;
    this.marker = marker ?? makeMarker(scroller.ownerDocument);
  }

  /** Follow the anchor element (the placement tracker's region). */
  /**
   * A `display: contents` child of the scroller (or one nested in such a
   * child) gained children while it had none: what the per-child
   * observation stands for it by (its children) changed, and no watch saw
   * it — the observation watches the child lists of its observed elements'
   * parents, and an empty one has no observed child.
   */
  watchFilledContents(onFilled: () => void): () => void {
    this.onFilledContents = onFilled;
    return () => {
      if (this.onFilledContents === onFilled) this.onFilledContents = null;
    };
  }

  watchAnchor(onAnchor: (el: Element | null) => void): () => void {
    this.onAnchor = onAnchor;
    return () => {
      if (this.onAnchor === onAnchor) this.onAnchor = null;
    };
  }

  // ── Lifetime ──

  attach(): void {
    const s = this.scroller;
    // A follower's stop() asked after an earlier detach must not carry over.
    this.pending.clear();
    if (owners.has(s))
      throw new Error("scroll owner: this scroller already has an owner");
    const unowned = declaredUnowned(s);
    if (unowned !== null)
      throw new Error(
        `scroll owner: this scroller is declared unowned (${unowned}) — own it or declare it, not both`,
      );
    if (
      s === s.ownerDocument.documentElement ||
      s === s.ownerDocument.body ||
      s === s.ownerDocument.scrollingElement
    )
      throw new Error(
        "scroll owner: the document's own scroller cannot be owned (its room marker would be a child of <html>); every app pane scrolls inside the page",
      );
    if (this.madeMarker) s.prepend(this.marker);
    else if (s.firstElementChild !== this.marker)
      throw new Error(
        "scroll owner: the room marker must be its scroller's first child (its offset is from its place in the flow)",
      );
    owners.set(s, this);
    s.setAttribute(SCROLL_OWNED_ATTR, "");
    announceOwner(s, this);
    this.prevTop = s.scrollTop;
    const onScroll = () => this.onScroll();
    const onKey = (e: KeyboardEvent) => this.onActivationKey(e);
    const onMotion = () => this.loop();
    s.addEventListener("scroll", onScroll, { passive: true });
    s.addEventListener("keydown", onKey, { capture: true });
    // CSS transitions and animations announce themselves; el.animate does
    // not (declareLayoutMotion).
    s.addEventListener("transitionrun", onMotion);
    s.addEventListener("animationstart", onMotion);
    const onFocus = () => this.onFocusIn();
    s.addEventListener("focusin", onFocus);
    const win = s.ownerDocument.defaultView;
    const onHash = () => this.onHashChange();
    win?.addEventListener("hashchange", onHash);
    // On the window, capture: a Tab from focus outside the scroller moves
    // focus into it too. Runs before the scroller's own activation key, so
    // an Enter that acts clears it again.
    const onAnyKey = () => {
      this.keyedSinceAct = true;
    };
    win?.addEventListener("keydown", onAnyKey, { capture: true });
    this.stops.push(
      () => win?.removeEventListener("keydown", onAnyKey, { capture: true }),
      () => s.removeEventListener("focusin", onFocus),
      () => win?.removeEventListener("hashchange", onHash),
      () => s.removeEventListener("scroll", onScroll),
      () => s.removeEventListener("keydown", onKey, { capture: true }),
      () => s.removeEventListener("transitionrun", onMotion),
      () => s.removeEventListener("animationstart", onMotion),
      listenForReaderInput(s, (input, e) => this.onInput(input, e)),
      listenForNavigation(s, () => {
        this.intent({ t: "navigate" });
        this.reader.settle();
      }),
      watchMutations(
        s,
        {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["style", "hidden", "inert"],
        },
        (changes) => {
          if (this.ownChanges(changes)) return;
          if (filledContents(s, changes)) this.onFilledContents?.();
          this.queue();
        },
      ),
      () => this.initRead.cancel(),
    );
    this.initRead.queue();
  }

  /**
   * Undoes attach and forgets everything it learned: the same owner attaches
   * again (an `<Activity>` hidden and shown, StrictMode) and starts fresh from
   * the position the scroller has then.
   */
  detach(): void {
    this.endedClaim = null;
    // A hold this owner can no longer carry out ends here: its keep must
    // not wait for a reader it will never hear about.
    const end = this.restoreEnd;
    this.restoreEnd = null;
    end?.();
    for (const stop of this.stops.splice(0)) stop();
    this.epoch++;
    this.read.cancel();
    queuedOwners.delete(this);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    const s = this.scroller;
    if (this.anchoring !== null) s.style.overflowAnchor = this.anchoring;
    this.anchoring = null;
    if (this.madeMarker) this.marker.remove();
    s.removeAttribute(SCROLL_OWNED_ATTR);
    s.removeAttribute(UNANCHORED_ATTR);
    if (owners.get(s) === this) {
      owners.delete(s);
      announceOwner(s, null);
    }
    this.ready = false;
    this.viewTop = null;
    this.state = initialOwnerState();
    this.pending.clear();
    this.motions.clear();
    this.pressHeld = false;
    this.pressScrolls = false;
    this.reader.reset();
    this.lastWritten = null;
    this.unexplained = false;
    this.undone = null;
    this.unmoved = null;
    this.restoreEnd = null;
    this.onMode = null;
    this.modeShown = null;
  }

  /** The first read: take the position the scroller already has. */
  private init(): () => void {
    const s = this.scroller;
    const style = getComputedStyle(s);
    // No flaw: a grid scroller would give the marker a cell of its own.
    if (style.display.endsWith("grid"))
      throw new Error(
        "scroll owner: a grid scroller cannot be owned (its room marker would take a cell)",
      );
    // A column's row gap sits between the marker and the content; a row
    // flex puts the marker beside it, where no gap is vertical. Read once:
    // a scroller's gap does not change while it lives.
    const gap =
      style.display.endsWith("flex") &&
      style.flexDirection.startsWith("column") &&
      style.rowGap !== "normal" // `normal` is no gap in a flex box
        ? parseFloat(style.rowGap)
        : 0;
    // A restore asked before this first read (the reload keep attaches in
    // the same commit) stands: the position the scroller has is not it.
    if (generatesBox(s) && this.state.position.kind === "start") {
      const view = viewOf(s);
      const g = this.geometry(view);
      if (g.scrollTop > halfDevicePx(g)) {
        const first = candidate(
          firstOnScreen(s, this.marker, view),
          s,
          this.marker,
          view,
        );
        // Scrolled with nothing to anchor on: hold the offset it has,
        // never the start (which would write 0).
        this.state = step(this.state, {
          t: "restore",
          position: first ? anchorAt(first) : { kind: "held" },
        });
      }
    }
    this.ready = true;
    const epoch = this.epoch;
    return () => {
      if (epoch !== this.epoch) return;
      // What was asked before the first read (a restore) is carried out.
      this.syncAnchoring();
      this.queue();
      // In a flex scroller the marker's bottom margin takes back the gap.
      // Written even at 0: a sibling-margin class on the scroller
      // (`space-y-*`: a bottom margin on every child but the last) would
      // give the marker one, and with it room in the flow — the content
      // below it pushed down by that margin.
      this.marker.style.marginBottom = `${-gap}px`;
    };
  }

  /** Mutations that are only our own writes (the marker, the scroller's style). */
  private ownChanges(changes: MutationChanges): boolean {
    if (changes === "overflow") return false;
    return changes.every(
      (r) =>
        r.target === this.marker ||
        (r.target === this.scroller && r.type === "attributes"),
    );
  }

  // ── Triggers: they only queue ──

  /** Queue one reconcile in this frame's after-layout phase. */
  queue(): void {
    if (!this.ready) {
      // The first read not run yet: queued again if a looping phase dropped
      // it, never left waiting for a read that will not come.
      if (owners.get(this.scroller) === this) this.initRead.queue();
      return;
    }
    queuedOwners.add(this);
    this.read.queue();
  }

  /** Its reconcile's read: queued, its write not run yet, or idle. */
  get readState(): "idle" | "queued" | "writing" {
    return this.read.state;
  }

  /** One pass of the phase for this owner: wait, or read and correct. */
  private reconcilePass(): (() => void) | undefined {
    // **One nested owner after the other.** Every read of a pass runs
    // before any write, so two owners reading in one pass read the same
    // layout: an owner and the owner of a scroller nested in its own both
    // saw what the reader pressed move, and both corrected it — twice the
    // move, the other way. So an owner one it waits on (`waitsOn`) is still
    // pending (its read queued, or its write not run yet) reads in the next
    // pass of the phase (still before paint), after the other's write, and
    // keeps only what that one left. Which goes first follows what the outer
    // keeps. Mail's owned thread, too short to scroll, in the owned exhibit
    // stage: the stage kept the pressed "…" inside it, and both corrected a
    // 228 px unfold ("…" up 157–219 px, `mail-quoted-open-cold` 3 runs in 10
    // at 2x; task-1797551499-4s1a4k) — the thread first. Places' tag tree,
    // an overflowing owned scroller, under a header a pick grows: the stage
    // kept the tree as one box, the tree kept its row against its viewport
    // moving, and both scrolled 28 px (`tag-sidebar-pick`, 1 run in 10 at 2x
    // while inner owners always read first) — the stage first. A read the
    // phase drops (a loop) is idle at once: nothing waits on it.
    if (waitsOn(this)) {
      this.queue();
      return undefined;
    }
    return this.reconcileRead();
  }

  /** Reconcile at the next frame too (motion, a press claim). */
  private loop(): void {
    if (this.frame !== null || !this.ready) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.queue();
    });
  }

  motionStart(token: object): void {
    this.motions.add(token);
    this.queue();
    this.loop();
  }

  motionEnd(token: object): void {
    if (!this.motions.delete(token)) return;
    // Its last frame is laid out by the next phase: reconcile once more.
    this.queue();
  }

  // ── Reader input and navigation: the only intents ──

  private onInput(input: ReaderInput, e: Event): void {
    const now = performance.now();
    switch (input) {
      case "edit":
        this.pending.add("edit");
        // Not a scroll — but the scroll the browser makes for it (the caret
        // kept in view as they type) is theirs, not one to undo. Except at
        // the end of a follower: typing never leaves the end (the old
        // follower ignored edits).
        if (this.state.position.kind !== "end") this.arm();
        this.queue();
        return;
      case "find":
        this.intent({ t: "find" });
        this.arm();
        return;
      case "release":
        this.pressHeld = false;
        this.pressScrolls = false;
        this.reader.settle();
        return;
      case "drag":
        this.pressScrolls = true;
        this.intent({ t: "drag" });
        this.arm();
        return;
      case "press": {
        this.pressHeld = true;
        // Only a press that can scroll opens the reader window: a click on
        // content scrolls nothing until it drags.
        this.pressScrolls =
          e instanceof MouseEvent && pressCanScroll(this.scroller, e);
        if (this.pressScrolls) this.arm();
        const t = e.target;
        const el =
          t instanceof Element ? t : t instanceof Node ? t.parentElement : null;
        // A press on the scroller itself is its scrollbar: no element acted on.
        if (
          el !== null &&
          el !== this.scroller &&
          el !== this.marker &&
          this.scroller.contains(el)
        )
          this.act(el, now, true);
        return;
      }
      case "gesture":
      case "key":
        this.arm();
        if (e instanceof WheelEvent) this.redoUndone(e);
        return;
    }
  }

  /** Enter / Space on a control inside: the reader acts on it. */
  private onActivationKey(e: KeyboardEvent): void {
    if (e.key !== "Enter" && e.key !== " ") return;
    const t = e.target;
    if (!(t instanceof HTMLElement) || t === this.scroller) return;
    if (t.isContentEditable || t.matches("input, textarea, select")) return;
    this.act(t, performance.now(), true);
  }

  /**
   * The focus moved inside (Tab, a `focus()`): the browser scrolls the
   * focused element into view, and that scroll is the reader's — never
   * undone, except at the end of a follower, where nothing but reader
   * scroll input leaves the end — and except under a press claim: a focus
   * then is the press's own doing (the chat its toggle opens above it
   * focuses its editor), and the scroll that shows it would move what was
   * pressed (decision-ask-open at 1x: the toggle 68 px down). Only while no
   * key went down since the act: Tab is not a reader input
   * (reader-input's SCROLL_KEYS), so a Tab during a claim is told apart
   * here, and its focus scroll stays the reader's.
   */
  private onFocusIn(): void {
    if (this.state.position.kind === "end") return;
    if (this.state.press !== null && !this.keyedSinceAct) return;
    this.arm();
  }

  /**
   * A fragment navigation (`#id`) to an element inside: a navigation the
   * reader asked for. The browser's own jump may already have been read
   * as nobody's (its scroll event can land before `hashchange`), so it is
   * made again, announced.
   */
  private onHashChange(): void {
    const doc = this.scroller.ownerDocument;
    const hash = doc.defaultView?.location.hash ?? "";
    if (hash.length < 2) return;
    let id: string;
    try {
      id = decodeURIComponent(hash.slice(1));
    } catch (err) {
      if (err instanceof URIError) return; // not an id: nothing to reveal
      throw err;
    }
    const target = doc.getElementById(id);
    if (target === null || !this.scroller.contains(target)) return;
    this.reveal(target, { block: "start" });
  }

  private act(el: Element, now: number, reveal: boolean): void {
    if (!this.ready) return;
    this.keyedSinceAct = false;
    const s = this.scroller;
    // Pressed while a bounce draws the content displaced: its top read now
    // is not its layout's. Acted on once the bounce lets go.
    if (isBouncing(s)) {
      this.actWhenAtRest = { el, reveal };
      this.queue();
      return;
    }
    const view = viewOf(s);
    this.viewTop = view.top;
    this.intent({
      t: "act",
      now,
      reveal,
      sight: {
        geometry: this.geometry(view),
        pressed: candidate(actedBox(el, s), s, this.marker, view),
        // The pressed element always wins: the rest of the chain is not read.
        focusVisible: null,
        opener: null,
        firstOnScreen: null,
        contentTop: contentTopOf(s),
        pinHead: ((head) => (head === null ? null : seen(head, view)))(
          pinHeadOf(el, s, PIN_HEAD_ATTR),
        ),
      },
    });
  }

  private arm(): void {
    this.reader.arm();
  }

  /** The reader's window closed: a drive settles (no input, no scroll). */
  private onReaderClosed(): void {
    if (this.pressHeld) return; // the release arms it again
    if (this.state.drive === null) return;
    this.pending.add("settle");
    this.queue();
  }

  private onScroll(): void {
    const s = this.scroller;
    // During a drive every scroll we did not write is the reader's (a
    // navigation's own scroll events, momentum after the input). So is one
    // made while a frame inside holds the pointer or the focus: the wheel
    // or key behind it went to the frame's document, never to this one.
    // With none of these, the scroll is ours or nobody's (a clamp, the
    // browser's anchoring, an unannounced focus()): either way only a look,
    // and nothing is read here. The offset is read by the reconcile, after
    // layout: read at the event, it laid out the content the frame's
    // commit had changed, which the frame laid out again — a follower's own
    // write each frame of a stream paid two layouts of its whole column
    // (0.33 ms of 0.76 per frame with 1500 rows, `e2e/owner-profile.ts
    // --stage transcript --trace 1`).
    if (
      !this.pressScrolls &&
      !this.reader.open &&
      this.state.drive === null &&
      !inputUnheardIn(s)
    ) {
      this.unexplained = true;
      this.queue();
      return;
    }
    const top = s.scrollTop;
    const half = 0.5 / (window.devicePixelRatio || 1);
    const ours =
      this.lastWritten !== null && Math.abs(top - this.lastWritten) <= half;
    const prev = this.prevTop;
    this.prevTop = top;
    if (ours) return;
    const scrolled: Intent<Element> = {
      t: "reader-scroll",
      geometry: this.geometry(viewOf(s)),
      movedDown: top > prev,
    };
    // A scroll that leaves nothing (following, it landed at the end: the
    // browser's clamp) is no reader scroll: it must not keep their window
    // open for the next scroll nobody made. Only a look.
    if (step(this.state, scrolled) === this.state) {
      this.queue();
      return;
    }
    this.lastWritten = null;
    this.undone = null;
    this.intent(scrolled);
    this.reader.arm();
  }

  /**
   * A wheel heard after the reconcile that wrote back a scroll no reader
   * signal explained, though made before it (its `timeStamp`, the input's
   * own time): that scroll was the wheel's — the browser delivered it first
   * — and is made again, as the reader's. WebKit's scrolling thread scrolls,
   * then posts two unordered main-thread tasks: the rendering update that
   * fires `scroll` (and runs the reconcile) and the DOM `wheel`
   * (EventDispatcher.cpp, ThreadedScrollingTree.cpp); when the update ran
   * first, a notch was lost (task-1797555537-ilgm6l). Only a wheel: a scroll
   * key and a touch scroll after their event, never before. Only its delta,
   * on top of what the write left: the write's other correction (rows
   * measured above the anchor) stands. Only a scroll that IS the wheel's:
   * its distance (within a pixel; shorter only when it stopped at an
   * edge), the offset unmoved since, and no scroller inside able to take
   * it. Made-before alone is not enough: Chromium dispatches a wheel at its
   * next frame, often 100–340 ms after it was made on a heavy page
   * (Foundations), and scrolls only after — a stray scroll undone
   * meanwhile (a clamp, the browser's anchoring) is no wheel's.
   */
  private redoUndone(e: WheelEvent): void {
    const u = this.undone;
    this.undone = null;
    if (u === null || e.timeStamp > u.at) return;
    if (e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return;
    if (Math.sign(e.deltaY) !== Math.sign(u.by)) return;
    const s = this.scroller;
    if (s.scrollTop !== u.to) return;
    const short = Math.abs(e.deltaY) - Math.abs(u.by);
    if (Math.abs(short) > 1) {
      // Shorter than the wheel only where it stopped at an edge.
      const landed = u.to + u.by;
      const max = s.scrollHeight - s.clientHeight;
      if (short < 0 || (landed > 1 && landed < max - 1)) return;
    }
    if (innerTakes(e, s)) return;
    s.scrollTop = u.to + u.by;
    const top = s.scrollTop;
    // Its scroll event is ours; the state is the reader's scroll.
    this.lastWritten = top;
    this.prevTop = top;
    this.tellRegions();
    this.intent({
      t: "reader-scroll",
      geometry: this.geometry(viewOf(s)),
      movedDown: top > u.to,
    });
  }

  private intent(intent: Intent<Element>): void {
    this.state = step(this.state, intent);
    this.noticeRestoreEnd();
    this.noticeMode();
    this.syncAnchoring();
    this.queue();
    if (this.state.press !== null) this.loop();
  }

  // ── The reconcile ──

  private geometry(view: View): Geometry {
    const s = this.scroller;
    return {
      scrollTop: s.scrollTop,
      viewportHeight: view.bottom - view.top,
      scrollHeight: s.scrollHeight,
      devicePixelRatio: window.devicePixelRatio || 1,
    };
  }

  private restSight(view: View, geometry: Geometry): RestSight<Element> {
    const s = this.scroller;
    return {
      geometry,
      focusVisible: candidate(focusVisibleIn(s), s, this.marker, view),
      firstOnScreen: candidate(
        firstOnScreen(s, this.marker, view),
        s,
        this.marker,
        view,
      ),
    };
  }

  /** An anchor's top now: drawn, its keyed twin, or located; null when gone. */
  private topOf(el: Element, view: View): number | null {
    const drawn = this.drawnOf(el);
    if (drawn === null) return null;
    const top = drawn.box.getBoundingClientRect().top - view.top + drawn.plus;
    // Where it sits in its keyed row: a re-created twin is found by the
    // row's key, and must be measured where the element was, not at the
    // row's top.
    if (drawn.box === el) {
      const key = keyOf(el);
      if (key !== null && key.row !== el)
        this.inRow.set(
          el,
          top - (key.row.getBoundingClientRect().top - view.top),
        );
    }
    return top;
  }

  /**
   * Where `el` is drawn now: the box its top is read from, and what to add
   * to that box's top — itself, its keyed twin, or the windowed region
   * placing its key; null when gone. One resolver for what an owner keeps
   * (`topOf`) and what it tells the owners nested around it it keeps
   * (`anchorTarget`), so their order follows what the next read keeps.
   */
  private drawnOf(el: Element): { box: Element; plus: number } | null {
    if (el.isConnected) return generatesBox(el) ? { box: el, plus: 0 } : null;
    const key = keyOf(el);
    if (key === null) return null;
    const inRow = key.row === el ? 0 : this.inRow.get(el);
    // Never measured inside its row: where it was is unknown — gone (its
    // heir takes over), never the row's top.
    if (inRow === undefined) return null;
    const twin = this.scroller.querySelector(
      `[${key.attr}="${CSS.escape(key.key)}"]`,
    );
    if (twin !== null && generatesBox(twin)) return { box: twin, plus: inRow };
    for (const l of this.locators) {
      if (l.attr !== key.attr || !generatesBox(l.region)) continue;
      const offset = l.at(key.key);
      if (offset !== null) return { box: l.region, plus: offset + inRow };
    }
    return null;
  }

  /**
   * The windowed region `row` is drawn in, if one registered: the region
   * holding its box, else the region that places its key (`at`). A region
   * need not hold its rows: a windowed table's region is an empty marker at
   * the head of its rows, which are its grid's siblings (data-table).
   */
  private locatorOf(row: Element): Locator | null {
    for (const l of this.locators) if (l.region.contains(row)) return l;
    const key = keyOf(row);
    if (key === null || key.row !== row) return null;
    for (const l of this.locators)
      if (l.attr === key.attr && l.at(key.key) !== null) return l;
    return null;
  }

  /**
   * The first row on screen of a windowed region, and its offset in it — its
   * LAYOUT offset, from the region's own placement (`at`): never its rect,
   * which follows a transform (a fold sliding it, a dragged row), so a slide
   * would read as content moving and be written into the scroll.
   */
  private windowRow(view: View): WindowRow<Element> | null {
    if (this.locators.size === 0) return null;
    const first = firstOnScreen(this.scroller, this.marker, view);
    const key = first === null ? null : keyOf(first);
    if (key === null) return null;
    const l = this.locatorOf(key.row);
    if (l === null || l.attr !== key.attr) return null;
    const offset = l.at(key.key);
    return offset === null ? null : { ref: key.row, offset };
  }

  /** A windowed row's layout offset in its region now (`at`), drawn or not. */
  private offsetInWindow(row: Element): number | null {
    const key = keyOf(row);
    if (key === null) return null;
    const l = this.locatorOf(row) ?? this.locatorByAttr(key.attr);
    if (l === null) return null;
    return l.at(key.key);
  }

  private locatorByAttr(attr: string): Locator | null {
    for (const l of this.locators) if (l.attr === attr) return l;
    return null;
  }

  private reconcileRead(): (() => void) | undefined {
    const s = this.scroller;
    // Consumed by this reconcile, whatever it does: never by a later one
    // whose write had another cause.
    const unexplained = this.unexplained;
    this.unexplained = false;
    // No box (a hidden tab): nothing to measure, nothing to keep.
    if (!generatesBox(s)) return undefined;
    const view = viewOf(s);
    const g = this.geometry(view);
    // An unexplained scroll's event read nothing: the offset before it is
    // still the last one read.
    const scrolledBy = g.scrollTop - this.prevTop;
    this.prevTop = g.scrollTop;
    const now = performance.now();
    // A bounce draws the content displaced, its layout unmoved: nothing to
    // keep, and nothing read now is where the layout has it. What is queued
    // (a settle, an act) waits: the bounce's release puts the layers' styles
    // back (a mutation), and the reconcile after it reads the layout at rest.
    if (isBouncing(s)) return undefined;
    for (const t of [...this.pending])
      this.state = step(this.state, { t, sight: this.restSight(view, g) });
    this.pending.clear();
    if (this.actWhenAtRest !== null) {
      const { el, reveal } = this.actWhenAtRest;
      this.actWhenAtRest = null;
      if (s.contains(el)) {
        this.act(el, now, reveal);
        return undefined; // the act queued the reconcile that keeps it
      }
    }
    const motion = this.motions.size > 0 || layoutMotionRuns(s);
    const marker = this.marker;
    const viewMoved = this.viewTop === null ? 0 : view.top - this.viewTop;
    this.viewTop = view.top;
    const frame: Frame<Element> = {
      geometry: g,
      motion,
      held: this.pressHeld,
      now,
      viewMoved,
      topOf: (el) => this.topOf(el, view),
      precedingOf: (el) => {
        const p = precedingOf(el, s, marker);
        return p === null ? null : seen(p, view);
      },
      firstOnScreen: () =>
        candidate(firstOnScreen(s, marker, view), s, marker, view),
      windowRow: () => this.windowRow(view),
      offsetInWindow: (el) => this.offsetInWindow(el),
    };
    const { state, write } = reconcile(this.state, frame);
    // A claim this reconcile ended (it saw nothing move) may be revived
    // until the next frame is painted: a region placing its rows from its
    // own measurement (`placed`) can finish the layout it read — later in
    // this phase, or in the next frame's when the reconcile ran between
    // frames (a release's).
    // Only a claim that ended on a still frame: one that ran out at its cap
    // is over whatever moves next.
    if (
      this.state.press !== null &&
      state.press === null &&
      now < this.state.press.until
    ) {
      const ended = {
        press: this.state.press,
        position: this.state.position,
        after: state.position,
      };
      this.endedClaim = ended;
      const stop = watchPaintedFrames(
        () => undefined,
        () => {
          stop();
          if (this.endedClaim === ended) this.endedClaim = null;
        },
      );
    }
    this.state = state;
    this.noticeRestoreEnd();
    this.noticeMode();
    const position = state.position;
    // A drive's write keeps a windowed row, not the anchor: nothing of the
    // anchor's to check after it.
    const anchorTop =
      write?.kind === "top" &&
      position.kind === "anchor" &&
      state.drive === null
        ? this.topOf(position.target, view)
        : null;
    const again = state.press !== null || motion;
    const epoch = this.epoch;
    return () => {
      // Detached between the read and the write (a commit in this phase).
      if (epoch !== this.epoch) return;
      if (write !== null) {
        const to = this.write(write, anchorTop, g);
        // It put back a scroll nobody explained: input made before now and
        // heard later may explain it still (`redoUndone`).
        if (
          unexplained &&
          to !== null &&
          to !== g.scrollTop &&
          scrolledBy !== 0
        )
          this.undone = { at: now, by: scrolledBy, to };
      }
      this.syncAnchoring();
      this.noticeAnchor();
      if (again) this.loop();
    };
  }

  /** The offset it left, or null when it wrote nothing. */
  private write(
    write: ScrollWrite,
    anchorTop: number | null,
    g: Geometry,
  ): number | null {
    const s = this.scroller;
    const before = s.scrollTop;
    const px = write.kind === "top" ? write.px : s.scrollHeight;
    this.undone = null;
    if (this.unmoved?.from === before && this.unmoved.px === px) return null;
    s.scrollTop = px;
    const after = s.scrollTop;
    this.lastWritten = after;
    this.prevTop = after;
    this.unmoved = after === before ? { from: before, px } : null;
    if (after !== before) this.tellRegions();
    const position = this.state.position;
    if (anchorTop === null || position.kind !== "anchor") return after;
    // A correction is never repeated: the anchor must have followed it.
    const checked = afterWrite(this.state, {
      before,
      asked: px,
      applied: after - before,
      topBefore: anchorTop,
      topAfter: this.topOf(position.target, viewOf(s)),
      geometry: { ...g, scrollTop: after },
    });
    this.state = checked.state;
    if (checked.rewrite !== null) {
      s.scrollTop = checked.rewrite;
      this.lastWritten = s.scrollTop;
      this.prevTop = this.lastWritten;
      this.tellRegions();
    }
    return this.lastWritten;
  }

  /** Every windowed region draws for the offset just written, before paint. */
  private tellRegions(): void {
    for (const l of [...this.locators]) if (l.region.isConnected) l.wrote();
  }

  /** Phase 1: the browser's anchoring is off only while the owner holds a claim. */
  private syncAnchoring(): void {
    const s = this.scroller;
    // Held with no anchor: said on the scroller, so a layout the anchor walk
    // cannot read shows in the DOM (and to the e2e), not only as a scroll
    // that does not keep the reader's row.
    const unanchored = this.state.position.kind === "held";
    if (unanchored !== s.hasAttribute(UNANCHORED_ATTR))
      s.toggleAttribute(UNANCHORED_ATTR, unanchored);
    const claim = holdsClaim(this.state);
    if (claim && this.anchoring === null) {
      this.anchoring = s.style.overflowAnchor;
      s.style.overflowAnchor = "none";
    } else if (!claim && this.anchoring !== null) {
      s.style.overflowAnchor = this.anchoring;
      this.anchoring = null;
    }
  }

  /** A held offset the reader took over (or a navigation ended) is told so, once. */
  private noticeRestoreEnd(): void {
    const end = this.restoreEnd;
    if (end === null) return;
    if (this.state.position.kind === "offset" && this.state.drive === null)
      return;
    this.restoreEnd = null;
    end();
  }

  /** The follower is told its mode when it changes. */
  private noticeMode(): void {
    if (this.onMode === null || this.state.follow === null) return;
    const mode = followModeOf(this.state);
    if (mode === this.modeShown) return;
    this.modeShown = mode;
    this.onMode(mode);
  }

  /**
   * Where the element this owner keeps is drawn now, if it keeps one
   * (`waitsOn`): the anchor as its next read finds it (`drawnOf`), else its
   * heir.
   */
  anchorTarget(): Element | null {
    const p = this.state.position;
    if (p.kind !== "anchor") return null;
    const drawn =
      this.drawnOf(p.target) ??
      (p.handover === null ? null : this.drawnOf(p.handover.ref));
    return drawn?.box ?? null;
  }

  private noticeAnchor(): void {
    const p = this.state.position;
    const el = p.kind === "anchor" ? p.target : null;
    if (el === this.anchorShown) return;
    this.anchorShown = el;
    this.onAnchor?.(el);
  }

  // ── ScrollOwner ──

  reveal(target: HTMLElement, options?: ScrollChildIntoViewOptions): void {
    // scrollChildIntoView announces the navigation (the drive).
    scrollChildIntoView(this.scroller, target, options);
  }

  revealOffset(top: number, options?: { behavior?: ScrollBehavior }): void {
    announceNavigation(this.scroller);
    this.scroller.scrollTo({ top, behavior: options?.behavior ?? "auto" });
  }

  actOn(el: Element): void {
    if (!this.scroller.contains(el) || el === this.scroller)
      throw new Error("scroll owner: actOn an element outside its scroller");
    this.act(el, performance.now(), false);
  }

  locate(region: Element, window: WindowedRegion): LocatedRegion {
    if (!this.scroller.contains(region) || region === this.scroller)
      throw new Error("scroll owner: locate a region outside its scroller");
    const l: Locator = {
      region,
      attr: window.attr,
      at: (key) => window.at(key),
      wrote: () => window.wrote(),
    };
    this.locators.add(l);
    return {
      placed: () => {
        if (!this.locators.has(l)) return;
        const ended = this.endedClaim;
        // Revived only while nothing has changed the position since (a
        // follow, a restore, a reader's scroll): the same kind, keeping the
        // same element.
        if (
          ended !== null &&
          this.state.press === null &&
          this.state.drive === null &&
          samePosition(this.state.position, ended.after)
        )
          this.state = {
            ...this.state,
            press: ended.press,
            position: ended.position,
          };
        this.endedClaim = null;
        this.queue();
      },
      release: () => {
        this.locators.delete(l);
      },
    };
  }

  follow({
    threshold = 0,
    onMode,
    at = "end",
  }: FollowOptions = {}): FollowHandle {
    if (this.state.follow !== null) {
      // A follower stopped and started again in one commit (an effect run
      // again): its stop is not carried out yet.
      if (!this.pending.has("unfollow"))
        throw new Error("scroll owner: this scroller already has a follower");
      this.pending.delete("unfollow");
    }
    this.onMode = onMode ?? null;
    this.modeShown = null;
    this.intent({ t: "follow", threshold, at });
    const live = () => this.onMode === (onMode ?? null) && this.state.follow;
    return {
      jump: () => {
        if (live()) this.intent({ t: "jump" });
      },
      stop: () => {
        if (!live()) return;
        this.onMode = null;
        this.modeShown = null;
        this.pending.add("unfollow");
        this.queue();
      },
    };
  }

  /**
   * A persisted reading position put back (`useStickyScroll({ persist })`):
   * `el`'s top held `offset` px below the scroller's top as content settles
   * around it — the reader's row, not an offset. Internal to auto-scroll.
   */
  restoreRow(el: HTMLElement, offset: number): void {
    const s = this.scroller;
    const view = viewOf(s);
    const c = candidate(el, s, this.marker, view);
    if (c === null) return;
    const at = anchorAt(c);
    this.intent({
      t: "restore",
      position: {
        ...at,
        wantedTop: offset + s.getBoundingClientRect().top - view.top,
      },
    });
  }

  restore(px: number, { onEnd }: { onEnd?: () => void } = {}): () => void {
    this.restoreEnd = null;
    // An earlier hold's release queued an edit to end it at the next read:
    // it must not end this one.
    this.pending.delete("edit");
    this.intent({ t: "restore", position: { kind: "offset", px } });
    // Its own identity: the release of an older hold must not end this one.
    const token = () => onEnd?.();
    this.restoreEnd = token;
    return () => {
      if (this.restoreEnd !== token) return;
      this.restoreEnd = null;
      // Ends a held offset as an edit would: anchored on what shows (a
      // follower parked on it stays parked there; the keep's effect runs
      // again on a key change too, and the reader asked for no end).
      this.pending.add("edit");
      this.queue();
    };
  }
}

// ── React ───────────────────────────────────────────────────────────────────

/**
 * The end room's marker: 1px tall, pulled up by its own height (no room in
 * the flow), positioned so its bottom can sit on the room
 * (`auto-scroll/CLAUDE.md`, "A marker holds the end, not an amount": three
 * other designs failed). The owner moves it; nothing else does.
 */
const MARKER_STYLE: CSSProperties = {
  position: "relative",
  height: "1px",
  marginTop: "-1px",
  visibility: "hidden",
  pointerEvents: "none",
  overflowAnchor: "none",
};

function makeMarker(doc: Document): HTMLElement {
  const m = doc.createElement("div");
  m.setAttribute("aria-hidden", "true");
  m.setAttribute(SCROLL_ROOM_ATTR, "");
  Object.assign(m.style, MARKER_STYLE);
  return m;
}

/** Own `owner`'s scroller while mounted, with its size and place triggers. */
function useOwner(owner: Owner | null): void {
  useLayoutEffect(() => {
    if (owner === null) return;
    owner.attach();
    return () => owner.detach();
  }, [owner]);
  const region = useRef<Element | null>(null);
  const [anchor, setAnchor] = useState<{
    el: Element;
    /** The scroller's direct child holding it. */
    child: Element;
  } | null>(null);
  useLayoutEffect(() => {
    if (owner === null) return;
    return owner.watchAnchor((el) => {
      region.current = el;
      const child = el === null ? null : childOf(owner.scroller, el);
      setAnchor(el === null || child === null ? null : { el, child });
    });
  }, [owner]);
  // A `display: contents` child filled from empty: its children are
  // observed from now on (the observation is re-resolved).
  const [filled, setFilled] = useState(0);
  useLayoutEffect(() => {
    if (owner === null) return;
    return owner.watchFilledContents(() => setFilled((n) => n + 1));
  }, [owner]);
  // The scroller and its direct children: viewport and width changes,
  // content growing. Answered before paint (in the delivery's phase). A
  // `display: contents` child draws no box (its observation never fires):
  // its children stand for it. The room marker never resizes (it moves by
  // `top`); observed, so the scroller's own child list is always watched
  // (a scroller holding only `contents` children would otherwise never see
  // a box child arrive). One observation per child — what the owner costs
  // per rendering update grows with them (the browser checks every live
  // observation at each one: about 0.2 ms for 2000 rows, `e2e/owner-cost.ts`).
  useResizeObserver(
    () =>
      owner === null
        ? null
        : [owner.scroller, ...boxChildrenOf(owner.scroller)],
    () => owner?.queue(),
    { beforePaint: true, deps: [owner, filled] },
  );
  // Late layout inside a full-height child (no direct child resizes): every
  // box deciding where the anchor sits INSIDE the direct child holding it.
  // The direct children are the observation above; tracked from the
  // scroller, every anchor change walked every row above the anchor again
  // (a computed style and an observation each), once per reader settle —
  // 0.22 ms of script per wheel notch with 2000 rows (`e2e/owner-profile.ts`),
  // each row then observed twice.
  useScrollerPlacement(
    region,
    anchor === null || anchor.child === anchor.el ? null : anchor.child,
    () => owner?.queue(),
    anchor?.el ?? null,
  );
}

/**
 * A `display: contents` element standing in the scroller's direct children
 * (itself one, or inside one) gained children while it had none: every
 * element child it has now was just added. Read in the after-layout phase
 * (a mutation watch's run), where the computed style is free.
 */
function filledContents(scroller: Element, changes: MutationChanges): boolean {
  // Past the watch's record cap nothing says what changed: re-resolved. A
  // long list filling an empty `contents` child arrives one record per row,
  // so a big fill is exactly what overflows; rare, one re-observe is cheap.
  if (changes === "overflow") return true;
  // Per target, across records: React inserts children one record each.
  const added = new Map<Element, number>();
  for (const r of changes) {
    if (r.type !== "childList" || r.addedNodes.length === 0) continue;
    const t = r.target;
    if (!(t instanceof Element)) continue;
    let n = added.get(t) ?? 0;
    for (const a of r.addedNodes)
      if (a instanceof Element && a.parentNode === t) n++;
    added.set(t, n);
  }
  for (const [t, n] of added)
    if (n > 0 && n === t.childElementCount && standsInChildren(scroller, t))
      return true;
  return false;
}

/** `el` is a `display: contents` child of `scroller`, or in a chain of them. */
function standsInChildren(scroller: Element, el: Element): boolean {
  for (
    let n: Element | null = el;
    n !== null && n !== scroller;
    n = n.parentElement
  )
    if (getComputedStyle(n).display !== "contents") return false;
  return el !== scroller && scroller.contains(el);
}

/**
 * The direct child of `scroller` holding `el` (`el` itself when it is one),
 * or null when `el` is not inside it (a detached anchor).
 */
function childOf(scroller: Element, el: Element): Element | null {
  for (let n: Element | null = el; n !== null; n = n.parentElement)
    if (n.parentElement === scroller) return n;
  return null;
}

/**
 * An owned `<Scroll>`'s first child: the end room's marker, and the owner of
 * its parent scroller for as long as it is mounted. Rendered by css/scroll
 * (every vertical `<Scroll>` not declared unowned); anything else uses `useScrollOwner`.
 *
 * `keep` names the scroller's offset kept across a reload and a return to
 * its place (`useKeptScroll`; `instances` as there): the keep runs here, on
 * the owner this room attached — so only an owned scroller can ask for one,
 * and the keep never meets a scroller whose owner is gone
 * (report-1797879151-elraud: run on the element from `<Scroll>`, it met the
 * one React had just swapped out). The owner attaches in a child
 * (`AttachedOwner`): its layout effect runs before the keep's at mount, and
 * after the keep's cleanup at unmount and on hide (a keep leaving
 * mid-restore is told apart from one whose owner ended the hold). An owner
 * replaced while the room stays mounted would detach first (an update runs
 * a child's cleanup before its parent's), but none is: the owner is made
 * from the marker, which lives exactly as long as the room.
 */
export function OwnedScrollRoom({
  keep,
  instances,
}: {
  keep?: string;
  instances?: KeptInstances;
}): ReactNode {
  const [marker, setMarker] = useState<HTMLDivElement | null>(null);
  const owner = useMemo(() => {
    const scroller = marker?.parentElement;
    return marker && scroller ? new Owner(scroller, marker) : null;
  }, [marker]);
  useKeptScroll(owner, keep, instances);
  return (
    <>
      <div
        ref={setMarker}
        aria-hidden="true"
        {...{ [SCROLL_ROOM_ATTR]: "" }}
        style={MARKER_STYLE}
      />
      <AttachedOwner owner={owner} />
    </>
  );
}

/** Attaches `owner` (see `OwnedScrollRoom`); draws nothing. */
function AttachedOwner({ owner }: { owner: Owner | null }): null {
  useOwner(owner);
  return null;
}

/**
 * Own `el` (a scroller not drawn by `<Scroll>`): its room marker is prepended
 * as its first child while it is owned.
 */
export function useScrollOwner(el: HTMLElement | null): void {
  const owner = useMemo(() => (el === null ? null : new Owner(el, null)), [el]);
  useOwner(owner);
}
