import type { ReactNode } from "react";
import { symbol } from "@plugins/ui/plugins/icons/core";
import {
  DataView,
  type FieldDef,
} from "@plugins/primitives/plugins/data-view/web";
import {
  defineDataView,
  type DataViewLockedView,
  type RowDetailOptions,
} from "@plugins/primitives/plugins/data-view/core";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";

/** One card: a word, its meaning and the shelf it is on. */
interface Card {
  id: string;
  word: string;
  meaning: string;
  shelf: string;
}

const WORDS: readonly (readonly [string, string])[] = [
  ["telo", "water, liquid"],
  ["suno", "sun, light"],
  ["kili", "fruit, vegetable"],
  ["moku", "to eat, to drink"],
  ["pona", "good, simple"],
  ["lape", "to sleep, rest"],
  ["kasi", "plant, leaf"],
  ["waso", "bird, flying creature"],
  ["soweli", "animal, mammal"],
  ["tomo", "house, room"],
];
const SHELVES = ["Nature", "Food", "Home", "Feelings"];

/** `n` cards, the same set on every load. */
function cards(n: number): Card[] {
  return Array.from({ length: n }, (_, i) => {
    const [word, meaning] = WORDS[i % WORDS.length]!;
    return {
      id: `card-${i}`,
      word: `${word} ${i + 1}`,
      meaning,
      shelf: SHELVES[Math.floor(i / 9) % SHELVES.length]!,
    };
  });
}

const ROWS = cards(120);

const FIELDS: FieldDef<Card>[] = [
  {
    id: "word",
    label: "Word",
    type: "text",
    value: (c) => c.word,
    primary: true,
  },
  {
    id: "meaning",
    label: "Meaning",
    type: "text",
    value: (c) => c.meaning,
  },
  {
    id: "shelf",
    label: "Shelf",
    type: "text",
    value: (c) => c.shelf,
    groupable: true,
  },
];

/** The same records three ways: a gallery (windowed: 120 cards), grouped by
 *  shelf, and as rows — each opening a card in place. */
const VIEWS: readonly DataViewLockedView[] = [
  {
    id: "gallery",
    name: "Gallery",
    icon: symbol("grid-view"),
    view: { type: "gallery" },
  },
  {
    id: "by-shelf",
    name: "By shelf",
    icon: symbol("apps"),
    view: {
      type: "gallery",
      groupBy: { fieldId: "shelf", groupingId: "value" },
    },
  },
  {
    id: "rows",
    name: "Rows",
    icon: symbol("view-list"),
    view: { type: "list" },
  },
];

const OPEN = defineDataView("primitives.data-view.gallery.exhibit.open");

/** The detail a card opens onto: its meaning, and Next (`openNext`). */
const OPENING: RowDetailOptions<Card> = {
  detailOnActivate: true,
  detailExclusive: true,
  detail: (card, controls) => (
    <Stack gap="sm" align="start">
      <Text variant="body">{`${card.word} — ${card.meaning}`}</Text>
      <Text variant="caption" tone="muted">
        {`On the ${card.shelf} shelf. Activate the line above to close it.`}
      </Text>
      <Button variant="outline" onClick={() => controls.openNext()}>
        Next card
      </Button>
    </Stack>
  ),
};

/**
 * A card opened in place: in the gallery it becomes one tile across the
 * grid's full width, in its place in the flow (its summary line over the
 * detail), the other cards flowing around it; in the rows view the same
 * options open the detail under the row. Activating it again, or another
 * card, closes it.
 */
export default function GalleryOpenInPlaceExhibit(): ReactNode {
  return (
    <DataView<Card>
      rows={ROWS}
      fields={FIELDS}
      rowKey={(c) => c.id}
      storageKey={OPEN}
      views={["gallery", "list"]}
      defaultView="gallery"
      viewEdits={{ mode: "draft", home: "gallery", locked: VIEWS }}
      viewOptions={{ gallery: OPENING, list: OPENING }}
      emptyState="No cards."
    />
  );
}
