/**
 * What the scroll owner reads off the DOM for its machine
 * (`scroll-owner-machine.ts`): the resolution chain's candidates, an anchor's
 * top and heir, and whether layout motion runs. Reads only: every function
 * here is called in the after-layout phase (or an input handler, where
 * layout is clean), never writes.
 *
 * Tops are in CSS px from the top of the scroller's viewport (its padding box
 * top), fractional, as the machine wants them.
 */
import { generatesBox } from "@plugins/primitives/plugins/dom/plugins/box-presence/web";
import { DEFERRED_ATTR } from "@plugins/primitives/plugins/dom/plugins/in-view/core";
import type { Candidate, Seen } from "./scroll-owner-machine";

/**
 * Content keys: a row's identity across a re-render that replaces its
 * element (virtual-rows' `data-virtual-key`, a list row's `data-row-key`).
 * An anchor inside a keyed row hands over to the previous KEYED row, never to
 * a sibling inside the leaving row.
 */
export const KEY_ATTRS = ["data-virtual-key", "data-row-key"] as const;
const KEYED = KEY_ATTRS.map((a) => `[${a}]`).join(",");

/** Where the scroller's viewport is on screen (its padding box). */
export interface View {
  top: number;
  bottom: number;
}

export function viewOf(scroller: HTMLElement): View {
  const r = scroller.getBoundingClientRect();
  const top = r.top + scroller.clientTop;
  return { top, bottom: top + viewportHeightOf(scroller, r) };
}

/**
 * The viewport's height, fractional: the box's height less its borders and a
 * horizontal scrollbar. `clientHeight` alone is rounded to a whole px, which
 * on a fractional box made the old hold's floor creep (plan, bug 1).
 */
export function viewportHeightOf(
  scroller: HTMLElement,
  rect: DOMRect = scroller.getBoundingClientRect(),
): number {
  // The borders and a scrollbar only: whole px by nature; the box's own
  // height comes from its rect.
  const chrome = scroller.offsetHeight - scroller.clientHeight;
  return Math.max(0, rect.height - chrome);
}

/**
 * The scroller's content edge below its padding box's top (where `viewOf`
 * measures from): its top padding — where a `position: sticky; top: 0`
 * descendant pins.
 */
export function contentTopOf(scroller: HTMLElement): number {
  // A computed padding is always resolved to px.
  return parseFloat(getComputedStyle(scroller).paddingTop);
}

/** The pin head (`PIN_HEAD_ATTR`) holding `el` inside `scroller`, if any. */
export function pinHeadOf(
  el: Element,
  scroller: HTMLElement,
  attr: string,
): Element | null {
  const head = el.closest(`[${attr}]`);
  return head !== null && head !== scroller && scroller.contains(head)
    ? head
    : null;
}

/** An element as the machine sees it, now. */
export function seen(el: Element, view: View): Seen<Element> {
  const r = el.getBoundingClientRect();
  return { ref: el, top: r.top - view.top, bottom: r.bottom - view.top };
}

/**
 * Not an anchor: no box of its own in the flow, leaving, or a loader — an
 * `aria-busy` box (every `primitives/loading` variant) stands in for content
 * still to come and is replaced by it, so nobody keeps their place by it (a
 * transcript's older-pages loader at the top: anchored on it, the page that
 * replaced it handed over to the empty sentinel above and nothing held). So
 * does a deferred KEYED box: a list's released page, replaced by its rows. A
 * deferred section (`MountWhenNear`) is not keyed and keeps its box as it
 * fills, so it can hold a place.
 */
function passedOver(el: Element, marker: Element | null): boolean {
  if (el === marker) return true;
  if (el.closest("[inert]") !== null) return true;
  if (el.getAttribute("aria-hidden") === "true") return true;
  if (el.getAttribute("aria-busy") === "true") return true;
  if (el.hasAttribute(DEFERRED_ATTR) && el.matches(KEYED)) return true;
  return false;
}

/**
 * Where `el`'s content ends on screen, overflow included when it shows (a
 * clipped box shows nothing past its own box). `scrollHeight` of a box that
 * does not scroll is its content's extent.
 */
function overflowBottom(el: Element, r: DOMRect): number {
  if (el.scrollHeight <= el.clientHeight) return r.bottom;
  if (getComputedStyle(el).overflowY !== "visible") return r.bottom;
  return r.top + el.clientTop + el.scrollHeight;
}

/**
 * `el`'s children that draw a box, a `display: contents` child standing for
 * its own — what a resize of `el`'s content is seen on.
 */
export function boxChildrenOf(el: Element): Element[] {
  return [...boxChildren(el)];
}

/** `el`'s children, a `display: contents` child standing for its own. */
function* boxChildren(el: Element): Generator<Element> {
  for (const child of el.children) {
    if (getComputedStyle(child).display === "contents")
      yield* boxChildren(child);
    else yield child;
  }
}

/**
 * Whether `el` scrolls its content vertically: a nested scroller is one box
 * to the owner around it. What moves inside it is its own scroll (the
 * reader's, or its own owner's), never a reason to move the outer one.
 */
function scrollsVertically(el: Element): boolean {
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  const y = getComputedStyle(el).overflowY;
  return y === "auto" || y === "scroll";
}

/**
 * What a press lands in when it lands on a control: the control is what the
 * reader acted on, never a glyph drawn inside it.
 */
const CONTROL =
  'button, a[href], [role="button"], [role="link"], summary, label, input, select, textarea';

/**
 * What `scroller`'s owner keeps when the reader acts on `el`: the control
 * the press landed in (or `el`), or the outermost scroller between it and
 * the owner's scroller — the box that holds it.
 *
 * - **The control, not its glyph.** A press lands on the innermost element
 *   under the pointer: a fold chevron's `<svg>`, which turns as the fold
 *   runs (`rotate`, 150 ms). A turning square's box grows and shrinks, and
 *   the owner kept that box: the page moved 2–3 px under the chevron for the
 *   rotation's frames, then back (`e2e/anchor-invariant.ts`'
 *   `editor-fold`, the Pages editor, task-1797538734-sz12w0). What the
 *   reader pressed is the control; how it draws itself is its own.
 * - **A nested scroller is one box.** An element inside one moves with that
 *   scroller's offset, which the outer owner neither sees as reader input
 *   nor may undo.
 */
export function actedBox(el: Element, scroller: Element): Element {
  const control = el.closest(CONTROL);
  let box =
    control !== null && scroller.contains(control) && control !== scroller
      ? control
      : el;
  for (let n = box.parentElement; n && n !== scroller; n = n.parentElement)
    if (scrollsVertically(n)) box = n;
  return box;
}

/**
 * The first element on screen (rule 5): descending from the scroller, the
 * first child at each level that reaches into the viewport, until one is
 * wholly on screen or is a keyed row (a row is the unit a reader keeps their
 * place by), never inside a nested scroller. Skips the room marker, inert and aria-hidden boxes (a window's probe
 * and spacers, a leaving row) and boxes out of the flow (a pinned header),
 * keyed rows aside (a window's rows are placed absolutely).
 */
export function firstOnScreen(
  scroller: HTMLElement,
  marker: Element | null,
  view: View,
): Element | null {
  let level: Element = scroller;
  let best: Element | null = null;
  for (let depth = 0; depth < 64; depth++) {
    let found: Element | null = null;
    for (const child of boxChildren(level)) {
      if (passedOver(child, marker)) continue;
      const r = child.getBoundingClientRect();
      if (r.top >= view.bottom) continue;
      if (r.height <= 0 || r.bottom <= view.top) {
        // Its own box ends above the view, but its content may not: an
        // `h-full` box holding a page taller than the scroller (a pane's
        // body under a floating header) overflows it, visibly. Seen by its
        // box alone, nothing past the first screen was on screen and the
        // owner fell back to the top, writing 0.
        const bottom = overflowBottom(child, r);
        if (bottom <= view.top || bottom <= r.top) continue;
      }
      // A keyed row placed absolutely is a windowed row (virtual-rows places
      // each by `top` in its region): still the unit a reader keeps their
      // place by. A pinned (sticky, fixed) one is not: it does not move with
      // the content.
      const position = getComputedStyle(child).position;
      if (
        position === "sticky" ||
        position === "fixed" ||
        (position === "absolute" && !child.matches(KEYED))
      )
        continue;
      found = child;
      break;
    }
    if (found === null) break;
    best = found;
    if (found.matches(KEYED)) break;
    // A nested scroller is one box: a row inside it moves with its offset.
    if (scrollsVertically(found)) break;
    // Fully on screen: it moves with whatever lands above it. Only partly
    // (it starts above the view, or reaches past its bottom): descend, as the
    // browser's own anchor selection does — a box that starts on screen but
    // holds the content (a list's region at the top of its scroller) never
    // moves when rows land inside it, above the one the reader looks at.
    const r = found.getBoundingClientRect();
    if (r.top >= view.top - 0.5 && r.bottom <= view.bottom + 0.5) break;
    level = found;
  }
  return best;
}

/**
 * The anchor's heir: the nearest preceding element that stays. Inside a keyed
 * row it is the previous keyed row (a Done row leaving hands over to the row
 * above it, not to the label beside its button); otherwise the nearest
 * preceding sibling with a box, at the anchor's level or any level above it.
 */
export function precedingOf(
  el: Element,
  scroller: HTMLElement,
  marker: Element | null,
): Element | null {
  const row = el.closest(KEYED);
  const keyed = row !== null && scroller.contains(row);
  let node: Element | null = keyed ? row : el;
  while (node !== null && node !== scroller) {
    for (
      let sib = node.previousElementSibling;
      sib !== null;
      sib = sib.previousElementSibling
    ) {
      if (passedOver(sib, marker)) continue;
      const found = keyed ? lastKeyedIn(sib) : sib;
      if (found === null || !generatesBox(found)) continue;
      return found;
    }
    node = node.parentElement;
  }
  return null;
}

function lastKeyedIn(el: Element): Element | null {
  if (el.matches(KEYED)) return el;
  const all = el.querySelectorAll(KEYED);
  for (let i = all.length - 1; i >= 0; i--) {
    const k = all[i]!;
    if (k.closest("[inert]") === null) return k;
  }
  return null;
}

/** A candidate: the element, and its heir. */
export function candidate(
  el: Element | null,
  scroller: HTMLElement,
  marker: Element | null,
  view: View,
): Candidate<Element> | null {
  if (el === null) return null;
  const before = precedingOf(el, scroller, marker);
  return { el: seen(el, view), before: before ? seen(before, view) : null };
}

/** The element holding keyboard focus, if it shows its focus and is inside. */
export function focusVisibleIn(scroller: HTMLElement): Element | null {
  const active = scroller.ownerDocument.activeElement;
  if (active === null || active === scroller || !scroller.contains(active))
    return null;
  return active.matches(":focus-visible") ? active : null;
}

/** The keyed row a (possibly detached) element was drawn in, and its key. */
export function keyOf(
  el: Element,
): { attr: string; key: string; row: Element } | null {
  for (const attr of KEY_ATTRS) {
    const row = el.closest(`[${attr}]`);
    const key = row?.getAttribute(attr);
    if (row && key != null) return { attr, key, row };
  }
  return null;
}

// ── Layout motion ───────────────────────────────────────────────────────────

/**
 * Properties whose tween moves boxes (keyframe names, camelCase). A width
 * is one: text re-wraps as a box narrows, so rows grow and shrink above what
 * the reader pressed — a popover's panel tweens its width (size-motion) as
 * its content changes, a row above its Show fewer wrapped for three frames,
 * and with width unseen the press claim ended mid-tween and the unwrap moved
 * the button 24 px (task-1797538702-36e1fl).
 */
const MOVING = new Set([
  "width",
  "minWidth",
  "maxWidth",
  "inlineSize",
  "minInlineSize",
  "maxInlineSize",
  "marginLeft",
  "marginRight",
  "paddingLeft",
  "paddingRight",
  "gridTemplateColumns",
  "height",
  "maxHeight",
  "minHeight",
  "blockSize",
  "maxBlockSize",
  "margin",
  "marginTop",
  "marginBottom",
  "padding",
  "paddingTop",
  "paddingBottom",
  "top",
  "bottom",
  "inset",
  "transform",
  "translate",
  "gridTemplateRows",
]);

const camel = (prop: string) =>
  prop.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/**
 * A finite animation or transition that moves boxes runs inside `scroller`
 * (a fold's height tween, row-fold's transforms and margins). An infinite one
 * (a spinner's rotation) is no layout motion. `el.animate()` fires no event,
 * which is why motion is also declared (`declareLayoutMotion`); this sees
 * whatever runs while the owner already looks every frame.
 */
export function layoutMotionRuns(scroller: HTMLElement): boolean {
  if (typeof scroller.getAnimations !== "function") return false;
  for (const anim of scroller.getAnimations({ subtree: true })) {
    if (anim.playState !== "running") continue;
    const effect = anim.effect;
    if (effect === null) continue;
    if (effect.getComputedTiming().iterations === Infinity) continue;
    if (typeof CSSTransition !== "undefined" && anim instanceof CSSTransition) {
      if (MOVING.has(camel(anim.transitionProperty))) return true;
      continue;
    }
    if (!(effect instanceof KeyframeEffect)) continue;
    for (const frame of effect.getKeyframes())
      for (const key of Object.keys(frame)) if (MOVING.has(key)) return true;
  }
  return false;
}
