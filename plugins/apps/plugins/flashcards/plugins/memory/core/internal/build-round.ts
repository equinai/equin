import type {
  CardId,
  NodeId,
  RoundMode,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import { mulberry32 } from "@plugins/packages/plugins/seeded-random/core";
import { isReady, recallNow, type Memory } from "./scheduler";

interface TreeNode {
  readonly id: NodeId;
  readonly parentId: NodeId | null;
  readonly rank: string;
}
interface Placement {
  readonly cardId: CardId;
  readonly nodeId: NodeId;
  readonly rank: string;
}

const byRank = <T extends { rank: string }>(a: T, b: T) =>
  a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;

/**
 * The cards of the picked sections, in deck order: the tree walked depth
 * first in rank order, each section's own cards (in their rank) before its
 * sub-sections'. A section counts when it or a section above it is picked.
 * A card in several sections is listed once, where it first appears.
 */
export function deckOrder(
  nodes: readonly TreeNode[],
  placements: readonly Placement[],
  picked: ReadonlySet<NodeId>,
): CardId[] {
  const children = new Map<NodeId | null, TreeNode[]>();
  for (const n of nodes) {
    const list = children.get(n.parentId) ?? [];
    list.push(n);
    children.set(n.parentId, list);
  }
  for (const list of children.values()) list.sort(byRank);
  const cardsIn = new Map<NodeId, Placement[]>();
  for (const p of placements) {
    const list = cardsIn.get(p.nodeId) ?? [];
    list.push(p);
    cardsIn.set(p.nodeId, list);
  }
  for (const list of cardsIn.values()) list.sort(byRank);
  const out: CardId[] = [];
  const seen = new Set<CardId>();
  const walk = (parent: NodeId | null, inPicked: boolean) => {
    for (const n of children.get(parent) ?? []) {
      const on = inPicked || picked.has(n.id);
      if (on)
        for (const p of cardsIn.get(n.id) ?? [])
          if (!seen.has(p.cardId)) {
            seen.add(p.cardId);
            out.push(p.cardId);
          }
      walk(n.id, on);
    }
  };
  walk(null, false);
  return out;
}

/** Salts the seed for the round's order, so it is not the new cards' draw again. */
const ORDER_SALT = 0x9e3779b9;

export interface BuildRoundInput {
  readonly mode: RoundMode;
  /** How many cards the round asks at most. */
  readonly size: number;
  /** The picked sections' cards, in deck order (`deckOrder`). */
  readonly cards: readonly CardId[];
  /** What is known of those cards in the deck's current direction; a card absent here was never answered in it. */
  readonly memory: ReadonlyMap<CardId, Memory>;
  readonly now: Date;
  /** The round's seed: which new cards it draws, and the order the round asks in. */
  readonly seed: number;
}

/** `items` shuffled (Fisher–Yates) by `seed`: the same order for the same seed. */
export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const random = mulberry32(seed >>> 0);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * The cards a new round asks, decided afresh from what is known of each card
 * now — never from the round before, so a round stopped partway leaves only
 * its answers behind, and the next round asks what is needed at that moment:
 * - every mode: the cards last answered Again, rested or not — a card missed
 *   in a round (even one answered right later in it) is in the next round;
 * - New: then cards never answered in this direction, drawn at random (by
 *   the round's seed) from every picked section — never the first section's
 *   cards round after round;
 * - Rehearse: then ready cards (rest over), the lowest predicted recall now
 *   first — the cards most likely forgotten;
 * - Mix: then ready cards (as Rehearse), then new ones to fill the count.
 * The memory decides which cards a round holds, the seed the order they come
 * in: cards learnt in one round share their memory, so their recall now
 * ranks them in the order they were last asked — a round stopped partway
 * would open the next one on the same cards in the same order.
 * Empty when the mode has nothing to ask.
 */
export function buildRound(input: BuildRoundInput): CardId[] {
  const { cards, memory, now } = input;
  const size = Math.max(0, Math.floor(input.size));
  // A miss is not ranked by recall: just after one, FSRS puts its recall
  // near 1 (no time has passed) and rests a lapsed known card a little.
  const missed = cards.filter((id) => memory.get(id)?.lastAnswer === "wrong");
  const fresh = seededShuffle(
    cards.filter((id) => !memory.has(id)),
    input.seed,
  );
  const ready = () => {
    const rows = cards.flatMap((id, i) => {
      const m = memory.get(id);
      return m !== undefined && m.lastAnswer !== "wrong" && isReady(m, now)
        ? [{ id, i, recall: recallNow(m, now) }]
        : [];
    });
    rows.sort((a, b) =>
      a.recall === b.recall ? a.i - b.i : a.recall - b.recall,
    );
    return rows.map((r) => r.id);
  };
  const rest =
    input.mode === "new"
      ? fresh
      : input.mode === "rehearse"
        ? ready()
        : [...ready(), ...fresh];
  return seededShuffle(
    [...missed, ...rest].slice(0, size),
    input.seed ^ ORDER_SALT,
  );
}
