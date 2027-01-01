import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Input } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import {
  Text,
  rolePickClass,
  rolePickScope,
} from "@plugins/primitives/plugins/css/plugins/text/web";
import {
  TOP_SEARCH_FIELD_PICK,
  TOP_SEARCH_HEADING_PICK,
  TOP_SEARCH_TITLE_PICK,
} from "@plugins/ui/plugins/tokens/plugins/top-search/core";
import { Kbd } from "@plugins/primitives/plugins/overlay/plugins/tooltip/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { useSurfaceShortcuts } from "@plugins/primitives/plugins/shortcuts/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { Gesture } from "@plugins/primitives/plugins/link-gesture/core";
import { gestureOf } from "@plugins/primitives/plugins/link-gesture/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { RowActions } from "@plugins/primitives/plugins/row-actions/web";
import { focusElement } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import {
  foldResource,
  matchResource,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { stepActive } from "../internal/navigation";
import type { TopSearchItem, TopSearchResults } from "../internal/types";
import "./top-search.css";

const searchIcon = symbol("search");
const closeIcon = symbol("close");

export interface TopSearchProps {
  /** What the field searches, said in its placeholder ("Search 3,515 songs,
   *  artists and tags"). */
  placeholder: string;
  /** The field's name for assistive tech and the `/` shortcut's label. */
  label: string;
  query: string;
  onQueryChange: (query: string) => void;
  /** The panel's rows for `query` (with nothing typed: what to offer, e.g.
   *  recent searches), as a read: loading and a failure are the panel's to
   *  draw. */
  results: TopSearchResults;
  /** A row above the results while something is typed (where to search:
   *  Everywhere / In <this page>). */
  scope?: ReactNode;
}

/**
 * An app's one search, for the app shell's top strip (`AppShellLayout
 * searchSlot`): the pill field, and under it, while it is open, the results
 * panel.
 *
 * The panel opens as the field is focused or typed in, and closes on Escape,
 * a press outside, or a pick. ↑ / ↓ move the active row (the field keeps
 * focus), ↵ picks it, Escape closes the panel (and, closed, clears the
 * field); `/` focuses the field from anywhere on the surface. The active row
 * shows its actions and what ↵ does.
 *
 * Its look is the top-search token group's.
 */
export function TopSearch({
  placeholder,
  label,
  query,
  onQueryChange,
  results,
  scope,
}: TopSearchProps): ReactNode {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const items: readonly TopSearchItem[] = foldResource(results, {
    loading: () => [],
    error: () => [],
    ready: (found) => found.sections.flatMap((s) => s.items),
  });
  const activeItem = items[Math.min(active, items.length - 1)];
  // Found, with no row, no "nothing found" and no scope row: no panel (an
  // app with no recent searches yet, focused with nothing typed).
  const nothingToShow = foldResource(results, {
    loading: () => false,
    error: () => false,
    ready: (found) =>
      items.length === 0 &&
      found.empty === undefined &&
      (query === "" || scope === undefined),
  });

  // A press anywhere but the search closes the panel.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  // The field is in the strip, always on screen: focusing it reveals nothing.
  const focus = () => focusElement(input.current, { reveal: false });
  useSurfaceShortcuts([
    {
      id: "top-search.focus",
      keys: "/",
      label,
      group: "Search",
      handler: focus,
    },
    {
      // Where "/" is shifted (German layouts).
      id: "top-search.focus-shifted",
      keys: "shift+/",
      label,
      group: "Search",
      handler: focus,
    },
  ]);

  const show = () => {
    setOpen(true);
    setActive(0);
  };
  const pick = (item: TopSearchItem, gesture: Gesture) => {
    item.onPick(gesture);
    if (item.keepsOpen) {
      setActive(0);
      focus();
      return;
    }
    setOpen(false);
    input.current?.blur();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return show();
      setActive((a) =>
        stepActive(
          Math.min(a, items.length - 1),
          items.length,
          e.key === "ArrowDown" ? "down" : "up",
        ),
      );
    } else if (e.key === "Enter") {
      if (open && activeItem !== undefined) {
        e.preventDefault();
        pick(activeItem, gestureOf(e));
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (open) {
        setOpen(false);
        input.current?.blur();
      } else onQueryChange("");
    }
  };

  return (
    <div
      ref={box}
      className="top-search"
      data-open={open ? "" : undefined}
      data-part="top-search"
      // Focus moving on to something outside (Tab) closes the panel. A
      // press closes it by the listener above; a focus going nowhere (a
      // press on a row, the window losing focus) is no move.
      onBlur={(e) => {
        const to = e.relatedTarget;
        if (to !== null && !box.current?.contains(to)) setOpen(false);
      }}
    >
      {/* The field's text takes the type the theme picks
          (`TOP_SEARCH_FIELD_PICK`, unset the field's own `body`). */}
      <label
        className="top-search-field"
        data-part="top-search.field"
        style={rolePickScope(TOP_SEARCH_FIELD_PICK)}
      >
        <Icon icon={searchIcon} className="top-search-icon" aria-hidden />
        <Input
          ref={input}
          className={rolePickClass(TOP_SEARCH_FIELD_PICK.fallback)}
          keep={transient(
            "the app's search query: held by the app, which names it in the URL it opens",
          )}
          value={query}
          placeholder={placeholder}
          aria-label={label}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={
            open && activeItem ? `${listId}-${activeItem.key}` : undefined
          }
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            onQueryChange(e.target.value);
            show();
          }}
          onFocus={() => setOpen(true)}
          onMouseDown={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {query !== "" ? (
          <button
            type="button"
            className="top-search-clear"
            aria-label="Clear"
            onClick={() => {
              onQueryChange("");
              focus();
            }}
          >
            <Icon icon={closeIcon} className="size-3" />
          </button>
        ) : (
          !open && <Kbd>/</Kbd>
        )}
      </label>
      {open && !nothingToShow && (
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          className="top-search-panel"
          data-part="top-search.panel"
        >
          <Scroll
            className="top-search-panel-body"
            keep={transient(
              "the results panel opens at its top, on each search",
            )}
          >
            {query !== "" && scope}
            {matchResource(results, {
              loading: () => <Loading variant="rows" count={4} />,
              ready: (found) =>
                items.length === 0
                  ? found.empty
                  : found.sections.map((section) =>
                      section.items.length === 0 ? null : (
                        <Fragment key={section.key}>
                          {section.ruled ? (
                            <div className="top-search-rule" aria-hidden />
                          ) : section.label !== undefined ? (
                            <div className="top-search-heading">
                              <Text
                                pick={TOP_SEARCH_HEADING_PICK}
                                tone="faint"
                                className="top-search-heading-label"
                              >
                                {section.label}
                              </Text>
                              {section.count !== undefined &&
                                section.count > 1 && (
                                  <Text
                                    pick={TOP_SEARCH_HEADING_PICK}
                                    tone="faint"
                                  >
                                    {section.count.toLocaleString()}
                                  </Text>
                                )}
                            </div>
                          ) : null}
                          {section.items.map((item) => (
                            <TopSearchRow
                              key={item.key}
                              id={`${listId}-${item.key}`}
                              item={item}
                              active={item === activeItem}
                              onHover={() => setActive(items.indexOf(item))}
                              onPick={(gesture) => pick(item, gesture)}
                            />
                          ))}
                        </Fragment>
                      ),
                    ),
            })}
          </Scroll>
        </div>
      )}
    </div>
  );
}

function TopSearchRow({
  id,
  item,
  active,
  onHover,
  onPick,
}: {
  id: string;
  item: TopSearchItem;
  active: boolean;
  onHover: () => void;
  onPick: (gesture: Gesture) => void;
}): ReactNode {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      className="group/top-search-row top-search-row"
      data-active={active ? "" : undefined}
      data-look={item.look}
      data-part="top-search.row"
      onMouseMove={active ? undefined : onHover}
      onClick={(e) => onPick(gestureOf(e))}
    >
      <span className="top-search-lead">{item.lead}</span>
      <div className="top-search-text">
        {/* A result's name takes the type the theme picks; a compact row (a
            recent search, Show all) names no result and stays a label. */}
        {item.look === "compact" ? (
          <Text variant="label" className="top-search-title">
            {item.title}
          </Text>
        ) : (
          <Text pick={TOP_SEARCH_TITLE_PICK} className="top-search-title">
            {item.title}
          </Text>
        )}
        {item.meta !== undefined && (
          <Text variant="caption" tone="faint">
            {item.meta}
          </Text>
        )}
      </div>
      {/* The active row's; on touch no row is active before it is tapped, so
          every row shows its controls. */}
      <span className="top-search-end invisible group-data-active/top-search-row:visible touch:visible">
        {/* The row's own controls act alone: a click on one is not a pick. */}
        <span onClick={(e) => e.stopPropagation()} className="contents">
          <RowActions pin={null} alwaysVisible>
            {item.actions}
          </RowActions>
        </span>
        {/* What ↵ does: nothing to a finger, and room a narrow strip gives
            to the title instead. */}
        <span className="contents touch:hidden @max-[40rem]/top-strip:hidden">
          <Text variant="caption" tone="faint">
            {item.hint}
          </Text>
          <Kbd>↵</Kbd>
        </span>
      </span>
    </div>
  );
}

/**
 * The panel's "nothing found": a round glyph, what was not found, where it
 * looked, and what to do instead (search elsewhere).
 */
export function TopSearchEmpty({
  glyph,
  title,
  detail,
  remedies,
}: {
  glyph: ReactNode;
  title: ReactNode;
  detail: ReactNode;
  /** What to do instead (Search everywhere, Search YouTube): buttons. */
  remedies?: ReactNode;
}): ReactNode {
  return (
    <div className="top-search-empty" data-part="top-search.empty">
      <span className="top-search-empty-glyph">{glyph}</span>
      <Text variant="label" strong>
        {title}
      </Text>
      <Text variant="caption" tone="faint">
        {detail}
      </Text>
      {remedies !== undefined && (
        <div className="top-search-empty-actions">{remedies}</div>
      )}
    </div>
  );
}
