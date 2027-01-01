import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useDataViewControls } from "@plugins/primitives/plugins/data-view/web";
import {
  BottomSheet,
  Button,
  DetentSheet,
  type SheetDetent,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { OverlayInteractive } from "@plugins/primitives/plugins/css/plugins/overlay/web";
import { ChipRail } from "../parts/chip-rail";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { useResizeObserver } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { tagColor } from "@plugins/tag-tree/plugins/engine/core";
import { TagMark } from "@plugins/tag-tree/plugins/picker/web";
import type {
  ShownPlace,
  PlaceTag,
} from "@plugins/apps/plugins/places/plugins/places-core/core";
import {
  applySidebarState,
  includedTags,
  sidebarState,
  toggleTag,
} from "../../core";
import { TagSidebar } from "./tag-sidebar";

const tagsIcon = symbol("label");

/** What the one sheet shows, and how it rests and goes. */
interface SheetContent {
  /** Which surface: a change raises or lowers the sheet. */
  key: string;
  label: string;
  peek: number;
  node: ReactNode;
  /** Thrown below its peek: gone. Absent (the list): it stops at its peek. */
  onDismiss?: () => void;
}

/** What the phone's chrome covers of the map, in px from each edge. */
export interface PhoneCover {
  top: number;
  bottom: number;
}

/**
 * How much of the sheet its peek shows: the list's header and the start of
 * its first row; a card's name, kind and rating.
 */
const LIST_PEEK = 148;
const CARD_PEEK = 200;

/**
 * The Places screen on a phone — the surface's `asideEnd`, drawn bare over
 * the whole map (data-view's phone rule for an overlay surface), inside the
 * presets DataView's controls. One surface at a time:
 *
 * - **The chips** under the search pill: the filter (the whole tag tree in a
 *   sheet, a count while tags are picked), Want to go, Been, then the
 *   top-level tags — each a view onto the sidebar's filter state
 *   (`toggleTag`), so a chip and the filter sheet's tree agree.
 * - **One sheet** standing on the bottom edge (`DetentSheet`: peek / half /
 *   full), showing one thing at a time, the first of: a selected place's
 *   card, raised to half so its pin shows above it (the map pans a covered
 *   selection into what the sheet leaves); the Ask thread while it is shown,
 *   raised to half; else the list — the places in view, or the page laid
 *   over the map. Thrown down, a card closes (back to the thread or the
 *   list) and the thread hides (back to the list; the run goes on).
 * - `onCover` reports what the chips and the sheet cover, for the map's
 *   padding (the fit, the selection's pan, "in view").
 */
export function PlacesPhoneChrome({
  places,
  tags,
  list,
  thread,
  card,
  onCloseCard,
  onCover,
}: {
  places: readonly ShownPlace[];
  tags: readonly PlaceTag[];
  /** The sheet's list in its sheet form (`form="sheet"`), and the sheet's name while it shows. */
  list: { label: string; node: ReactNode };
  /** The Ask thread in its sheet form while it is shown, and how it hides — or null. */
  thread: { node: ReactNode; onHide: () => void } | null;
  /** The open place's card in its sheet frame, keyed by what it shows — or null. */
  card: { key: string; node: ReactNode } | null;
  onCloseCard: () => void;
  onCover: (cover: PhoneCover) => void;
}): ReactNode {
  const [filterOpen, setFilterOpen] = useState(false);
  // What the sheet shows: the card, else the thread, else the list.
  const shown: SheetContent =
    card !== null
      ? {
          key: `card:${card.key}`,
          label: "Place",
          peek: CARD_PEEK,
          node: card.node,
          onDismiss: onCloseCard,
        }
      : thread !== null
        ? {
            key: "thread",
            label: "Ask Sonnet",
            peek: LIST_PEEK,
            node: thread.node,
            onDismiss: thread.onHide,
          }
        : { key: "list", label: list.label, peek: LIST_PEEK, node: list.node };
  // The sheet rests at its peek over the list; a card or the thread coming
  // in raises it to half (a card's pin above it), and the list coming back
  // lowers it.
  const [detent, setDetent] = useState<SheetDetent>(
    shown.key === "list" ? "peek" : "half",
  );
  const [seenKey, setSeenKey] = useState(shown.key);
  if (seenKey !== shown.key) {
    setSeenKey(shown.key);
    if (shown.key === "list") setDetent("peek");
    else if (seenKey === "list" || detent === "peek") setDetent("half");
  }

  // Where the chips end (the map's top padding) and where they start (the
  // full sheet stops under the search, over them). The chips' box runs from
  // the surface's top, the band's height its padding, so it resizes — and is
  // measured again — when the band does (a move alone resizes nothing).
  const chipsRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const [chips, setChips] = useState<{ top: number; bottom: number } | null>(
    null,
  );
  useResizeObserver([chipsRef], () => {
    const el = chipsRef.current;
    const row = rowRef.current;
    if (el === null || row === null) return;
    const next = { top: row.offsetTop, bottom: el.offsetHeight };
    setChips((prev) =>
      prev?.top === next.top && prev.bottom === next.bottom ? prev : next,
    );
  });
  // The sheet's height at rest — up to half: pulled up full, the list it
  // shows is still what the map showed under it.
  const [sheetCover, setSheetCover] = useState(0);
  const latestOnCover = useLatestRef(onCover);
  const chipsBottom = chips?.bottom ?? 0;
  useEffect(() => {
    latestOnCover.current({ top: chipsBottom, bottom: sheetCover });
  }, [chipsBottom, sheetCover, latestOnCover]);

  return (
    <>
      <ChipRail ref={chipsRef} rowRef={rowRef}>
        <FilterChips tags={tags} onOpenFilter={() => setFilterOpen(true)} />
      </ChipRail>
      {chips === null ? null : (
        <DetentSheet
          label={shown.label}
          detent={detent}
          onDetentChange={setDetent}
          peek={shown.peek}
          top={chips.top}
          {...(shown.onDismiss === undefined
            ? {}
            : { onDismiss: shown.onDismiss })}
          onCoverChange={(px) => {
            if (detent !== "full") setSheetCover(px);
          }}
        >
          {shown.node}
        </DetentSheet>
      )}
      <BottomSheet title="Tags" open={filterOpen} onOpenChange={setFilterOpen}>
        <TagSidebar places={places} tags={tags} form="sheet" />
      </BottomSheet>
    </>
  );
}

/**
 * The chips under the search: the filter's trigger (with how many tags are
 * picked), the two roles, then every top-level tag. Each toggles its tag in
 * the active preset's filter the way a click on its row in the tree does.
 */
function FilterChips({
  tags,
  onOpenFilter,
}: {
  tags: readonly PlaceTag[];
  onOpenFilter: () => void;
}): ReactNode {
  const { filter: controller } = useDataViewControls();
  const { filter, setFilter } = controller;
  const state = useMemo(() => sidebarState(filter), [filter]);
  const picked = new Set(includedTags(state));
  const picks = picked.size + state.exclude.length;
  // The roles first (Want to go, Been), then the other roots in tree order.
  const roots = tags
    .filter((t) => t.parentId === null)
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
  const shown = [
    ...(["want", "been"] as const).flatMap((role) =>
      roots.filter((t) => t.role === role),
    ),
    ...roots.filter((t) => t.role === null),
  ];
  return (
    <>
        <OverlayInteractive>
          <Button
            variant="floating"
            shape="pill"
            aria-label={picks > 0 ? `Tags — ${picks} picked` : "Tags"}
            onClick={onOpenFilter}
          >
            <Icon icon={tagsIcon} />
            {picks > 0 ? <Text variant="count">{picks}</Text> : null}
          </Button>
        </OverlayInteractive>
        {shown.map((tag) => {
          const on = picked.has(tag.id);
          const color = tagColor(tag.id, tags);
          return (
            <OverlayInteractive key={tag.id}>
              <Button
                variant="floating"
                shape="pill"
              pressed={on}
                onClick={() =>
                  setFilter(
                    applySidebarState(filter, toggleTag(state, tag.id, tags)),
                  )
                }
                // The tag's colour is user data: painted through `style`.
                style={
                  on
                    ? {
                        background: `color-mix(in srgb, ${color} 16%, var(--popover))`,
                        color: `color-mix(in srgb, ${color} 70%, black)`,
                      // Inside the chip: the chip row scrolls sideways, which cuts
                      // a ring drawn past the border.
                      boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${color} 55%, transparent)`,
                      }
                    : undefined
                }
              >
                <TagMark tag={tag} tags={tags} />
                {tag.name}
              </Button>
            </OverlayInteractive>
          );
        })}
    </>
  );
}
