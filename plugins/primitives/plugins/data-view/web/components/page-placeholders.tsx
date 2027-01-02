import { createContext, useContext, type ReactNode } from "react";
import { railSpaceProps } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { DEFERRED_ATTR } from "@plugins/primitives/plugins/dom/plugins/in-view/core";
import { Loading, ShimmerBlock } from "@plugins/primitives/plugins/loading/web";
import type { DataViewPagePlaceholder } from "../../core";
import { PAGE_PLACEHOLDER_ATTR } from "../internal/use-visible-row-keys";

/**
 * How tall a placeholder is drawn, in px — the room its rows took when they
 * were released (`usePlaceholderHeights`), provided by the body around every
 * placeholder it draws (its own and each section's).
 */
export const PlaceholderHeightContext = createContext<
  ((p: DataViewPagePlaceholder) => number) | null
>(null);

/**
 * A paged read's pages drawn as placeholders: one element per page, as tall
 * as the rows it stands in for, drawn through `primitives/loading` — never a
 * row, so nothing of it reads as a value. Each carries its `key` as
 * `data-row-key`, so the viewport measures it like a row and reports it to
 * the read, which subscribes the page again once it is near the screen.
 *
 * A released page is deferred (`DEFERRED_ATTR`), not loading: it is read again
 * only as it nears the screen, and nothing on screen waits on it, so whatever
 * waits for the page to finish loading never waits on one nobody scrolled to.
 * Only rows on their way for the first time (`loading`) are `aria-busy`. Either way it is
 * replaced by its rows, so the scroll owner never keeps the reader's place by
 * it while a real row is on screen (auto-scroll's anchor skips both).
 */
export function PagePlaceholders(props: {
  placeholders: readonly DataViewPagePlaceholder[];
}): ReactNode {
  const heightOf = useContext(PlaceholderHeightContext);
  if (props.placeholders.length === 0) return null;
  if (heightOf === null) {
    throw new Error(
      "PagePlaceholders drawn outside a DataView body (no PlaceholderHeightContext)",
    );
  }
  return props.placeholders.map((p) => (
    <div
      key={p.key}
      data-row-key={p.key}
      {...{ [PAGE_PLACEHOLDER_ATTR]: "" }}
      {...(p.loading ? { "aria-busy": true } : { [DEFERRED_ATTR]: "" })}
      // A page not loaded yet keeps its height in an icon rail too.
      {...railSpaceProps}
      style={{ height: heightOf(p) }}
    >
      {p.loading ? (
        <Loading variant="block" className="size-full" />
      ) : (
        <ShimmerBlock className="size-full" />
      )}
    </div>
  ));
}
