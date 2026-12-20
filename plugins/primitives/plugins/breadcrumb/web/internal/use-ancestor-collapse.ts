import { useEffect, useRef, useState, type RefObject } from "react";
import {
  layoutWidthPx,
  useResizeObserver,
} from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { useYieldGive } from "@plugins/primitives/plugins/adaptive-bar/web";
import {
  CONTEXT_EM,
  EXPAND_MARGIN_PX,
  contextCrumbs,
  planFold,
} from "./fold-plan";

/** Marks a visible ancestor crumb with its index in the trail. */
export const CRUMB_INDEX_ATTR = "data-crumb-index";
/** Marks the overflow crumb the folded ancestors live behind. */
export const CRUMB_FOLD_ATTR = "data-crumb-fold";
/** Marks the crumbs drawn while they wipe out (decoration that gives first). */
export const CRUMB_LEAVING_ATTR = "data-crumb-leaving";

/** Each ancestor's last seen width, and the trail they were measured on. */
interface SeenWidths {
  trailKey: string;
  widths: (number | undefined)[];
  foldUnit: number | undefined;
}

export interface AncestorCollapseInput {
  /** The trail itself. It takes the row's slack, so its width IS the room. */
  rootRef: RefObject<HTMLElement | null>;
  /** The ancestor run — the overflow crumb (when folded) and the visible crumbs. */
  prefixRef: RefObject<HTMLElement | null>;
  /** The current page's label, the one leaf allowed to truncate. */
  leafRef: RefObject<HTMLElement | null>;
  /** Identity of the trail being shown; a new one re-decides from scratch. */
  trailKey: string;
  /** How many ancestors the trail has (0 for a root page: nothing to fold). */
  count: number;
}

/**
 * Decides how many leading ancestors are folded behind an overflow crumb.
 *
 * **The promise this exists to keep: the page's own name is never the thing
 * that gets cut.** The ancestors are secondary — they can leave the row and
 * still be one click away — while the leaf is the answer to "what am I looking
 * at", so it is the last thing to give, not the first. And they leave **one at
 * a time, oldest first**: the ones nearest the page say the most about it, so
 * they stay as long as there is room for them (`… › c › d › leaf`, never `… › leaf`
 * with the room for `c › d` standing empty).
 *
 * Measurements read off the real rendered boxes (`planFold` decides):
 *
 * - **Fold** when the leaf has started truncating (`scrollWidth > clientWidth`):
 *   the visible ancestors are rigid, so the leaf is the only cell flex can take
 *   room from — its truncation IS the row reporting that it is over-full. The
 *   oldest visible ancestors fold until their width covers the cut.
 * - **Unfold** when the row's trailing slack covers the nearest folded
 *   ancestor's last seen width, plus a margin — repeated while it does.
 *
 * Each ancestor's width is the distance from its crumb to the next crumb (or
 * the leaf), so it carries its separator and gaps; the overflow crumb's the
 * same way. They are **stamped with the trail they were measured on**, so a new
 * trail cannot be judged against the last one's numbers — a folded ancestor
 * never seen on this trail shows them all, and the next pass folds again what
 * does not fit.
 *
 * **It re-decides whenever any input moves, not only the room.** It observes
 * the trail, the ancestor run AND the leaf: the decision reads all three, and
 * each can change size with the trail's own width standing still — a web font
 * landing after the first measure, a theme's type step, the separator variant
 * arriving with a deferred plugin tier, a label re-rendering. Watching the
 * trail alone left a fold taken on such a transient in place for good.
 * Observing the leaf cannot loop: an ancestor only comes back when its cached
 * width says it fits, and a stale cache is corrected by the pass it triggers.
 *
 * **Every width is in layout pixels.** The widths are cached across frames,
 * so they must not depend on a CSS transform that can change between them (a
 * scaled exhibit or canvas frame zooming): visual widths from
 * `getBoundingClientRect` are divided back by the trail's own scale, the same
 * space `scrollWidth` / `clientWidth` already report in.
 *
 * **It tells an enclosing yielding cell how far the trail can give**
 * (`useYieldGive`, when the trail is a pane title in an adaptive bar): at its
 * narrowest the trail keeps its nearest ancestors (up to `CONTEXT_EM` of the
 * leaf's font) and folds the rest, so it is those ancestors, its rigid parts
 * (the overflow crumb once seen, separators, gaps, trailing actions) and the
 * leaf.
 * The bar then holds back room for the LEAF's legible width rather than a
 * flat floor the rigid parts would spend — otherwise a header's other
 * occupants stay inline while the page's name is cut to one letter.
 *
 * **What it needs from the layout**: the trail must be given a definite width
 * (it takes the row's slack, so it is, wherever the row itself has one). Inside
 * a parent that shrink-wraps its content instead, the room around the trail is
 * invisible to it — it never mis-folds, it just doesn't notice new room.
 */
export function useAncestorCollapse({
  rootRef,
  prefixRef,
  leafRef,
  trailKey,
  count,
}: AncestorCollapseInput): number {
  const [hidden, setHidden] = useState(0);
  const seen = useRef<SeenWidths | null>(null);
  const reportGive = useYieldGive();

  useResizeObserver(
    [rootRef, prefixRef, leafRef],
    () => {
      const root = rootRef.current;
      const leaf = leafRef.current;
      const prefix = prefixRef.current;
      if (root === null || leaf === null) return;
      const rootRect = root.getBoundingClientRect();
      // Visual px per layout px (a CSS transform on an ancestor); 1 when the
      // trail is not laid out at all, so nothing divides by zero.
      const rootWidth = layoutWidthPx(root);
      const scale =
        rootWidth > 0 && rootRect.width > 0 ? rootRect.width / rootWidth : 1;
      const leftOf = (el: Element) => el.getBoundingClientRect().left / scale;
      const widthOf = (el: Element | null) =>
        el === null ? 0 : el.getBoundingClientRect().width / scale;
      // The row is left-packed, so its free space is what lies past its last
      // child's right edge.
      const last = root.lastElementChild;
      const free =
        last === null
          ? 0
          : (rootRect.right - last.getBoundingClientRect().right) / scale;

      if (prefix === null || count === 0) {
        reportGive?.({
          element: root,
          rigidPx: rigidWidth(root, rootWidth, free, widthOf, leaf, 0),
          text: leaf,
        });
        return;
      }

      if (seen.current === null || seen.current.trailKey !== trailKey) {
        seen.current = { trailKey, widths: [], foldUnit: undefined };
      }
      const record = seen.current;
      // The row in order: the overflow crumb (when folded), each visible
      // ancestor, then the leaf — each one's width runs to the next one's left.
      const fold = prefix.querySelector(`[${CRUMB_FOLD_ATTR}]`);
      const crumbs = Array.from(
        prefix.querySelectorAll<HTMLElement>(`[${CRUMB_INDEX_ATTR}]`),
      );
      const leftOfNext = (i: number) =>
        leftOf(i + 1 < crumbs.length ? crumbs[i + 1]! : leaf);
      crumbs.forEach((crumb, i) => {
        const index = Number(crumb.getAttribute(CRUMB_INDEX_ATTR));
        record.widths[index] = leftOfNext(i) - leftOf(crumb);
      });
      if (fold !== null) {
        record.foldUnit =
          leftOf(crumbs.length > 0 ? crumbs[0]! : leaf) - leftOf(fold);
      }

      // At its narrowest a title still keeps its nearest ancestors, up to
      // CONTEXT_EM of the leaf's font — the context that tells one folder
      // from another of the same name — and the overflow crumb for the rest
      // (counted once seen: the fold that shows it measures it, and this
      // report grows to include it).
      const leafFontPx = Number.parseFloat(getComputedStyle(leaf).fontSize);
      const context = contextCrumbs(
        count,
        record.widths,
        // jsdom answers "medium" for an unset font size: the CSS initial 16px.
        CONTEXT_EM * (Number.isFinite(leafFontPx) ? leafFontPx : 16),
      );
      const foldPx = context.kept < count ? (record.foldUnit ?? 0) : 0;
      // A folded ancestor comes back only past EXPAND_MARGIN_PX of slack, so
      // the floor holds that margin too, or a kept ancestor folded on the way
      // down would stay folded at exactly the floor.
      const marginPx = context.kept > 0 ? EXPAND_MARGIN_PX : 0;
      reportGive?.({
        element: root,
        rigidPx: rigidWidth(
          root,
          rootWidth,
          free,
          widthOf,
          leaf,
          foldPx + context.px + marginPx - widthOf(prefix),
        ),
        text: leaf,
      });
      const next = planFold({
        hidden: Math.min(hidden, count),
        count,
        deficit: leaf.scrollWidth - leaf.clientWidth,
        free,
        widths: record.widths,
        foldUnit: record.foldUnit,
      });
      if (next !== hidden) setHidden(next);
    },
    { deps: [trailKey, hidden, count, reportGive] },
  );
  // Withdraw the report with the trail.
  useEffect(() => {
    if (reportGive === null) return;
    return () => reportGive(null);
  }, [reportGive]);

  return Math.min(hidden, count);
}

/**
 * What the trail cannot give, less its leaf: its width, less its free space,
 * the leaf, the crumbs wiping out (decoration, first to go) and whatever the
 * ancestor run would give back folded all the way (`foldDelta`, negative).
 */
function rigidWidth(
  root: HTMLElement,
  rootWidth: number,
  free: number,
  widthOf: (el: Element | null) => number,
  leaf: HTMLElement,
  foldDelta: number,
): number {
  const leaving = widthOf(root.querySelector(`[${CRUMB_LEAVING_ATTR}]`));
  return Math.max(0, rootWidth - free - widthOf(leaf) - leaving + foldDelta);
}
