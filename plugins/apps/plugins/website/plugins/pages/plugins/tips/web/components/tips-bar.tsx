import { useCallback, useMemo, useRef, useState } from "react";
import { symbol, type IconRef } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { SearchInput } from "@plugins/primitives/plugins/search/web";
import type { KeptText } from "@plugins/primitives/plugins/kept-state/core";
import { SegmentedControl } from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  cn,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { useSurfaceShortcuts } from "@plugins/primitives/plugins/shortcuts/web";
import { focusElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import { useInView } from "@plugins/primitives/plugins/dom/plugins/in-view/web";
import { TIP_SORTS, type TipSort, type TipsView } from "./tips-order";
import "./tips.css";

const SORT_ICON: Record<TipSort, IconRef> = {
  new: symbol("arrow-downward"),
  old: symbol("arrow-upward"),
  az: symbol("sort-by-alpha"),
  shuffle: symbol("shuffle"),
};
/** The trigger's own icon: the sort's, except a date order reads as "sort". */
const TRIGGER_ICON: Record<TipSort, IconRef> = {
  new: symbol("swap-vert"),
  old: symbol("swap-vert"),
  az: symbol("sort-by-alpha"),
  shuffle: symbol("shuffle"),
};
const caretIcon = symbol("expand-more");
const diceIcon = symbol("casino");

const VIEW_OPTIONS = [
  {
    id: "list",
    icon: <Icon icon={symbol("view-agenda")} active />,
    tooltip: "List",
  },
  {
    id: "grid",
    icon: <Icon icon={symbol("grid-view")} active />,
    tooltip: "Grid",
  },
] as const;

/**
 * The tips' bar: the search on the left, the sort and the List / Grid switch on
 * the right. It sticks under the site header while the tips scroll; at rest it
 * is see-through (the heading's glow runs under it), stuck it takes the page's
 * colour (`is-stuck`, read off a sentinel one header-height above its resting
 * place).
 */
export function TipsBar({
  query,
  sort,
  onSort,
  onReshuffle,
  view,
  onView,
}: {
  query: KeptText;
  sort: TipSort;
  onSort: (sort: TipSort) => void;
  onReshuffle: () => void;
  view: TipsView;
  onView: (view: TipsView) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback(
    () => focusElement(inputRef.current, { reveal: true }),
    [],
  );
  // Surface-scoped, and a plain key, so it yields to any focused text field.
  const shortcuts = useMemo(
    () => [
      {
        id: "website.tips.focus-search",
        keys: "/",
        label: "Search tips",
        handler: focusSearch,
      },
    ],
    [focusSearch],
  );
  useSurfaceShortcuts(shortcuts);

  const sentinel = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useInView(sentinel, (entry) =>
    setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0),
  );

  const [spin, setSpin] = useState(false);
  const label = TIP_SORTS[sort].short;

  return (
    <>
      <div ref={sentinel} className="website-tips-sentinel" aria-hidden />
      <div className={cn("website-tips-bar", stuck && "is-stuck")}>
        <SearchInput
          ref={inputRef}
          appearance="bare"
          wrapperClassName={cn("website-tips-search")}
          placeholder="Search tips"
          aria-label="Search tips"
          keep={query}
        />
        <div className="website-tips-tools">
          <DropdownMenu>
            <DropdownMenuTrigger
              className="website-tips-tool website-tips-sort"
              aria-label={`Sort: ${label}`}
              title={`Sort: ${label}`}
            >
              <Icon icon={TRIGGER_ICON[sort]} active />
              <span className="website-tips-sort-label">{label}</span>
              <Icon icon={caretIcon} active className="website-tips-caret" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              sideOffset={6}
              phone="anchored"
              className={cn("website-tips-menu")}
            >
              <DropdownMenuRadioGroup
                value={sort}
                onValueChange={(value: TipSort) => onSort(value)}
              >
                {(Object.keys(TIP_SORTS) as TipSort[]).map((id) => (
                  <DropdownMenuRadioItem key={id} value={id}>
                    <Icon icon={SORT_ICON[id]} active />
                    {TIP_SORTS[id].label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {sort === "shuffle" && (
            <button
              type="button"
              className={cn(
                "website-tips-tool website-tips-reshuffle",
                spin && "is-spun",
              )}
              title="Shuffle again"
              aria-label="Shuffle again"
              onClick={() => {
                onReshuffle();
                setSpin((s) => !s);
              }}
            >
              <Icon icon={diceIcon} active />
            </button>
          )}
          <SegmentedControl
            options={VIEW_OPTIONS}
            value={view}
            onChange={onView}
            variant="track"
            label="View"
            className="website-tips-view"
          />
        </div>
      </div>
    </>
  );
}
