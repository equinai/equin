import type {
  CardId,
  CardSummary,
  NodeId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import type { CardRecord } from "@plugins/apps/plugins/flashcards/plugins/memory/core";

/** A section of a deck, as the list reads it. */
export interface SectionNode {
  readonly id: NodeId;
  readonly parentId: NodeId | null;
  readonly title: string;
  readonly rank: string;
}

/** Where a card sits: one section, at a rank among its cards. */
export interface Placement {
  readonly cardId: CardId;
  readonly nodeId: NodeId;
  readonly rank: string;
}

/**
 * One card of the All cards list. A card placed in several shown sections is
 * ONE row whose `nodeIds` name each of them: the list groups by that
 * multi-valued field, so it shows under each — one record, one selection,
 * one memory.
 */
export interface CardRow {
  readonly cardId: CardId;
  /** The shown sections holding it, in deck order (never empty). */
  readonly nodeIds: readonly NodeId[];
  /** Its rank in each of those sections: where it stands among that section's cards. */
  readonly ranks: ReadonlyMap<NodeId, string>;
  /** The card in words (the deck's summary fields): what a search reads. */
  readonly summary: string;
  /** What is remembered of it in the deck's direction; null: never asked. */
  readonly record: CardRecord | null;
}

const byRank = (a: { rank: string }, b: { rank: string }) =>
  a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;

/** The sections in deck order: depth first, siblings by rank. */
export function sectionsInOrder(nodes: readonly SectionNode[]): SectionNode[] {
  const ids = new Set(nodes.map((n) => n.id));
  const children = new Map<NodeId | null, SectionNode[]>();
  for (const n of nodes) {
    const parent =
      n.parentId !== null && ids.has(n.parentId) ? n.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(n);
    children.set(parent, list);
  }
  const out: SectionNode[] = [];
  const walk = (parent: NodeId | null): void => {
    for (const n of [...(children.get(parent) ?? [])].sort(byRank)) {
      out.push(n);
      walk(n.id);
    }
  };
  walk(null);
  return out;
}

/**
 * The cards of the shown sections, each once, in deck order: sections depth
 * first, a section's cards by their rank in it; a card in two sections sits
 * where its first one puts it, and carries its rank in each (`ranks`: the
 * list's `groupRank`, so under its second section it stands at its rank
 * there). A
 * placement of a card the summaries do not hold yet (a write landing between
 * the two reads) is left out until they do.
 */
export function cardRows(input: {
  nodes: readonly SectionNode[];
  placements: readonly Placement[];
  summaries: readonly CardSummary[];
  records: readonly CardRecord[];
  /** The sections shown (a closed set: a section stands for itself only). */
  shown: ReadonlySet<string>;
}): CardRow[] {
  const summary = new Map(input.summaries.map((s) => [s.cardId, s.summary]));
  const record = new Map(input.records.map((r) => [r.cardId, r]));
  const placed = new Map<NodeId, Placement[]>();
  for (const p of input.placements) {
    const list = placed.get(p.nodeId) ?? [];
    list.push(p);
    placed.set(p.nodeId, list);
  }
  const rows = new Map<
    CardId,
    { summary: string; nodeIds: NodeId[]; ranks: Map<NodeId, string> }
  >();
  for (const node of sectionsInOrder(input.nodes)) {
    if (!input.shown.has(node.id)) continue;
    for (const p of [...(placed.get(node.id) ?? [])].sort(byRank)) {
      const text = summary.get(p.cardId);
      if (text === undefined) continue;
      const row = rows.get(p.cardId);
      if (row === undefined)
        rows.set(p.cardId, {
          summary: text,
          nodeIds: [node.id],
          ranks: new Map([[node.id, p.rank]]),
        });
      else if (!row.nodeIds.includes(node.id)) {
        row.nodeIds.push(node.id);
        row.ranks.set(node.id, p.rank);
      }
    }
  }
  return [...rows].map(([cardId, row]) => ({
    cardId,
    nodeIds: row.nodeIds,
    ranks: row.ranks,
    summary: row.summary,
    record: record.get(cardId) ?? null,
  }));
}

/** How many distinct cards the sections hold (a card in two counts once). */
export function cardsIn(
  placements: readonly Placement[],
  sections: ReadonlySet<string>,
): number {
  const cards = new Set<string>();
  for (const p of placements) if (sections.has(p.nodeId)) cards.add(p.cardId);
  return cards.size;
}
