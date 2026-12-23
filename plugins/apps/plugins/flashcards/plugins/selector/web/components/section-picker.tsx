import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { useMemo, useState, type ReactElement, type ReactNode } from "react";
import type { DeckFields } from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { useFieldTypeParts } from "@plugins/apps/plugins/flashcards/plugins/decks/web";
import {
  GenerateMore,
  type GenerationRow,
} from "@plugins/apps/plugins/flashcards/plugins/generate/web";
import type { DeckProgress } from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import { Meter } from "@plugins/primitives/plugins/css/plugins/meter/web";
import {
  checkStates,
  toggleChecked,
  type CheckState,
} from "@plugins/primitives/plugins/tree/core";
import {
  RowFoldColumn,
  type RowFoldTriggerProps,
} from "@plugins/primitives/plugins/virtual-rows/plugins/row-fold/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import type { NodeRow } from "../internal/deck-reads";
import "./section-picker.css";

const chevronIcon = symbol("chevron-right");

/** One row of the picker: a section, how deep it sits, whether it folds. */
interface Line {
  node: NodeRow;
  depth: number;
  parent: boolean;
}

const lineKey = (line: Line) => line.node.id;

const byRank = (a: NodeRow, b: NodeRow) =>
  a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;

/**
 * What to study (the prototype's `.tree`): the deck's sections as a tree of
 * tri-state boxes — a section and everything in it, any of them, in any
 * order, several at once; nothing is locked — each with how many cards it
 * holds and how much of it is known. A section with sections under it folds.
 * A lesson (a section with notes) of a deck that writes cards offers "10
 * more" on hover.
 */
export function SectionPicker({
  fields,
  nodes,
  picked,
  progress,
  generations,
  examples,
  scrolls,
  onPick,
}: {
  fields: DeckFields;
  nodes: readonly NodeRow[];
  picked: ReadonlySet<string>;
  progress: DeckProgress;
  generations: readonly GenerationRow[];
  /** Draw each section's example (as the deck's `example` field's type draws it) after its title. */
  examples: boolean;
  /** The tree scrolls in its own box (the deck card caps it), else it flows in its pane. */
  scrolls: boolean;
  onPick: (next: ReadonlySet<string>) => void;
}): ReactElement {
  const partsOf = useFieldTypeParts();
  const exampleField =
    fields.example === undefined
      ? undefined
      : fields.fields.find((f) => f.id === fields.example);
  const Example =
    examples && exampleField !== undefined
      ? partsOf(exampleField.type)?.Example
      : undefined;
  const generates = fields.generate;
  const lastGeneration = new Map(
    generations.map((g) => [g.nodeId, g] as const),
  );
  // Folded sections: this page's. To start with, the top sections are open
  // and every deeper section with sections under it is folded (the
  // prototype's home-ml: domains open on their areas, a big tree stays short).
  const [folded, setFolded] = useState<ReadonlySet<string>>(() =>
    deepParents(nodes),
  );
  const states = checkStates(nodes, picked);
  const tally = new Map(progress.sections.map((s) => [s.nodeId, s] as const));
  const children = useMemo(() => {
    const byParent = new Map<string | null, NodeRow[]>();
    for (const n of nodes) {
      const list = byParent.get(n.parentId) ?? [];
      list.push(n);
      byParent.set(n.parentId, list);
    }
    for (const list of byParent.values()) list.sort(byRank);
    return byParent;
  }, [nodes]);
  // The rows drawn: a folded section's sections are left out. The open set
  // they were flattened under (every section with sections, unless folded)
  // is what the fold reads its toggles from.
  const { lines, openKeys } = useMemo(() => {
    const drawn: Line[] = [];
    const walk = (parent: string | null, depth: number): void => {
      for (const n of children.get(parent) ?? []) {
        const isParent = children.has(n.id);
        drawn.push({ node: n, depth, parent: isParent });
        if (isParent && !folded.has(n.id)) walk(n.id, depth + 1);
      }
    };
    walk(null, 0);
    const open = new Set<string>();
    for (const id of children.keys())
      if (id !== null && !folded.has(id)) open.add(id);
    return {
      lines: drawn as readonly Line[],
      openKeys: open as ReadonlySet<string>,
    };
  }, [children, folded]);
  // The whole deck at once (the prototype's `.tn.all`): the tree's root box.
  // A pick is closed, so every section is in it exactly when all are picked.
  const allState: CheckState =
    nodes.length > 0 && nodes.every((n) => picked.has(n.id))
      ? "on"
      : picked.size > 0
        ? "some"
        : "off";

  return (
    <SectionsBox scrolls={scrolls}>
      <div role="treeitem" aria-level={1} className="fc-section fc-section-all">
        <span />
        <PickButton
          state={allState}
          onPress={() =>
            onPick(
              allState === "on" ? new Set() : new Set(nodes.map((n) => n.id)),
            )
          }
        >
          <span className="fc-section-title">All</span>
          <span className="fc-section-n">{progress.deck.total}</span>
        </PickButton>
        <KnownBar tally={progress.deck} title="All" />
      </div>
      <RowFoldColumn
        items={lines}
        getKey={lineKey}
        openKeys={openKeys}
        gap="none"
      >
        {({ node, depth, parent }, { disclosure }) => {
          const state: CheckState = states.get(node.id) ?? "off";
          const t = tally.get(node.id) ?? { known: 0, total: 0 };
          // A tree's item says whether it is expanded; its caret, the
          // control that folds it, says so too.
          const trigger = parent ? disclosure(node.id) : undefined;
          return (
            <div
              role="treeitem"
              aria-level={depth + 1}
              {...trigger}
              className="fc-section"
              data-parent={parent ? "" : undefined}
              data-depth={depth}
            >
              {trigger !== undefined ? (
                <FoldCaret
                  trigger={trigger}
                  onToggle={() =>
                    setFolded((cur) => {
                      const next = new Set(cur);
                      if (next.has(node.id)) next.delete(node.id);
                      else next.add(node.id);
                      return next;
                    })
                  }
                />
              ) : (
                <span />
              )}
              <PickButton
                state={state}
                onPress={() => onPick(toggleChecked(nodes, picked, node.id))}
              >
                <span className="fc-section-title">{node.title}</span>
                {Example !== undefined && node.example !== null ? (
                  <Example example={node.example} />
                ) : null}
                <span className="fc-section-n">{t.total}</span>
              </PickButton>
              {generates !== undefined && node.notes !== null ? (
                <GenerateMore
                  nodeId={node.id}
                  what={generates.what}
                  generation={lastGeneration.get(node.id) ?? null}
                />
              ) : null}
              <KnownBar tally={t} title={node.title} />
            </div>
          );
        }}
      </RowFoldColumn>
    </SectionsBox>
  );
}

/** A row's last two columns: how much of its cards is known, as a bar and a percentage. */
function KnownBar({
  tally,
  title,
}: {
  tally: DeckProgress["deck"];
  title: string;
}): ReactElement {
  const share = tally.total === 0 ? 0 : tally.known / tally.total;
  return (
    <>
      <Meter value={share} label={`${title}: known`} />
      <span className="fc-section-pct">{Math.round(share * 100)}%</span>
    </>
  );
}

/** A section with sections under it: its fold caret, the fold's trigger. */
function FoldCaret({
  trigger,
  onToggle,
}: {
  trigger: RowFoldTriggerProps;
  onToggle: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      className="fc-section-caret"
      {...trigger}
      aria-label={trigger["aria-expanded"] ? "Fold" : "Unfold"}
      onClick={onToggle}
    >
      <Icon icon={chevronIcon} className="fc-section-caret-icon" />
    </button>
  );
}

/** A row's tri-state box and its name, pressed as one checkbox. */
function PickButton({
  state,
  onPress,
  children,
}: {
  state: CheckState;
  onPress: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === "on" ? true : state === "some" ? "mixed" : false}
      className="fc-section-pick"
      onClick={onPress}
    >
      <span className="fc-section-box" data-state={state}>
        {state === "some" ? "–" : "✓"}
      </span>
      <span className="fc-section-name">{children}</span>
    </button>
  );
}

/** The sections below the top level that hold sections: folded to start with. */
function deepParents(nodes: readonly NodeRow[]): Set<string> {
  const parents = new Set<string>();
  for (const n of nodes) if (n.parentId !== null) parents.add(n.parentId);
  const top = new Set<string>(
    nodes.filter((n) => n.parentId === null).map((n) => n.id),
  );
  return new Set([...parents].filter((id) => !top.has(id)));
}

/**
 * The tree's box: its own scroller on the deck card (capped there by
 * `.fc-deck-body .fc-sections`), so the faces and Play below stay on screen;
 * a plain box in the round's settings pane, which scrolls whole. Never a
 * scroller there: unbounded, it would be the row fold's window, every row
 * drawn.
 */
function SectionsBox({
  scrolls,
  children,
}: {
  scrolls: boolean;
  children: ReactNode;
}): ReactElement {
  return scrolls ? (
    <Scroll className="fc-sections" role="tree">
      {children}
    </Scroll>
  ) : (
    <div className="fc-sections" role="tree">
      {children}
    </div>
  );
}
