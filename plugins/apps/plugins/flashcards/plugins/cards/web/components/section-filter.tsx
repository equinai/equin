import { useMemo, type ReactElement } from "react";
import type { NodeId } from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { SegmentedControl } from "@plugins/primitives/plugins/css/plugins/toggle-chip/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { InlinePopover } from "@plugins/primitives/plugins/overlay/plugins/popover/web";
import { toggleChecked } from "@plugins/primitives/plugins/tree/core";
import {
  TagPickerPanel,
  type TagPickerRow,
} from "@plugins/tag-tree/plugins/picker/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { SectionNode } from "../internal/card-rows";

const chevronIcon = symbol("expand-more");

/**
 * Which sections the list shows — the pane's own choice, never the deck's:
 * the sections picked for rounds (`rounds`, read from the deck as it is
 * now), every section (`all`), or the ones ticked here (`some`, a closed
 * set). Looking at other sections never changes what a round asks.
 */
export type SectionChoice =
  | { readonly kind: "rounds" }
  | { readonly kind: "all" }
  | { readonly kind: "some"; readonly ids: ReadonlySet<string> };

/**
 * The section chip of the list's toolbar (the mock's `Selected sections ▾`):
 * a menu with Selected for rounds / All sections, and the deck's sections as
 * a tree of tick boxes, each with how many cards it holds.
 */
export function SectionFilter({
  sections,
  choice,
  shown,
  counts,
  onChange,
}: {
  sections: readonly SectionNode[];
  choice: SectionChoice;
  /** The sections the choice shows, closed (a section ticked whole ticks its children). */
  shown: ReadonlySet<string>;
  /** Each section's distinct cards, its subtree's included. */
  counts: ReadonlyMap<string, number>;
  onChange: (next: SectionChoice) => void;
}): ReactElement {
  const rows = useMemo(
    (): TagPickerRow[] =>
      sections.map((s) => ({
        id: s.id,
        name: s.title,
        parentId: s.parentId,
        rank: s.rank,
        color: null,
        childColors: null,
        icon: null,
      })),
    [sections],
  );
  // The tree's leaves picked: a parent's box is derived (ticked when all
  // its children are), so `selected` holds every shown section.
  const selected = useMemo(() => [...shown], [shown]);
  const label =
    choice.kind === "rounds"
      ? "Selected for rounds"
      : choice.kind === "all"
        ? "All sections"
        : shown.size === 1
          ? (sections.find((s) => shown.has(s.id))?.title ?? "1 section")
          : `${leafCount(sections, shown)} sections`;
  return (
    <InlinePopover
      width="picker"
      layout="picker"
      maxHeight="xl"
      header={
        <SegmentedControl<"rounds" | "all">
          label="Sections shown"
          options={[
            { id: "rounds", label: "Selected for rounds" },
            { id: "all", label: "All sections" },
          ]}
          value={choice.kind === "some" ? null : choice.kind}
          onChange={(kind) => onChange({ kind })}
        />
      }
      trigger={
        <Button variant="outline" data-part="fc.cards-sections">
          {label}
          <Icon icon={chevronIcon} />
        </Button>
      }
    >
      <TagPickerPanel
        tags={rows}
        selected={selected}
        indicator="checkbox"
        counts={counts}
        search={false}
        autoFocus={false}
        defaultExpanded="roots"
        noun="section"
        onPick={(id) => {
          if (id === null) return;
          onChange({
            kind: "some",
            ids: toggleChecked(sections, shown, id as NodeId),
          });
        }}
      />
    </InlinePopover>
  );
}

/** How many of the shown sections hold no section of their own (what the chip counts). */
function leafCount(
  sections: readonly SectionNode[],
  shown: ReadonlySet<string>,
): number {
  const parents = new Set(sections.map((s) => s.parentId));
  return sections.filter((s) => shown.has(s.id) && !parents.has(s.id)).length;
}
