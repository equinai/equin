import { createCancellation } from "@plugins/packages/plugins/cancellation/core";
import {
  cn,
  SidewaysScrollProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  OwnedScrollRoom,
  SCROLLER_ATTR,
  useKeptScroll,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import type { Transient } from "@plugins/primitives/plugins/kept-state/core";
import {
  SCROLL_UNOWNED_ATTR,
  type UnownedScroller,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/plugins/owned-mark/core";
import { isPhysicalTouch } from "@plugins/primitives/plugins/dom/plugins/input-mode/web";
import type { ScrollSite } from "../../core";
import { useInPopupSurface } from "@plugins/primitives/plugins/overlay/plugins/popup-open/web";
import { useMemo, type Ref, type RefCallback } from "react";
import type React from "react";
import { pressOnScrollbar } from "./scrollbar-press";
import "./scroll.css";

/**
 * Which axis (or axes) scrolls. `y` and `x` clamp the perpendicular axis to
 * `hidden` so a vertical scroller never grows a stray horizontal bar (and vice
 * versa); `both` opens both axes.
 */
export type ScrollAxis = "y" | "x" | "both";

/**
 * How a scroller's offset fares across a reload: kept under its call site
 * (`ScrollSite`, the build's default), kept under a name written for it, or
 * throwaway by design (`transient("<why>")`).
 */
export type ScrollKeep = string | ScrollSite | Transient;

/**
 * The name a scroller keeps under, and whether other scrollers of its scope
 * may share it. A call site is shared by design (one `<Scroll>` rendered once
 * per row) and then has no identity to tell its instances apart, so it keeps
 * while it is the only live one in its scope (`instances: "many"`). A written name
 * is one scroller's: a second throws. The call site keeps nothing in a popup
 * (a reload never reopens one) or on a sideways scroller (only the vertical
 * offset is kept). A scroller the owner does not hold — declared `unowned`,
 * or sideways — keeps nothing: the scroll owner is the keep's one writer, so
 * a written name there throws.
 */
function keptName(
  keep: ScrollKeep | undefined,
  axis: ScrollAxis,
  inPopup: boolean,
  unowned: UnownedScroller | undefined,
): {
  name: string | undefined;
  instances: "one" | "many";
  /** Why its offset is throwaway — the dev loss detector's mark — or "". */
  transientReason: string;
} {
  if (unowned !== undefined) {
    if (typeof keep === "string")
      throw new Error(
        `<Scroll keep="${keep}" unowned>: only an owned scroller keeps its offset across a reload (the scroll owner writes it)`,
      );
    return {
      name: undefined,
      instances: "one",
      transientReason: `declared unowned (${unowned.why}): nothing keeps its offset`,
    };
  }
  if (typeof keep === "string") {
    if (axis === "x")
      throw new Error(
        `<Scroll keep="${keep}" axis="x">: only a vertical scroller keeps its offset across a reload (the scroll owner writes it, and owns no sideways scroller)`,
      );
    return { name: keep, instances: "one", transientReason: "" };
  }
  if (keep?.kind === "transient")
    return { name: undefined, instances: "one", transientReason: keep.reason };
  if (keep?.kind === "site" && inPopup)
    return {
      name: undefined,
      instances: "one",
      transientReason: "in a popup: a reload never reopens it",
    };
  if (keep?.kind === "site" && axis !== "x")
    return { name: keep.site, instances: "many", transientReason: "" };
  return { name: undefined, instances: "one", transientReason: "" };
}

const OVERFLOW_CLASS: Record<ScrollAxis, string> = {
  // A vertical scroller ALSO scrolls sideways while it holds content marked
  // `data-scrolls-x` — a grid table wider than its box (data-table), which
  // marks the boxes up to here `data-scroll-x-path` (`useScrollsSideways`),
  // this one included: the scroller keys on its own mark, not a `:has()`. The pane
  // stays the one scroller on both axes, so the table's sticky header (top)
  // and first column (left) pin to the same scroller; a scroller of the
  // table's own would capture the header's `top`. Meanwhile it is an
  // inline-size container, so a band pinned to its left edge sizes itself to
  // what is visible (`max-width: 100cqi`). Unmarked, nothing changes.
  y: "overflow-y-auto overflow-x-hidden data-scroll-x-path:overflow-x-auto data-scroll-x-path:[container-type:inline-size]",
  x: "overflow-x-auto overflow-y-hidden",
  both: "overflow-auto",
};

/**
 * A scroller is not a surface region: a surface part inside it (a Row's fill,
 * a Rule, a Full — `primitives/css/surface-parts`) must not step out by the
 * distance of a region further up, or it is clipped at the start edge and buys
 * sideways scroll at the end. `part-reset` zeroes the two step-out distances
 * for everything inside; a region inside declares its own again.
 */
const PART_RESET = "part-reset";

/**
 * A scroller ends the bleed region it sits in (`bleed-stop`): content bleeding
 * past its edge would be clipped by it with nothing left to scroll. Not on a
 * bleeding scroller itself — the region (`y`) and the bleeding table's box
 * (`x`) are what bleed is made of.
 */
const BLEED_STOP = "bleed-stop";

/**
 * The pure overflow + fill class map — the single source of truth for Scroll's
 * geometry, exported so the component and the pure test share one definition.
 *
 * `fill` emits the flex-child fill pair as ONE concern: a scroll pane inside a
 * flex column must be both `flex-1` (claim the leftover main-axis space) AND
 * `min-h-0` (allow shrinking below content height so the overflow actually
 * engages). Splitting `min-h-0` out re-exposes the "pane grows past its parent,
 * the whole page scrolls instead" footgun — so they live together. On a
 * horizontal scroller (`axis: "x"`) the same role is `min-w-0 flex-1`.
 */
export function scrollClasses(opts: {
  axis: ScrollAxis;
  fill: boolean;
  hideScrollbar: boolean;
  isolate: boolean;
  /** The scroller is a bleed region (`y`) or bleeds (`x`). Default false. */
  bleed?: boolean;
}): string {
  return [
    OVERFLOW_CLASS[opts.axis],
    PART_RESET,
    opts.bleed === true && opts.axis !== "both" ? null : BLEED_STOP,
    opts.fill
      ? opts.axis === "x"
        ? "min-w-0 flex-1"
        : "min-h-0 flex-1"
      : null,
    opts.hideScrollbar ? "hide-scrollbar" : null,
    opts.isolate ? "isolate" : null,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface ScrollProps extends React.HTMLAttributes<HTMLElement> {
  /** Which axis scrolls. Defaults to `y`. */
  axis?: ScrollAxis;
  /** Emit the flex-child fill pair (`min-h-0 flex-1`, or `min-w-0 flex-1` on the
   *  `x` axis) so the pane fills its flex parent and the overflow engages.
   *  Defaults to false. */
  fill?: boolean;
  /** Hide the scrollbar chrome while keeping the content scrollable
   *  (`hide-scrollbar`). Defaults to false. */
  hideScrollbar?: boolean;
  /** Open a new stacking context (`isolate`) so descendant z-layers can't escape
   *  the pane. Defaults to false. */
  isolate?: boolean;
  /** Host element/component. Defaults to a `div`. */
  as?: React.ElementType;
  /** Forwarded to the rendered element (mirrors Surface/Card/Row). */
  ref?: React.Ref<HTMLElement>;
  /**
   * `y` axis: make this scroller a bleed region — a sideways scroller marked
   * `bleed` anywhere inside it may grow past its own column, up to this
   * scroller's width. Set it on a pane whose content is a centred column
   * narrower than the pane (a transcript's reading measure).
   *
   * `x` axis: this sideways scroller bleeds — inside a bleed region, content
   * that fits the column (wrapping as it can) stays the column's width;
   * content that cannot (its min-content is wider) takes its natural width,
   * growing past the column on both sides, centred, up to the region's
   * width, and scrolls sideways only beyond that. Outside a region it stays the
   * column's width.
   */
  bleed?: boolean;
  /**
   * How this scroller's offset fares across a page reload and a return to
   * its place: view state (kept-state) of the ambient `KeepScope` — the pane
   * instance — under what auto-scroll's `KeptScrollContent` says the place
   * shows (every pane names its address and views). Outside either, nothing
   * is kept.
   *
   * Leave it unset: the build writes the call site here (`ScrollSite`, this
   * plugin's `vite/index.ts`), so a vertical scroller is kept by default under
   * where it is written — while it is the only live instance of that call
   * site in its scope, and not inside a popup.
   *
   * - a name (`keep="pane"`): kept under it — for a scroller whose entry must
   *   survive its code moving, or one passed through a wrapper. Unique in its
   *   scope: two live scrollers under one name throw.
   * - `transient("<why>")`: throwaway by design (a picker's list that opens
   *   at its top); the reason is the review surface.
   *
   * Without the build's stamp (a test) an unset keep keeps nothing, and the
   * dev loss detector (`kept-state/loss-detector`) files a scrolled, unkept
   * main scroller as a `reload-loss`.
   */
  keep?: ScrollKeep;
  /**
   * `y` / `both`: a press on plain content inside gives this scroller the
   * focus while a focusable box around it (a popup, an editor) would take it
   * instead, so the keyboard scrolls it (see `pressFocusHandlers`). `false`
   * for a scroller whose press must leave the focus where it is (a block
   * inside an editor: the next key is typed there). Default true.
   */
  pressFocus?: boolean;
  /**
   * `y` / `both`: this scroller is declared NOT owned by the scroll owner,
   * for a reason from the closed set (`UNOWNED_REASONS`, auto-scroll's
   * owned-mark): `unowned={{ why: "figure" }}`. Every other vertical
   * `<Scroll>` is owned by the scroll owner (auto-scroll's `OwnedScrollRoom`,
   * its first child): one writer of its offset, what the reader pressed does
   * not move; a sideways one (`axis="x"`) is never owned and takes no
   * declaration. Stamps
   * `data-scroll-unowned`, and every declaration is listed in auto-scroll's
   * CLAUDE.md (`./equin check auto-scroll:unowned-listed`).
   */
  unowned?: UnownedScroller;
  /**
   * Not taken: a scroller draws children of its own around the caller's (the
   * owner's room marker, the sideways-scroll region), so it can never also
   * hold raw HTML — React refuses an element given both (#60). Put the HTML
   * on an element inside it.
   */
  dangerouslySetInnerHTML?: never;
}

/** Marks a `tabindex` this primitive wrote for a press, to take it back. */
const PRESS_FOCUS_ATTR = "data-press-focus";

/**
 * No ring on the focus a press gave: once a key is pressed the browser draws
 * its ring on any focused box, mouse-focused or not. At rest (no `tabindex`)
 * the class is off, so a scroller reached by Tab shows the browser's ring.
 */
const PRESS_FOCUS_OUTLINE = "data-[press-focus]:outline-none";

type PressFocusHandlers = Pick<
  React.HTMLAttributes<HTMLElement>,
  "onPointerDownCapture" | "onFocus" | "onBlur"
>;

/**
 * Whether a box around `el` would take the focus a press on `el`'s content
 * gives: one with a `tabindex` (a popup — base-ui stamps one on each — or an
 * interactive card), a natively focusable one (a link, a button) or an
 * editable one.
 */
function focusableAround(el: HTMLElement): boolean {
  for (let box = el.parentElement; box !== null; box = box.parentElement) {
    if (box.hasAttribute("tabindex") || box.tabIndex >= 0) return true;
    if (box.isContentEditable) return true;
  }
  return false;
}

/**
 * A scroller that scrolls vertically is focusable WHILE PRESSED under a
 * focusable box, and only then: a press on its content writes
 * `tabindex="-1"` on it before the browser picks what the press focuses, and
 * the attribute goes when the scroller loses the focus or the press focused
 * something else.
 *
 * Why: a click on plain content focuses the nearest focusable box around it,
 * and the keyboard (PageDown, the arrows, Space, Home, End) scrolls from the
 * box that holds the focus UPWARD, never down into a scroller inside it. With
 * NO focusable box around (a pane: select scopes hold no focus), the click
 * leaves the focus on the page and the browser scrolls the scroller under the
 * last click by itself — so nothing is written there. Under one (a popup,
 * which base-ui makes focusable; an editor), the scroller must take the focus
 * or the keyboard scrolls nothing.
 * Compensates for: base-ui focusing its popups — the box around is not ours
 * to make unfocusable (task-1796749420-9n0qni).
 *
 * A press on the scroller's own scrollbar takes nothing: it keeps the focus
 * where it is (`ScrollbarPressKeepsFocus`), so a search input beside the list
 * keeps the typing.
 *
 * Why not a rendered `tabIndex={-1}`: Chrome makes a scroller with no
 * focusable child a Tab stop of its own, the only way a keyboard reaches a
 * box of text that scrolls (a tool's output, a prompt); a rendered -1 took it
 * away (1343579095, measured on three such boxes). React leaves the attribute
 * alone: the element is rendered with no `tabIndex`.
 *
 * Not a sideways-only scroller (a table, a wide line of code): it leaves the
 * focus where its host (a page's block, an editor) holds it.
 */
function pressFocusHandlers(theirs: PressFocusHandlers): PressFocusHandlers {
  const release = (el: HTMLElement) => {
    if (!el.hasAttribute(PRESS_FOCUS_ATTR)) return;
    el.removeAttribute(PRESS_FOCUS_ATTR);
    el.removeAttribute("tabindex");
  };
  const holdsFocus = (el: HTMLElement) => el.ownerDocument.activeElement === el;
  return {
    onPointerDownCapture: (e) => {
      theirs.onPointerDownCapture?.(e);
      const el = e.currentTarget;
      if (el.hasAttribute("tabindex")) return;
      if (!focusableAround(el)) return;
      if (e.target === el && pressOnScrollbar(el, e)) return;
      el.setAttribute(PRESS_FOCUS_ATTR, "");
      el.setAttribute("tabindex", "-1");
      // The press may focus nothing (a handler prevented it, or it became a
      // touch scroll): the attribute is then taken back when the press ends,
      // wherever it ends. A mouse focuses on the press, so its end is the
      // pointerup; a finger focuses AFTER its pointerup (the tap's mousedown),
      // so only a cancelled touch is known to have focused nothing.
      const doc = el.ownerDocument;
      const ended = createCancellation("scroll gesture listeners");
      const end = () => {
        ended.cancel();
        if (!holdsFocus(el)) release(el);
      };
      const opts = { capture: true, signal: ended.signal };
      doc.addEventListener("pointercancel", end, opts);
      // A real touch only: a mouse acting as a finger still focuses on its
      // press, as any mouse does.
      if (isPhysicalTouch(e.pointerType))
        doc.addEventListener("pointerdown", () => ended.cancel(), opts);
      else doc.addEventListener("pointerup", end, opts);
    },
    // The press focused something inside (a button, a scroller of its own).
    onFocus: (e) => {
      theirs.onFocus?.(e);
      if (e.target !== e.currentTarget) release(e.currentTarget);
    },
    // The focus left for another box. Not when the WINDOW lost the focus:
    // the scroller is then still the document's active element, and must
    // still be focusable when the window comes back.
    onBlur: (e) => {
      theirs.onBlur?.(e);
      if (e.target === e.currentTarget && !holdsFocus(e.currentTarget))
        release(e.currentTarget);
    },
  };
}

/**
 * The sanctioned scroll-container primitive — owns overflow AND the flex-child
 * fill policy as a single role, the combination ~100 call sites re-derived by
 * hand as `min-h-0 flex-1 overflow-y-auto`. Supersedes the old "a genuine scroll
 * container is the canonical eslint-disable" guidance: reach for `<Scroll>`.
 *
 * Sizing stays in the caller's `className` — `h-*`/`max-h-*` are not banned, so a
 * fixed-height scroller is `<Scroll className="max-h-96">` and a full-height one
 * is `<Scroll className="h-full">`. The primitive owns only the overflow + fill
 * mechanics; the box's extent is the caller's concern.
 *
 * Caller `className` composes last.
 */
export function Scroll({
  axis = "y",
  fill = false,
  hideScrollbar = false,
  isolate = false,
  as: As = "div",
  ref,
  bleed = false,
  keep,
  pressFocus = true,
  unowned,
  className,
  children,
  ...rest
}: ScrollProps) {
  const bleeds = bleed && axis === "x";
  if (unowned !== undefined && axis === "x")
    throw new Error(
      '<Scroll unowned axis="x">: the scroll owner owns a vertical offset only — a sideways scroller needs no declaration',
    );
  // A sideways scroller (a wide table) is never owned: the owner keeps a
  // vertical offset.
  const owned = unowned === undefined && axis !== "x";
  // Kept through the owner: the keep hands the saved offset to it (its
  // offset mode). A declared unowned scroller keeps nothing.
  const { name, instances, transientReason } = keptName(
    keep,
    axis,
    useInPopupSurface(),
    unowned,
  );
  const keptRef = useKeptScroll(name, instances);
  // Stable across renders: a new callback ref would detach and re-attach the
  // scroller on every render.
  const scrollRef = useMemo(() => bothRefs(keptRef, ref), [keptRef, ref]);
  // Takes the focus on a press, and stays the browser's own Tab stop at rest:
  // see `pressFocusHandlers`. A caller that states a `tabIndex` decides for
  // itself (and draws or hides its own outline).
  const takesPress = axis !== "x" && pressFocus && rest.tabIndex === undefined;
  const { onPointerDownCapture, onFocus, onBlur } = rest;
  const press = useMemo(
    () =>
      takesPress
        ? pressFocusHandlers({ onPointerDownCapture, onFocus, onBlur })
        : null,
    [takesPress, onPointerDownCapture, onFocus, onBlur],
  );
  const scroller = (
    <As
      ref={scrollRef}
      className={cn(
        scrollClasses({ axis, fill, hideScrollbar, isolate, bleed }),
        takesPress ? PRESS_FOCUS_OUTLINE : null,
        bleeds ? null : className,
      )}
      // A vertical scroller is where a wide grid table may scroll sideways
      // (it opens the `SidewaysScroll` region below); the mark is what this
      // plugin's CSS keys the pinning of everything else on, and what the
      // table checks is the box actually clipping it.
      data-scroll-x-host={axis === "y" ? "" : undefined}
      // What the dev loss detector judges: a vertical scroller, and the reason
      // it is transient when it says so (auto-scroll's scroller marks).
      {...(axis === "x"
        ? {}
        : {
            [SCROLLER_ATTR]: transientReason,
          })}
      // Bleed: the region and the bleeding scroller are keyed on in scroll.css.
      {...(unowned === undefined ? {} : { [SCROLL_UNOWNED_ATTR]: unowned.why })}
      data-bleed-region={bleed && axis === "y" ? "" : undefined}
      data-bleed={bleeds ? "" : undefined}
      {...rest}
      {...press}
    >
      {/* The owner's room marker must be the scroller's first child. */}
      {owned ? <OwnedScrollRoom /> : null}
      {axis === "y" ? (
        <SidewaysScrollProvider value={true}>{children}</SidewaysScrollProvider>
      ) : bleeds ? (
        <div data-bleed-content="">{children}</div>
      ) : (
        children
      )}
    </As>
  );
  // A bleeding scroller sits in a column-wide anchor (scroll.css), which
  // takes the caller's className: the box in the flow is the anchor.
  return bleeds ? (
    <div data-bleed-anchor="" className={className}>
      {scroller}
    </div>
  ) : (
    scroller
  );
}

function bothRefs(
  own: RefCallback<HTMLElement>,
  theirs: Ref<HTMLElement> | undefined,
): RefCallback<HTMLElement> {
  return (el) => {
    own(el);
    if (typeof theirs === "function") theirs(el);
    else if (theirs) theirs.current = el;
  };
}
