import type { ReactNode } from "react";
import { DataView, type FieldDef, type FieldOption } from "../../web";
import { defineDataView, type DataViewLockedView } from "../../core";

/**
 * A grouped surface with hundreds of small groups — the shape of a large
 * Flashcards deck's All cards pane (2,990 cards in 784 nested tag sections,
 * a few cards each). What a grouped DataView pays should follow what is on
 * screen, not the number of groups: this is the surface that measures it
 * (`e2e/many-groups-mount.ts`).
 *
 * Fixture rows, nothing written: the views are locked (drafts only).
 */

interface Card {
  id: string;
  front: string;
  back: string;
  section: string;
}

/** 28 roots × 6 children × 3 grandchildren + their parents = 784 sections. */
function buildForest(): { options: FieldOption[]; leaves: string[] } {
  const options: FieldOption[] = [];
  const leaves: string[] = [];
  for (let r = 0; r < 28; r++) {
    const root = `s${r}`;
    options.push({ value: root, label: `Chapter ${r + 1}` });
    for (let c = 0; c < 6; c++) {
      const child = `${root}.${c}`;
      options.push({
        value: child,
        label: `Topic ${r + 1}.${c + 1}`,
        parent: root,
      });
      leaves.push(child);
      for (let g = 0; g < 3; g++) {
        const leaf = `${child}.${g}`;
        options.push({
          value: leaf,
          label: `Point ${r + 1}.${c + 1}.${g + 1}`,
          parent: child,
        });
        leaves.push(leaf);
      }
    }
  }
  return { options, leaves };
}

const FOREST = buildForest();

/** 2,990 cards spread over every section but the roots. */
const CARDS: Card[] = Array.from({ length: 2990 }, (_, i) => ({
  id: `c${i}`,
  front: `Question ${i + 1}: what does term ${i + 1} mean?`,
  back: `Answer ${i + 1}`,
  section: FOREST.leaves[i % FOREST.leaves.length]!,
}));

const FIELDS: FieldDef<Card>[] = [
  {
    id: "front",
    label: "Front",
    type: "text",
    value: (r) => r.front,
    primary: true,
  },
  { id: "back", label: "Back", type: "text", value: (r) => r.back },
  {
    id: "section",
    label: "Section",
    type: "tag",
    options: FOREST.options,
    value: (r) => r.section,
    visible: false,
  },
];

const GROUPED = {
  groupBy: { fieldId: "section", groupingId: "tree" },
  sort: [],
} as const;

const VIEWS: readonly DataViewLockedView[] = [
  { id: "gallery", name: "Gallery", view: { type: "gallery", ...GROUPED } },
  { id: "list", name: "List", view: { type: "list", ...GROUPED } },
];

const SURFACE = defineDataView("primitives.data-view.exhibit.many-groups");

export default function ManyGroupsExhibit(): ReactNode {
  return (
    <DataView<Card>
      rows={CARDS}
      fields={FIELDS}
      rowKey={(r) => r.id}
      storageKey={SURFACE}
      views={["gallery", "list"]}
      defaultView="gallery"
      viewEdits={{ mode: "draft", home: "gallery", locked: VIEWS }}
      emptyState="Nothing."
    />
  );
}
