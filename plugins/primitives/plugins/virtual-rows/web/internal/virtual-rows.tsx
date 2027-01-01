import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { describeElement } from "@plugins/primitives/plugins/css/plugins/viewport-overlay/web";
import { defineReportSink } from "@plugins/primitives/plugins/report-sink/core";
import { lineageOrigin } from "@plugins/primitives/plugins/ui-context/web";
import type { ClassName } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import {
  cn,
  railSpaceProps,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  defaultRangeExtractor,
  elementScroll,
  measureElement as measureRowElement,
  observeElementOffset,
  type Range,
  type Virtualizer,
  type VirtualItem,
} from "@tanstack/react-virtual";
import {
  findScrollParent,
  scrollChainBy,
  watchScrollOwner,
  type LocatedRegion,
  type ScrollOwner,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import {
  commitInPhase,
  layoutRead,
  runAsAfterLayout,
} from "@plugins/primitives/plugins/dom/plugins/after-layout/web";
import { generatesBox } from "@plugins/primitives/plugins/dom/plugins/box-presence/web";
import { usePageStylesApplied } from "@plugins/primitives/plugins/dom/plugins/page-styles/web";
import {
  useResizeObserver,
  useScrollerPlacement,
} from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import {
  useFocusReveal,
  useTabStopKey,
} from "@plugins/primitives/plugins/dom/plugins/focus-group/web";
import { useRowFold } from "@plugins/primitives/plugins/virtual-rows/plugins/row-fold/web";
import {
  clippingAncestors,
  deltaToShow,
  readVisibleSpan,
  scrollChain,
  type SpanAlign,
  type VisibleSpan,
} from "./visible-span";
import { useDrawnVirtualizer } from "./use-drawn-virtualizer";

/**
 * How far past the viewport a window draws, in px, on each side: the distance
 * a scroll can cover before a row it brings in is drawn. A distance, never a
 * row count — eight rows were 290 px of list rows but 1,840 px of gallery
 * lines, which drew every short section of a grouped gallery whole. The
 * window's rows are that distance in rows of the size the rows measured.
 */
export const OVERSCAN_PX = 320;

/** How far past its window a fold in flight draws (rows) — enough for any
 *  viewport's worth of rows sliding through, without drawing a whole subtree. */
const MAX_DRAW_PAST_END = 60;

/**
 * The attribute a measured row carries: its item KEY (`getKey`), which the
 * window looks its index up by. Never its index: a row stamped with its
 * position re-renders whenever a row above it comes or goes, which a memoized
 * row (data-table's) must not. A measured element without it throws.
 */
const VIRTUAL_KEY_ATTR = "data-virtual-key";

/** The props that mark a windowed row with its item key (`VIRTUAL_KEY_ATTR`),
 *  spread on the element given the window's measure ref. */
export function virtualKeyProps(key: string): {
  [VIRTUAL_KEY_ATTR]: string;
} {
  return { [VIRTUAL_KEY_ATTR]: key };
}

export interface VirtualRowsProps<T> {
  items: readonly T[];
  /** Estimated px per row; dynamic measurement refines it after mount. */
  estimateSize: number;
  /** Rows rendered beyond the viewport on each side. Default 8. */
  overscan?: number;
  getKey: (item: T, index: number) => string;
  /** Applied to each absolute-positioned row wrapper (e.g. horizontal inset). */
  itemClassName?: ClassName;
  /**
   * The key of the item to reveal (host-driven selection reveal): scrolled to
   * (align: auto — only when off-screen) once when it becomes the reveal key,
   * or once it first appears in `items`. Rows inserted or removed around it
   * later (a folder expanded above it) never scroll back to it.
   */
  revealKey?: string | null;
  /**
   * Item keys that must stay rendered even when scrolled out of the window.
   * They render at their true measured offset (so they're invisible off-screen
   * but remain in the DOM). The use case is an in-progress @dnd-kit drag whose
   * source row would otherwise unmount mid-gesture — unregistering its
   * draggable and cancelling the drop. Keep it pinned for the drag's duration.
   */
  keepMounted?: readonly string[];
  /**
   * Item key whose wrapper is lifted onto the `drag` z-layer. Each wrapper is
   * transformed, so it is its own stacking context and nothing inside it can
   * paint over a later sibling wrapper (or a sticky header); a row dragged
   * across its neighbours (sortable reorder) needs its wrapper lifted instead.
   * Pass the active drag id while a drag is in flight, nothing otherwise.
   */
  raisedKey?: string;
  /**
   * The open disclosures `items` were flattened under (a tree's expanded ids)
   * — present, a change of `items` that comes with a flip here FOLDS: revealed
   * rows grow in, hidden ones fold out, the rows below slide (`row-fold`).
   * Absent: the list has no disclosures and every change lands as is.
   */
  openKeys?: ReadonlySet<string>;
  /** Lines drawn in place of rows not listed yet (a lazy node's placeholder):
   *  rows that later land in their place fold in (`useRowFold`). */
  isStandIn?: (item: T) => boolean;
  /** What `items` is a window of (a view's filter, sort, search): while it
   *  holds, rows that only leave the list fold out (`useRowFold`). */
  query?: string;
  /** What of a row folding out the owner does not list elsewhere now
   *  (`useRowFold`'s `unlisted`). */
  unlisted?: (item: T) => T | null;
  /**
   * The focus-group stops an item draws, when they are not just the item's
   * own key: a row with stops drawn inside it (its attached rows, an open
   * fold's members). A key moving to any of them reveals the item, and the
   * tab stop being any of them keeps the item mounted. Default: the item's
   * key — the row is its own one stop.
   */
  focusKeys?: (item: T, index: number) => readonly string[];
  /**
   * One row. `drawn` is every row the list draws — `items` plus the rows
   * still folding away (`useRowFold`) — and `index` is `item`'s place in it,
   * so a row's look that depends on its neighbours is read from what is
   * drawn, never from `items` (a row folding out is in `drawn` only).
   */
  children: (item: T, index: number, drawn: readonly T[]) => ReactNode;
}

export interface UseVirtualRowsOptions<T> {
  items: readonly T[];
  /**
   * Estimated px per row — one size for every row, or a per-index size for rows
   * whose heights are known up front (e.g. laid-out systems of a score). Dynamic
   * measurement refines it after mount.
   */
  estimateSize: number | ((index: number) => number);
  /** Rows rendered beyond the viewport on each side. Default: as many as
   *  fill `OVERSCAN_PX` at the rows' measured size. */
  overscan?: number;
  getKey: (item: T, index: number) => string;
  /** The key of the item to reveal — once per key, never again on an index shift (see `VirtualRowsProps.revealKey`). */
  revealKey?: string | null;
  /** Item keys that must stay rendered even when scrolled out of the window. */
  keepMounted?: readonly string[];
  /**
   * The focus-group stops an item draws, when they are not just the item's
   * own key: a row with stops drawn inside it (its attached rows, an open
   * fold's members). A key moving to any of them reveals the item, and the
   * tab stop being any of them keeps the item mounted. Default: the item's
   * key — the row is its own one stop.
   */
  focusKeys?: (item: T, index: number) => readonly string[];
  /**
   * Rows drawn past the window's end on top of `overscan` — while a fold is
   * in flight, the rows it slides up through the viewport (or the ones it
   * pushes down out of it) must exist. Default 0.
   */
  drawPastEnd?: number;
}

export interface UseVirtualRowsResult {
  /** Attach to the element whose top marks the start of the virtual region;
   *  scrollMargin is measured from it. */
  measureRef: RefObject<HTMLDivElement | null>;
  virtualizer: Virtualizer<HTMLElement, Element>;
  virtualItems: VirtualItem[];
  totalSize: number;
  scrollMargin: number;
  /**
   * While the first row's real size is not known yet (the first commit, when
   * the window draws nothing — the virtualizer waits for its scroller): the
   * ref to put on one invisible render of `items[0]`, measured before paint
   * to become the estimate. `null` otherwise (render no probe).
   */
  probe: ((el: Element | null) => void) | null;
  /**
   * Scroll the row at `index` into view — through the box that really
   * scrolls it: the virtualizer's own command while the scroller bounds the
   * window, else the scroller and the clipping ancestors around it
   * (auto-scroll's `scrollChainBy`), since a scroll written to a scroller
   * that grows with its content moves nothing. Use it, never
   * `virtualizer.scrollToIndex`.
   */
  scrollToIndex: (
    index: number,
    options?: { align?: SpanAlign; behavior?: ScrollBehavior },
  ) => void;
}

/**
 * Where the region starts in its scroller's content, or `null` while it has
 * no box (it sits under `display: none` — a collapsed section that keeps its
 * rows mounted): its rect is then all zeros, which reads as a margin, and
 * every row "above the reader" — so opening the section scrolled the list by
 * each row's first real size (the Queue sidebar's header jumping up by
 * 4 × 32 px). No box, no margin.
 */
function regionMargin(sizer: Element, scroller: Element): number | null {
  if (!generatesBox(sizer)) return null;
  return (
    sizer.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top +
    scroller.scrollTop
  );
}

const NO_ITEMS: VirtualItem[] = [];

/**
 * A window whose scroller is taller than the screen and spans far more rows
 * than a screen (see `unboundedOverdraw`): its scroller grows with its
 * content. The window draws only the visible part (`visible-span`); this is
 * the host's layout bug, reported for its owner. Plain data — a report is a POST, read long after the elements
 * are gone.
 */
export interface UnboundedWindowFault {
  /** Where the list is written: the innermost UI-context node above it
   *  (`lineageOrigin`), the one stable name a generic list has. */
  origin?: string;
  /** The full lineage path (per-instance ids: never fingerprinted). */
  originPath?: string;
  /** The innermost region it sits in (`apps.places.places-map#pane`): what
   *  tells apart two hosts of one generic list contribution. */
  region?: string;
  /** The scroller, described (`div.overflow-auto.part-reset…`). */
  scroller: string;
  /** Rows the scroller's own box spans (what it would draw unclipped), out
   *  of the list's rows. */
  rows: number;
  items: number;
  /** The drawn rows' extent, the scroller's viewport and the screen, in px. */
  extent: number;
  viewportHeight: number;
  screenHeight: number;
  /** The whole finding as one sentence, with what to do. */
  message: string;
}

/**
 * Where an unbounded window goes. A primitive never imports `reports`:
 * `reports/unbounded-window` drains it into a filed report. Never
 * `reportError` — an error event raised inside a click's dispatch (a click
 * that mounts the list) reads as the click failing and toasts the user, and
 * every window would share one crash fingerprint.
 */
export const unboundedWindowReportSink = defineReportSink<UnboundedWindowFault>(
  "primitives/plugins/virtual-rows:unboundedWindowReportSink",
);

/**
 * Whether the rows a scroller's own client box spans (`drawn`: virtual-core's
 * range for it, before the visible span clips it) show it does not bound
 * them: the
 * scroller's viewport is taller than the screen (no box that scrolls can be
 * — a bounded one is clipped by the screen), AND the rows it drew span more
 * than a screen beyond what a screen-high viewport plus the overscan draws on
 * both sides. Both, so a list whose rows all fit in a tall box draws nothing
 * wasted and passes, and a bounded window with a large caller overscan
 * (a score's systems, 4 of them) never trips on its viewport. Pinned
 * (`keepMounted`) rows sit anywhere and are left out. `null` when bounded.
 */
export function unboundedOverdraw({
  viewportHeight,
  screenHeight,
  drawn,
  pinned,
}: {
  viewportHeight: number | null;
  screenHeight: number;
  drawn: readonly VirtualItem[];
  pinned: readonly number[];
}): {
  rows: number;
  extent: number;
  viewportHeight: number;
  screenHeight: number;
} | null {
  if (viewportHeight === null || screenHeight <= 0) return null;
  if (viewportHeight <= screenHeight) return null;
  let first: VirtualItem | null = null;
  let last: VirtualItem | null = null;
  let rows = 0;
  for (const item of drawn) {
    if (pinned.includes(item.index)) continue;
    rows++;
    if (first === null || item.start < first.start) first = item;
    if (last === null || item.end > last.end) last = item;
  }
  if (first === null || last === null) return null;
  const extent = last.end - first.start;
  if (extent <= 2 * screenHeight + 2 * OVERSCAN_PX) return null;
  return { rows, extent, viewportHeight, screenHeight };
}

/**
 * Whether a window's region — `[top, bottom)` in its scroller's content
 * coordinates — lies within `OVERSCAN_PX` of the scroller's visible box
 * (`offset`, `height`).
 */
function regionNear(
  top: number,
  bottom: number,
  offset: number,
  height: number,
): boolean {
  return bottom > offset - OVERSCAN_PX && top < offset + height + OVERSCAN_PX;
}

/**
 * The rows of `drawn` a window draws inside `span` (an unbounded scroller's
 * visible part, see `visible-span`): those within `OVERSCAN_PX` of it, plus
 * `drawPastEnd` rows past the last (a fold in flight), plus the pinned ones.
 * `drawn` is virtual-core's range for the scroller's whole client box.
 */
function rowsInSpan(
  drawn: readonly VirtualItem[],
  span: VisibleSpan,
  pinned: readonly number[],
  drawPastEnd: number,
): VirtualItem[] {
  const top = span.top - OVERSCAN_PX;
  const bottom = span.bottom + OVERSCAN_PX;
  // An empty span (scrolled out of every clip) draws no row.
  const empty = span.bottom <= span.top;
  const out: VirtualItem[] = [];
  let pastEnd = -1;
  for (const item of drawn) {
    if (!empty && item.end > top && item.start < bottom) {
      out.push(item);
      pastEnd = drawPastEnd;
    } else if (pastEnd > 0) {
      out.push(item);
      pastEnd--;
    } else if (pinned.includes(item.index)) {
      out.push(item);
    }
  }
  return out;
}

/** Whether two spans draw the same rows of `drawn` (a scroll that moves
 *  inside the overscan re-renders nothing). Every index, not the ends:
 *  pinned rows on both sides would hide a change between them. */
function sameRows(
  a: readonly VirtualItem[],
  b: readonly VirtualItem[],
): boolean {
  return (
    a.length === b.length && a.every((item, i) => item.index === b[i]!.index)
  );
}

/**
 * Headless windowing engine shared by `VirtualRows` and the data-table body.
 * Discovers the scroll container at runtime (`findScrollParent`) rather than
 * threading it in, so windowing works whether the consumer owns its scroll
 * (surface mode) or is embedded inside a larger scroller. When the region does
 * not start at the top of that scroller (a toolbar / tab strip sits above it),
 * `scrollMargin` offsets the windowing by the measured gap. When that scroller
 * grows with its content instead of bounding it, the window draws the part of
 * it that shows (`visible-span`), never the whole box.
 */
export function useVirtualRows<T>({
  items,
  estimateSize,
  overscan: overscanRows,
  getKey,
  revealKey,
  keepMounted,
  focusKeys,
  drawPastEnd = 0,
}: UseVirtualRowsOptions<T>): UseVirtualRowsResult {
  "use no memo";
  // "use no memo" -- @tanstack/react-virtual returns a mutable Virtualizer whose state mutates outside React's render cycle (incompatible-library); compiling it risks stale windowed rows.
  const measureRef = useRef<HTMLDivElement>(null);
  // The scroller, with the viewport size it had when found: handed to the
  // virtualizer as its `initialRect`, so the first render that enables it
  // already draws the window. Without it the virtualizer computes an empty
  // range (a 0 px viewport) and re-renders itself once its observer reports
  // the size — one more commit, and one more forced layout, per window that
  // mounts (a search result set crossing a windowing threshold).
  const [scroller, setScroller] = useState<{
    el: HTMLElement;
    rect: { width: number; height: number };
  } | null>(null);
  const scrollEl = scroller?.el ?? null;
  const [scrollMargin, setScrollMargin] = useState(0);
  // The first commit renders no window (the virtualizer waits for its
  // scroller), so the caller renders one invisible probe of a real row
  // instead (`probe`), measured here before paint: the window's first
  // estimate is the height rows really have under the current theme, not a
  // constant. A wrong one misplaces every not-yet-measured row above the
  // viewport — a list that becomes windowed while scrolled (a tree opening a
  // big folder, a table growing past its windowing threshold) would shift
  // its visible rows by the accumulated error.
  const probeRef = useRef<Element | null>(null);
  const setProbe = useCallback((el: Element | null) => {
    probeRef.current = el;
  }, []);
  const [probedSize, setProbedSize] = useState<number | null>(null);
  useLayoutEffect(() => {
    const probe = probeRef.current;
    if (probe === null) return;
    const height = probe.getBoundingClientRect().height;
    if (height > 0) setProbedSize(height);
  }, []);
  // The size the first row measured had — the estimate for every row not
  // measured yet (see `estimateSize` below). A box, not state: it is read by
  // the virtualizer, never rendered.
  const [learnedSize] = useState<{ size: number | null }>(() => ({
    size: null,
  }));
  // The items `scrollMargin` was last measured with (see the adjustment gate
  // below the virtualizer).
  const [marginItems, setMarginItems] = useState<readonly T[] | null>(null);
  // Whether the region was near the viewport in the last COMMITTED render
  // (written in a layout effect below): a scroll or resize re-renders the
  // window when its answer differs from what is drawn. Never a state of its
  // own — one seeded `true` missed the crossing of a window that mounted
  // far (nothing else re-renders a far window: its range sits at its edge).
  const drawnNear = useRef<boolean | null>(null);
  const [, renderNear] = useReducer((n: number) => n + 1, 0);
  // What the scroller shows when it does not bound the window (it grows with
  // its content): the span of its content inside every box that clips it and
  // the screen (`visible-span`). `null` while it bounds the window — its own
  // client box shows, and virtual-core's range is the window. Measured with
  // the scroller at mount, then after layout on a resize of the scroller (or,
  // while unbounded, of a clip) and on a scroll of any of them.
  const [span, setSpan] = useState<VisibleSpan | null>(null);
  // The scroller's scroll owner (auto-scroll), when it has one: then the
  // owner is its one writer, and the window writes nothing itself (see
  // `scrollToFn` below). Held in a ref too, set by the watch itself: an
  // owner attaching in a layout effect is known to `scrollToFn` before the
  // re-render it causes.
  const [owner, setOwner] = useState<ScrollOwner | null>(null);
  const ownerRef = useRef<ScrollOwner | null>(null);
  // Commands in flight (`scrollToIndex` until its `onSettled`): on an owned
  // scroller, a write that is not one is virtual-core's attach write of the
  // offset it just read.
  const commands = useRef(0);
  // virtual-core's own offset callback (`observeElementOffset`): the owner's
  // writes are handed to it in the frame they are made.
  const offsetChanged = useRef<
    ((offset: number, isScrolling: boolean) => void) | null
  >(null);
  // A row virtual-core's own ResizeObserver just measured, on an owned
  // scroller (`measureElement` below): its re-placement is committed in
  // that delivery, as part of the after-layout phase (`onChange`).
  const observedRow = useRef<Element | null>(null);
  const [, placeRows] = useReducer((n: number) => n + 1, 0);
  // This window as its owner keeps it (`owner.locate`, below).
  const locatedRef = useRef<LocatedRegion | null>(null);

  // Indexes of the pinned (keepMounted) items. Empty (cheap early-out) whenever
  // nothing is pinned, which is the common, non-dragging case.
  const pinnedIndexes = useMemo(() => {
    if (!keepMounted || keepMounted.length === 0) return [];
    const want = new Set(keepMounted);
    const out: number[] = [];
    items.forEach((item, i) => {
      if (want.has(getKey(item, i))) out.push(i);
    });
    return out;
  }, [keepMounted, items, getKey]);

  // Where each item key sits in `items`: a row is found by the key it
  // carries (`VIRTUAL_KEY_ATTR`), so it never has to carry its position.
  const indexByKey = useMemo(() => {
    const out = new Map<string, number>();
    items.forEach((item, i) => {
      const key = getKey(item, i);
      // Two rows under one key would measure as one (and share a React key).
      if (out.has(key))
        throw new Error(`Two windowed rows share the key ${key}`);
      out.set(key, i);
    });
    return out;
  }, [items, getKey]);
  // Which item draws each focus key (a stop inside a row is reached through
  // its row). Without `focusKeys`, every item draws its own key alone.
  const itemOfFocusKey = useMemo(() => {
    if (focusKeys === undefined) return null;
    const out = new Map<string, number>();
    items.forEach((item, i) => {
      for (const key of focusKeys(item, i)) out.set(key, i);
    });
    return out;
  }, [items, focusKeys]);
  const indexOfFocusKey = useCallback(
    (key: string): number | undefined =>
      itemOfFocusKey === null ? indexByKey.get(key) : itemOfFocusKey.get(key),
    [itemOfFocusKey, indexByKey],
  );

  // The enclosing focus group's tab stop (`focus-group`): the row focus is on,
  // or comes back to on Tab. It stays mounted while scrolled away, like a
  // pinned row — unmounted, focus would fall to the body mid-scroll and the
  // list would have no tab stop. Read when the range is computed, never
  // subscribed: a focus move re-renders no window (the row it moves to is
  // mounted already).
  const tabStop = useTabStopKey();
  // The tab stop the group asked this window to draw (`keep`: it moved to a
  // row not drawn, with no scroll to recompute the range). A fresh object per
  // ask, so asking again re-renders; pinned while it is still the tab stop.
  const [kept, setKept] = useState<{ key: string } | null>(null);
  // Where the tab stop's row is, read when the range is computed (focus moves
  // between drawn rows re-render no window).
  const tabStopIndex = (): number | undefined => {
    const key = tabStop.get();
    return key === null ? undefined : indexOfFocusKey(key);
  };
  const latestTabStopIndex = useLatestRef(tabStopIndex);
  const pinnedNow = (): readonly number[] => {
    const index = tabStopIndex();
    if (index === undefined || pinnedIndexes.includes(index))
      return pinnedIndexes;
    return [...pinnedIndexes, index];
  };

  // Force the pinned indexes into the rendered range on top of the windowed
  // range, so a pinned row stays mounted (at its real offset) even far outside
  // the viewport — and the focus group's tab stop row with them.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const base = defaultRangeExtractor(
        drawPastEnd === 0
          ? range
          : {
              ...range,
              endIndex: Math.min(range.count - 1, range.endIndex + drawPastEnd),
            },
      );
      const tabStopAt = latestTabStopIndex.current();
      const keptAt =
        kept !== null && tabStop.get() === kept.key
          ? indexOfFocusKey(kept.key)
          : undefined;
      const extra = [tabStopAt, keptAt].filter(
        (i): i is number => i !== undefined,
      );
      if (pinnedIndexes.length === 0 && extra.length === 0) return base;
      const set = new Set(base);
      for (const i of [...pinnedIndexes, ...extra]) {
        if (i >= 0 && i < items.length) set.add(i);
      }
      return [...set].sort((a, b) => a - b);
    },
    [
      latestTabStopIndex,
      kept,
      tabStop,
      indexOfFocusKey,
      pinnedIndexes,
      items.length,
      drawPastEnd,
    ],
  );

  // Resolve the scroll container and the region's offset within it once mounted
  // (refs are attached by layout-effect time) and the page's stylesheet applies
  // (before it, no ancestor scrolls yet: a tab loaded in the background mounts
  // first, and the container would be the document). A layout effect runs before
  // paint, so the windowed rows appear without a blank frame. Everything the
  // window needs is measured here, in one layout read, and set in one batch:
  // the next commit draws the final window (the margin's items too — the
  // resize observer's first measure, below, then changes nothing).
  const styled = usePageStylesApplied();
  useLayoutEffect(() => {
    const sizer = measureRef.current;
    if (!sizer || !styled) return;
    const parent = findScrollParent(sizer);
    // In this same read: the first window drawn is already the visible
    // part's — an unbounded scroller's every row is never drawn, even once.
    setSpan(readVisibleSpan(parent, clippingAncestors(parent)));
    setScroller({
      el: parent,
      // What virtual-core's own rect observer reads (`clientWidth/Height`).
      rect: { width: parent.clientWidth, height: parent.clientHeight },
    });
    // A region with no box yet (mounted in a collapsed section) has no
    // margin: it is measured when its box appears (the observer below).
    const margin = regionMargin(sizer, parent);
    if (margin !== null) {
      setScrollMargin(margin);
      setMarginItems(items);
    }
    // Mount only (once styled): later changes are the resize observer's (below).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the items the mount measured the margin for; every later items change is re-measured by the observer
  }, [styled]);

  // The region's offset moves whenever content ABOVE it changes height — with
  // the rows (a paged list's far pages swapped for a placeholder before it,
  // or back) or without them (another section's placeholders above this
  // one). So it is re-measured in the commit that changes the items (before
  // paint) and whenever a box that decides it resizes or is replaced
  // (`useScrollerPlacement`: every ancestor below the scroller and what is
  // laid out before the region at each level), and the window keeps tracking
  // the rows it draws rather than where they started. Every window of one
  // scroller (a grouped list: one per group) shares one observer over those
  // boxes — never one per window over the boxes above it.
  useScrollerPlacement(
    measureRef,
    scrollEl,
    () => {
      const sizer = measureRef.current;
      if (!sizer || scrollEl === null) return;
      const margin = regionMargin(sizer, scrollEl);
      // The region lost its box (its section collapsed): the margin is not
      // known until it has one again, and no size learned meanwhile scrolls
      // the reader (the adjustment gate below). Its box coming back resizes
      // an ancestor the scroller's tracker watches, which measures it then.
      if (margin === null) {
        setMarginItems(null);
        return;
      }
      setScrollMargin((prev) => (prev === margin ? prev : margin));
      setMarginItems(items);
    },
    items,
  );

  useLayoutEffect(() => {
    if (scrollEl === null) return;
    return watchScrollOwner(scrollEl, (next) => {
      ownerRef.current = next;
      // The gate is set in render from `owner`: until that re-render, an
      // owner already writes — so the adjustment goes off with it, now.
      if (next !== null)
        // eslint-disable-next-line react-hooks/immutability -- the virtualizer is a mutable instance by design (virtual-core sets its own fields outside render, and the window sets these on it); this hook is uncompiled ("use no memo") — see useDrawnVirtualizer.
        latestVirtualizer.current.shouldAdjustScrollPositionOnItemSizeChange =
          () => false;
      setOwner(next);
    });
  }, [scrollEl]);

  // The size a row has (measured, else probed, else the caller's guess): what
  // the default overscan distance is counted in.
  const rowSize =
    learnedSize.size ??
    probedSize ??
    (typeof estimateSize === "number" ? estimateSize : estimateSize(0));

  // Re-renders only when the rows drawn or the extent change — never on an
  // `isScrolling` flip (`useDrawnVirtualizer`).
  const virtualizer = useDrawnVirtualizer({
    count: items.length,
    // Off until the scroller is known. The virtualizer WRITES its initial offset
    // to the scroller the moment it attaches, and caches that offset the first
    // time it renders enabled — so it must not render enabled before it can
    // read where the scroller already is. Otherwise a list that becomes
    // windowed inside an already-scrolled container (a tree opening a folder
    // past its windowing threshold) is thrown back to the top.
    enabled: scrollEl !== null,
    getScrollElement: () => scrollEl,
    initialOffset: () => scrollEl?.scrollTop ?? 0,
    initialRect: scroller?.rect,
    // One size for every row: the size the first row measured turned out to
    // have, once one did — `estimateSize` is only a first guess (the table's
    // constant). A wrong estimate is paid every time the window reaches a
    // row it never drew: the rows below it shift by the difference, and one
    // first drawn above the reader (a step longer than the overscan) has the
    // virtualizer scroll by the difference — the reader sees the list jolt
    // by it, a row at a time (measured: 5 px per row, a 36 px guess for 31 px
    // table rows, tens of px per step).
    estimateSize:
      typeof estimateSize === "number"
        ? () => learnedSize.size ?? probedSize ?? estimateSize
        : estimateSize,
    measureElement: (el, entry, instance) => {
      // The delivery's own notify runs in this callback: a batch that
      // notifies nothing leaves no row behind for a later change.
      if (entry !== undefined && ownerRef.current !== null) {
        if (observedRow.current === null)
          queueMicrotask(() => {
            observedRow.current = null;
          });
        observedRow.current = el;
      }
      const size = measureRowElement(el, entry, instance);
      // A row with no box (its section collapsed, the rows kept mounted)
      // measures 0, which is not its size: it keeps the one it has, so the
      // region keeps its extent and opening it changes no row's size.
      if (size === 0 && !generatesBox(el)) {
        const index = instance.indexFromElement(el);
        return (
          instance.measurementsCache[index]?.size ??
          instance.options.estimateSize(index)
        );
      }
      // eslint-disable-next-line react-hooks/immutability -- the virtualizer is a mutable instance by design (virtual-core sets its own fields outside render, and the window sets these on it); this hook is uncompiled ("use no memo") — see useDrawnVirtualizer.
      if (learnedSize.size === null && size > 0) learnedSize.size = size;
      return size;
    },
    overscan: overscanRows ?? Math.max(1, Math.ceil(OVERSCAN_PX / rowSize)),
    getItemKey: (index) => getKey(items[index]!, index),
    rangeExtractor,
    scrollMargin,
    // On a scroller the scroll owner owns, every write goes through it: a
    // command's (`scrollToIndex`, and each of its re-landings as rows above
    // the target are measured) is a navigation (`revealOffset`); the attach
    // write puts back the offset just read, so it is dropped (the owner's
    // position stands); and a size adjustment cannot happen — it is off
    // there (below). Unowned: virtual-core's own write.
    scrollToFn: (offset, options, instance) => {
      const o = ownerRef.current;
      if (o === null) {
        elementScroll(offset, options, instance);
        return;
      }
      // No flaw: the gate is off on an owned scroller from the moment the owner is known (set with `ownerRef`); this asserts it held.
      if (options.adjustments)
        throw new Error(
          "virtual-rows: a size adjustment on a scroller the scroll owner owns — the owner keeps the reader's row; the window must not compensate",
        );
      if (commands.current === 0) return;
      o.revealOffset(offset, {
        behavior: options.behavior === "smooth" ? "smooth" : "auto",
      });
    },
    // On an owned scroller, a row measured by virtual-core's own observer
    // re-places the rows below it in the same frame, before paint: committed
    // inside the after-layout phase, so the owner's reconcile of that frame
    // sees the rows where they are drawn. Left to virtual-core's render
    // (not sync when nothing was adjusted — and nothing is, there), they
    // moved a task later, after the owner's reconcile: what the reader
    // pressed moved down by the growth of every row above it, and the owner
    // re-anchored on the first row on screen (window-grow-above, +112 px).
    onChange: (_instance, sync) => {
      const row = observedRow.current;
      observedRow.current = null;
      if (row === null || sync) return;
      runAsAfterLayout(() => {
        commitInPhase(placeRows);
        locatedRef.current?.placed();
      }, [row]);
    },
    observeElementOffset: (instance, cb) => {
      offsetChanged.current = cb;
      const stop = observeElementOffset(instance, cb);
      return () => {
        if (offsetChanged.current === cb) offsetChanged.current = null;
        stop?.();
      };
    },
  });

  // The commit that changes the items renders the window against the margin
  // measured for the OLD items — the margin is re-measured in that commit's
  // layout phase, after the rows it drew were measured. When content above
  // changed with the items (a page of rows above released into a
  // placeholder), that window is a page away from the viewport, and its rows,
  // measured for the first time, sit "above the scroll offset" by the
  // stale numbers: the virtualizer would scroll to compensate for rows that
  // are not above the reader at all — from its own cached offset, which a
  // scroll not yet reported to it makes the offset BEFORE that scroll, so it
  // scrolled the reader back by the whole step (−700 px, measured). Until
  // the margin is measured for the items drawn, a size it learns adjusts
  // nothing; the window is redrawn at the true margin before paint.
  // On an owned scroller never: the owner keeps the reader's row — by its
  // key at rest, by its offset in this region while the reader scrolls
  // (auto-scroll's scroll owner) — and a second compensation would move it
  // twice.
  // eslint-disable-next-line react-hooks/immutability -- the virtualizer is a mutable instance by design (virtual-core sets its own fields outside render, and the window sets these on it); this hook is uncompiled ("use no memo") — see useDrawnVirtualizer.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange =
    owner === null && marginItems === items ? undefined : () => false;
  const latestVirtualizer = useLatestRef(virtualizer);
  // Every index virtual-core reads off a row element (its ref callback, its
  // ResizeObserver entries) comes from the row's key, looked up in the items
  // of the latest render — set here, like the options `useVirtualizer` sets
  // in render. A row whose key left the items is out of range (-1), as a
  // stale `data-index` was.
  // eslint-disable-next-line react-hooks/immutability -- the virtualizer is a mutable instance by design (virtual-core sets its own fields outside render, and the window sets these on it); this hook is uncompiled ("use no memo") — see useDrawnVirtualizer.
  virtualizer.indexFromElement = (node) => {
    const key = node.getAttribute(VIRTUAL_KEY_ATTR);
    if (key === null)
      throw new Error(
        `A windowed row was measured without its ${VIRTUAL_KEY_ATTR} (its item key)`,
      );
    return indexByKey.get(key) ?? -1;
  };

  // The reveal is keyed on the item, not its index: an index shift (rows
  // inserted above it — a folder expanded while the selected row is scrolled
  // away) is the reader browsing, never a reason to scroll back to it. The key
  // last revealed is remembered so each one is revealed exactly once — when
  // it becomes the reveal key, or when it first appears (a selection whose row
  // loads later).
  const scrollToIndex = useCallback(
    (
      index: number,
      options: { align?: SpanAlign; behavior?: ScrollBehavior } = {},
    ) => {
      if (scrollEl === null) return;
      const align = options.align ?? "auto";
      // A command is in flight until it settles: its writes are navigations
      // (`scrollToFn`).
      const command = (): void => {
        commands.current++;
        virtualizer.scrollToIndex(index, {
          align,
          behavior: options.behavior === "smooth" ? "smooth" : "auto",
          onSettled: () => {
            commands.current--;
          },
        });
      };
      if (span === null) {
        command();
        return;
      }
      // The scroller grows with its content: its own scroll moves nothing.
      // Read where the content shows now (an imperative call, not a frame's
      // work) and scroll the boxes that move it.
      const clips = clippingAncestors(scrollEl);
      const now = readVisibleSpan(scrollEl, clips);
      const item = virtualizer.measurementsCache[index];
      if (now === null || item === undefined) {
        command();
        return;
      }
      scrollChainBy(
        scrollChain(scrollEl, clips),
        deltaToShow(now, item.start, item.end, align),
        options.behavior,
      );
    },
    [scrollEl, span, virtualizer],
  );

  // A focus group's key that moves to a row this window is not drawing
  // scrolls it in; the row's stop focuses itself when it mounts.
  useFocusReveal({
    has: (key) => indexOfFocusKey(key) !== undefined,
    reveal: (key) => scrollToIndex(indexOfFocusKey(key)!, { align: "auto" }),
    keep: (key) => setKept({ key }),
    element: () => measureRef.current,
  });

  const revealedKey = useRef<string | null>(null);
  const revealIndex =
    revealKey == null
      ? -1
      : items.findIndex((item, i) => getKey(item, i) === revealKey);
  useEffect(() => {
    if (revealKey == null) {
      revealedKey.current = null;
      return;
    }
    if (scrollEl === null || revealIndex < 0) return;
    if (revealedKey.current === revealKey) return;
    revealedKey.current = revealKey;
    scrollToIndex(revealIndex, { align: "auto" });
  }, [scrollEl, revealKey, revealIndex, scrollToIndex]);

  // An owned scroller keeps the reader's row by its key: this region places
  // a row it does not draw (an anchor the window stopped drawing), and draws
  // for each of the owner's writes in the frame it is made — read at the next
  // scroll event instead, a write past the overscan would paint a blank band
  // first. Called in the owner's after-layout pass, inside its commit, so
  // the rows render before paint.
  const latestAt = useLatestRef((key: string): number | null => {
    const index = indexByKey.get(key);
    const item =
      index === undefined ? undefined : virtualizer.measurementsCache[index];
    return item === undefined
      ? null
      : item.start - virtualizer.options.scrollMargin;
  });
  useLayoutEffect(() => {
    const region = measureRef.current;
    if (owner === null || region === null || scrollEl === null) return;
    const located = owner.locate(region, {
      attr: VIRTUAL_KEY_ATTR,
      at: (key) => latestAt.current(key),
      wrote: () => offsetChanged.current?.(scrollEl.scrollTop, false),
    });
    locatedRef.current = located;
    return () => {
      if (locatedRef.current === located) locatedRef.current = null;
      located.release();
    };
  }, [owner, scrollEl, latestAt]);

  // While disabled the virtualizer measures nothing (total size 0); hold the
  // sizer at its estimated extent so the content never collapses — a collapse
  // would clamp the scroller's position before the virtualizer can read it.
  const totalSize =
    scrollEl === null
      ? typeof estimateSize === "number"
        ? items.length * (probedSize ?? estimateSize)
        : items.reduce<number>((sum, _, i) => sum + estimateSize(i), 0)
      : virtualizer.getTotalSize();

  // A window whose whole region is farther than the overscan distance from
  // the viewport draws no rows (the pinned ones aside). virtual-core always
  // draws its range's nearest row plus the overscan — so a short section
  // below the fold, or one scrolled past, was drawn whole, and a grouped
  // surface of short sections mounted every row it windowed. Read from the
  // virtualizer's own numbers in render (no frame drawn without the rows of
  // a region on screen); the scroll listener below re-renders when the
  // region crosses that distance, which virtual-core does not (its range
  // indexes stay at the region's edge while it is away).
  // Near or not, from the virtualizer's own numbers — the render and the
  // listeners below read the SAME inputs (virtual-core's offset can differ
  // from the element's `scrollTop`: a held or pending anchor, a read-back
  // write), so they never disagree into a region left blank.
  const nearNow = (): boolean => {
    const offset = virtualizer.scrollOffset;
    const height = virtualizer.scrollRect?.height ?? scroller?.rect.height;
    if (offset === null || height === undefined) return true;
    return regionNear(
      scrollMargin,
      scrollMargin + virtualizer.getTotalSize(),
      offset,
      height,
    );
  };
  const near = nearNow();
  useLayoutEffect(() => {
    drawnNear.current = near;
  });
  const latestNearNow = useLatestRef(nearNow);
  const recheckNear = () => {
    if (latestNearNow.current() !== drawnNear.current) renderNear();
  };
  const latestRecheckNear = useLatestRef(recheckNear);
  useEffect(() => {
    if (scrollEl === null) return;
    // The document's own scroller reports its scrolls on the window.
    const isDocument =
      scrollEl === document.scrollingElement ||
      scrollEl === document.documentElement;
    const target: EventTarget = isDocument ? window : scrollEl;
    // virtual-core's own listener (attached when the virtualizer mounted,
    // in a layout effect — before this one) has updated its offset.
    const onScroll = () => latestRecheckNear.current();
    target.addEventListener("scroll", onScroll, { passive: true });
    return () => target.removeEventListener("scroll", onScroll);
  }, [scrollEl, latestRecheckNear]);
  // A viewport that grows (or shrinks) without a scroll can bring a region
  // within reach too. Debounced to the next frame: virtual-core's own
  // observer has updated its `scrollRect` by then.
  // The same resizes re-read what an unbounded scroller shows (`span`):
  // while it is unbounded, those of every box that clips it too.
  const unbounded = span !== null;
  // A layout read: run after layout only (a resize observer's callback, an
  // `afterLayout` read). Commits only when the rows drawn change — a scroll
  // inside the overscan re-renders nothing.
  const refreshSpan = () => {
    if (scrollEl === null) return;
    const next = readVisibleSpan(scrollEl, clippingAncestors(scrollEl));
    setSpan((prev) => {
      if (prev === null || next === null) return prev === next ? prev : next;
      const drawn = virtualizer.getVirtualItems();
      return sameRows(
        rowsInSpan(drawn, prev, pinnedNow(), drawPastEnd),
        rowsInSpan(drawn, next, pinnedNow(), drawPastEnd),
      )
        ? prev
        : next;
    });
  };
  const latestRefreshSpan = useLatestRef(refreshSpan);
  useResizeObserver(
    () =>
      scrollEl === null
        ? null
        : unbounded
          ? [scrollEl, ...clippingAncestors(scrollEl)]
          : scrollEl,
    () => {
      latestRecheckNear.current();
      latestRefreshSpan.current();
    },
    { deps: [scrollEl, unbounded] },
  );
  // While unbounded, the content moves when a box around the scroller
  // scrolls (the pane that really scrolls it) or the screen resizes: re-read
  // after that frame's layout, never in the event (a read there forces the
  // layout a commit since the last frame dirtied). One read per frame. No
  // listener at all while the scroller bounds the window.
  useEffect(() => {
    if (scrollEl === null || !unbounded) return;
    const targets: EventTarget[] = [
      scrollEl,
      ...clippingAncestors(scrollEl),
      window,
    ];
    // Queued at most once by the handle, which a read dropped by a looping
    // phase leaves idle: the next move queues again.
    const refresh = layoutRead(
      () => {
        latestRefreshSpan.current();
      },
      () => scrollEl,
    );
    const onMove = () => refresh.queue();
    for (const target of targets)
      target.addEventListener("scroll", onMove, { passive: true });
    window.addEventListener("resize", onMove, { passive: true });
    return () => {
      for (const target of targets)
        target.removeEventListener("scroll", onMove);
      window.removeEventListener("resize", onMove);
      refresh.cancel();
    };
  }, [scrollEl, unbounded, latestRefreshSpan]);
  const allItems = virtualizer.getVirtualItems();
  const pinned = pinnedNow();
  const virtualItems =
    span !== null
      ? rowsInSpan(allItems, span, pinned, drawPastEnd)
      : near
        ? allItems
        : pinned.length === 0
          ? NO_ITEMS
          : allItems.filter((item) => pinned.includes(item.index));

  // A scroller that grows with its content instead of bounding it costs the
  // window nothing any more (it draws the visible part, `span`), but it is
  // still a layout bug its owner should fix: the list's scroll position,
  // sticky headers and reveals ride on a box above it, and every row first
  // drawn above the reader jolts it by its estimate's error (no scroller
  // compensates). Before the visible span, it drew every row silently
  // (Places' phone sheet: a 34,140 px scroller, all 449 rows, ~15k elements,
  // a 0.6–0.9 s load task; Debug → Traces: 200 of 200 rows, 7,973 nodes).
  // Checked after each commit from the virtualizer's own numbers — what the
  // scroller's whole client box would draw (no layout read) — reported once
  // per window.
  // No flaw: the window already draws only what shows; a style that lets a box grow with what it scrolls is the host's layout, which no window API can refuse.
  const reportedUnbounded = useRef(false);
  useEffect(() => {
    if (reportedUnbounded.current || scrollEl === null || drawPastEnd > 0)
      return;
    const overdraw = unboundedOverdraw({
      viewportHeight: virtualizer.scrollRect?.height ?? null,
      // The device's screen, in CSS px: no layout read (the check runs every
      // commit), never shorter than the window, and blind to pinch-zoom and
      // the keyboard (`innerHeight` is the visual viewport on iOS).
      screenHeight: window.screen.height,
      drawn: allItems,
      pinned,
    });
    if (overdraw === null) return;
    reportedUnbounded.current = true;
    const scroller = describeElement(scrollEl);
    unboundedWindowReportSink.emit({
      ...(measureRef.current === null ? {} : lineageOrigin(measureRef.current)),
      scroller,
      rows: overdraw.rows,
      items: items.length,
      extent: overdraw.extent,
      viewportHeight: overdraw.viewportHeight,
      screenHeight: overdraw.screenHeight,
      message:
        `A windowed list's scroller <${scroller}> is ` +
        `${Math.round(overdraw.viewportHeight)} px tall on a ` +
        `${overdraw.screenHeight} px screen: it grows with its content ` +
        `instead of bounding it, so its own box spans ${overdraw.rows} of ` +
        `${items.length} rows (${Math.round(overdraw.extent)} px). The ` +
        `window draws only the part on screen, but the list scrolls through ` +
        `a box above it and jolts as rows above the reader are measured. ` +
        `Bound it: ` +
        `every box between the scroller and a box of known height must pass ` +
        `the height down (a flex column with flex-1 min-h-0, or h-full), and ` +
        `a sideways scroller (overflow-x-auto, which computes overflow-y: ` +
        `auto too) must not sit between the rows and the box that scrolls ` +
        `them vertically.`,
    });
  });

  return {
    measureRef,
    virtualizer,
    virtualItems,
    totalSize,
    scrollMargin,
    // Only before the scroller is found — the one commit the probe is
    // measured in (the mount's layout effect). Later, a window with no row
    // drawn (a region away from the viewport) is not a window waiting for
    // its estimate: a caller drawing the probe as a real row (data-table)
    // would draw row 0 twice.
    probe:
      typeof estimateSize === "number" &&
      probedSize === null &&
      scroller === null &&
      items.length > 0
        ? setProbe
        : null,
    scrollToIndex,
  };
}

/**
 * Windowed renderer shared by data-view's flat views. Renders only the rows
 * intersecting the host's scroll viewport (+overscan) inside a full-height
 * sizer, so a large data source stays cheap to render and scroll. Rows are
 * dynamically measured (variable heights supported).
 *
 * The scroll element is discovered at runtime (`findScrollParent`) rather than
 * threaded in, so the same component windows correctly whether the data-view
 * owns its scroll (surface mode) or is embedded inside a larger scroller. When
 * the list does not start at the top of that scroller (a toolbar / tab strip
 * sits above it), `scrollMargin` offsets the windowing by the measured gap.
 */
export function VirtualRows<T>({
  items,
  estimateSize,
  overscan,
  getKey,
  itemClassName,
  revealKey,
  keepMounted,
  raisedKey,
  openKeys,
  isStandIn,
  query,
  unlisted,
  focusKeys,
  children,
}: VirtualRowsProps<T>): ReactNode {
  const fold = useRowFold({
    items,
    getKey,
    openKeys,
    isStandIn,
    query,
    unlisted,
  });
  const drawn = fold.items;
  const {
    measureRef,
    virtualizer,
    virtualItems,
    scrollMargin,
    totalSize,
    probe,
  } = useVirtualRows({
    items: drawn,
    estimateSize,
    overscan,
    getKey,
    revealKey,
    keepMounted,
    focusKeys,
    drawPastEnd: Math.min(fold.inFlight, MAX_DRAW_PAST_END),
  });

  return (
    // The windowing sizer: a `relative` positioning host whose height is the full
    // virtual extent, anchoring each row at its measured offset (`top`). No
    // suppression needed — `no-adhoc-layout` deliberately leaves positioning
    // CONTEXT (`relative`/`static`) and sizing (`w-full`) alone.
    <div
      ref={measureRef}
      {...fold.hostProps}
      // Its height places the rows, in an icon rail too.
      {...railSpaceProps}
      className="relative w-full"
      style={{ height: totalSize }}
    >
      {probe !== null && virtualItems.length === 0 && (
        <Placed
          ref={probe}
          aria-hidden
          inert
          x={{ start: 0, end: 0 }}
          y={{ start: 0 }}
          className={cn(itemClassName, "invisible")}
        >
          {children(drawn[0]!, 0, drawn)}
        </Placed>
      )}
      {virtualItems.map((vi) => (
        // Each windowed row spans the sizer's width and sits at its measured
        // offset — a plain inset (`top`), never a `translate`: a sticky box
        // inside a row (an open fold row's header, an open detail's row) is
        // pinned in the untranslated layout and then moved by the translation,
        // so it stuck that far below its place (an open bundle's header in
        // the middle of its members, 206 px down on Mail). A fold moves the
        // row with `transform` while it slides.
        <Placed
          key={vi.key}
          {...fold.rowProps(String(vi.key))}
          {...virtualKeyProps(String(vi.key))}
          ref={virtualizer.measureElement}
          x={{ start: 0, end: 0 }}
          y={{ start: vi.start - scrollMargin }}
          layer={vi.key === raisedKey ? "drag" : undefined}
          className={itemClassName}
        >
          {children(drawn[vi.index]!, vi.index, drawn)}
        </Placed>
      ))}
    </div>
  );
}
