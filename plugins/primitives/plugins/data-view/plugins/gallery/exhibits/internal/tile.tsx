import { useState, type ReactNode } from "react";
import { symbol } from "@plugins/ui/plugins/icons/core";
import {
  DataView,
  type FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import {
  defineDataView,
  type DataViewLockedView,
} from "@plugins/primitives/plugins/data-view/core";
import type { GalleryViewOptions } from "../../web";

/** One flashcard: its glyph (the tile's mark), the word, what it means and
 *  where it stands in memory. */
interface Card {
  id: string;
  glyph: string;
  word: string;
  meaning: string;
  state: string;
}

const CARDS: Card[] = [
  ["☀", "suno", "sun, light", "Known"],
  ["☾", "mun", "moon, star", "Resting"],
  ["♥", "olin", "to love", "Ready"],
  ["✿", "kasi", "plant, tree", "New"],
  ["≈", "telo", "water, liquid", "Ready"],
  ["▲", "nena", "bump, hill, nose", "Resting"],
  ["●", "sike", "circle, wheel, year", "Known"],
  ["✋", "luka", "hand, arm, five", "New"],
].map(([glyph, word, meaning, state], i) => ({
  id: `card-${i}`,
  glyph: glyph!,
  word: word!,
  meaning: meaning!,
  state: state!,
}));

const FIELDS: FieldDef<Card>[] = [
  { id: "glyph", label: "Glyph", type: "text", value: (c) => c.glyph },
  {
    id: "word",
    label: "Word",
    type: "text",
    value: (c) => c.word,
    primary: true,
  },
  { id: "meaning", label: "Meaning", type: "text", value: (c) => c.meaning },
  { id: "state", label: "Memory", type: "text", value: (c) => c.state },
];

/** The glyph is the tile's mark; the meaning its subtitle; the memory state
 *  its tokens line. */
const PLACE = { glyph: "lead", meaning: "line2", state: "trail" } as const;

const VIEWS: readonly DataViewLockedView[] = [
  {
    id: "all",
    name: "All",
    icon: symbol("grid-view"),
    view: { type: "gallery" },
  },
];

const VIEW_OPTIONS = {
  gallery: { card: "tile" } satisfies GalleryViewOptions,
};

const TILE = defineDataView("primitives.data-view.gallery.exhibit.tile");

/**
 * The `tile` card: no picture — the glyph large and centred, the word and
 * its meaning under it, the memory state at the tile's foot. A click
 * selects a tile (the ring).
 */
export default function GalleryTileExhibit(): ReactNode {
  const [selected, setSelected] = useState<string | undefined>(undefined);
  return (
    <DataView<Card>
      rows={CARDS}
      fields={FIELDS}
      rowKey={(c) => c.id}
      storageKey={TILE}
      views={["gallery"]}
      defaultView="all"
      viewEdits={{ mode: "draft", home: "all", locked: VIEWS }}
      viewOptions={VIEW_OPTIONS}
      place={PLACE}
      selectedRowId={selected}
      onRowActivate={(c) => setSelected(c.id)}
      emptyState="No cards."
    />
  );
}
