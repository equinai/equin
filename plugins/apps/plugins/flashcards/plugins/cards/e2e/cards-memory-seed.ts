// Puts this checkout's Toki Pona deck's card memory in the state the
// prototype's All cards scenes show (proto-1796941087-qzib19: `cards`,
// `cards-open`, `cards-ready`, the gallery ones…): New, Ready and Resting
// cards in the mock's mix. The cards mapping names it in its `seeds`, and the
// home mapping too (its known percentages), so compare-diff runs it before
// each of those scenes; without it a scene shows whatever the last run left
// (the round mapping's seed forgets the deck).
//
// What it does, on the worktree database only (openDeployDb refuses main):
//   1. the deck the mapping opens forgets every round (its answers and
//      ask threads with it) and card memory;
//   2. each section gets the memory of the mock's section at the same place
//      (first under Words, second under Lessons…; one the mock does not have
//      stays New). A card the mock's section holds too — the same word — is
//      remembered as it is there (telo, which `cards-open` opens); the
//      section's other cards share out the memories left, in order. A card in
//      two sections keeps its first one's;
//   3. writes finished rounds that asked each card as often as the mock says
//      (Times asked counts the answers logged), one round per time.
//
// The mock's data is read by running its own script (`remember` and what it
// reads), so the mix follows the mock when it changes.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openDeployDb } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import {
  directionKey,
  ROUND_SIZE_MAX,
  type CardId,
  type NodeId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  nextMemory,
  restLabel,
  type Answer,
} from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import { prototypesDir } from "@plugins/apps/plugins/prototypes/data-dirs";
import type { MappingSeed } from "@plugins/apps/plugins/prototypes/plugins/compare/core";

const PROTO = "proto-1796941087-qzib19";
/** The deck the mapping's appSetup opens. */
const DECK = "fcdeck-1796956422-0mm9rh";
const DAY_MS = 24 * 60 * 60 * 1000;

/** The mock's rests, as days: each reads back as the same words (checked). */
const REST_DAYS: Record<string, number> = {
  "2 days": 2,
  "5 days": 5,
  "2 weeks": 14,
  "1 month": 31,
  "3 months": 92,
};
const ANSWERED: Record<string, Answer> = { Good: "right", Shaky: "shaky" };

/** What the mock remembers of a card (its `remember`). */
interface MockMemory {
  st: "new" | "ready" | "rest";
  due: string;
  seen: number;
  last: string;
}
interface MockCard extends MockMemory {
  tp: string;
  sec: string;
}
interface MockPart {
  kids: { id: string }[];
}

/** The mock's Toki Pona tree and cards: its script from the data's first line to the end of `CARDS`. */
function mockDeck(): { tree: MockPart[]; cards: MockCard[] } {
  const html = readFileSync(
    join(prototypesDir.path, PROTO, "index.html"),
    "utf8",
  );
  const from = html.indexOf("const node =");
  const cards = html.indexOf("const CARDS = {", from);
  const close = cards < 0 ? -1 : html.indexOf("\n};", cards);
  if (from < 0 || close < 0)
    throw new Error(
      "the prototype's script moved: no `const node =` … `const CARDS = { … };` span to read the cards from",
    );
  const read = new Function(
    `${html.slice(from, close + "\n};".length)}\nreturn { tree: DECKS.toki.tree, cards: CARDS.toki };`,
  ) as () => { tree: MockPart[]; cards: MockCard[] };
  return read();
}

const byRank = (a: { rank: string }, b: { rank: string }) =>
  a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;

/** One section's cards with the mock section's memories: the same word its own, the rest shared out in order. */
function share(
  words: readonly { cardId: CardId; word: string }[],
  mock: readonly MockCard[],
): Map<CardId, MockMemory> {
  const own = new Map(mock.map((m) => [m.tp, m]));
  const held = new Set(words.map((w) => w.word));
  const left = mock.filter((m) => !held.has(m.tp));
  const others = words.filter((w) => !own.has(w.word));
  const out = new Map<CardId, MockMemory>();
  for (const w of words) {
    const m = own.get(w.word);
    if (m !== undefined) out.set(w.cardId, m);
  }
  if (left.length > 0)
    others.forEach((w, i) =>
      // Spread evenly when the two sections hold different numbers of cards.
      out.set(w.cardId, left[Math.floor((i * left.length) / others.length)]!),
    );
  return out;
}

const seed: MappingSeed = {
  what: "the Toki Pona deck's card memory in the mock's mix",
  run: async () => {
    const mock = mockDeck();
    const db = openDeployDb();
    try {
      const [deck] = await db.query<{ show: string[]; recall: string[] }>(
        `select show_faces as show, recall_faces as recall from flashcards_decks where id = $1`,
        [DECK],
      );
      if (deck === undefined)
        throw new Error(`no deck ${DECK} in this worktree's database`);
      const nodes = await db.query<{
        id: NodeId;
        parentId: NodeId | null;
        rank: string;
      }>(
        `select id, parent_id as "parentId", rank from flashcards_nodes where deck_id = $1`,
        [DECK],
      );
      const placed = await db.query<{
        cardId: CardId;
        nodeId: NodeId;
        rank: string;
        word: string;
      }>(
        `select p.card_id as "cardId", p.node_id as "nodeId", p.rank, c.payload->>'word' as word
           from flashcards_placements p join flashcards_cards c on c.id = p.card_id
          where p.deck_id = $1`,
        [DECK],
      );

      // Each card's memory, from its first section in deck order.
      const memory = new Map<CardId, MockMemory>();
      const kidsOf = (parent: NodeId | null) =>
        nodes.filter((n) => n.parentId === parent).sort(byRank);
      const seen = new Set<CardId>();
      kidsOf(null).forEach((part, p) =>
        kidsOf(part.id).forEach((section, s) => {
          const id = mock.tree[p]?.kids[s]?.id;
          const cards = placed
            .filter((x) => x.nodeId === section.id)
            .sort(byRank);
          const shared = share(
            cards,
            mock.cards.filter((c) => c.sec === id),
          );
          for (const { cardId } of cards) {
            if (seen.has(cardId)) continue;
            seen.add(cardId);
            const m = shared.get(cardId);
            if (m !== undefined && m.st !== "new") memory.set(cardId, m);
          }
        }),
      );
      const count = (st: MockMemory["st"]) =>
        [...memory.values()].filter((m) => m.st === st).length;
      if (count("ready") === 0 || count("rest") === 0)
        throw new Error(
          `the mock's sections gave ${count("ready")} ready and ${count("rest")} resting cards: the deck's tree no longer lines up with the mock's`,
        );

      const now = Date.now();
      /** When every remembered card was last asked: the latest seeded round. */
      const lastAnsweredAt = now - 2 * DAY_MS;
      const direction = directionKey(deck);
      const rows = [...memory].map(([cardId, m]) => {
        const answer = ANSWERED[m.last];
        const days = REST_DAYS[m.due];
        if (answer === undefined || days === undefined)
          throw new Error(
            `the mock's memory of a card is new to this seed: last "${m.last}", due "${m.due}"`,
          );
        if (restLabel(days * DAY_MS) !== m.due)
          throw new Error(
            `${days} days reads "${restLabel(days * DAY_MS)}", the mock says "${m.due}"`,
          );
        const resting = m.st === "rest";
        // A real rating's state, its due date moved to the mock's: the
        // screens read when the card is ready, never how it was computed.
        const rated = nextMemory(null, {
          answer,
          at: new Date(lastAnsweredAt),
        });
        return {
          card_id: cardId,
          fsrs: {
            ...rated.fsrs,
            dueAt: now + (resting ? days : -1) * DAY_MS,
          },
          last_answer: answer,
          last_answered_at: new Date(lastAnsweredAt).toISOString(),
        };
      });

      await db.query(`delete from flashcards_rounds where deck_id = $1`, [
        DECK,
      ]);
      await db.query(`delete from flashcards_memory where deck_id = $1`, [
        DECK,
      ]);
      await db.query(
        `insert into flashcards_memory (card_id, direction, deck_id, fsrs, last_answer, last_answered_at)
         select card_id, $2, $3, fsrs, last_answer, last_answered_at
           from jsonb_to_recordset($1::jsonb)
             as r(card_id text, fsrs jsonb, last_answer text, last_answered_at timestamptz)`,
        [JSON.stringify(rows), direction, DECK],
      );

      // A round (or more) a day, back from the last: `time` 1 is each card's
      // latest asking, 2 the one before…
      let round = 0;
      const most = Math.max(...[...memory.values()].map((m) => m.seen));
      for (let time = 1; time <= most; time++) {
        const asked = rows.filter((r) => memory.get(r.card_id)!.seen >= time);
        for (let i = 0; i < asked.length; i += ROUND_SIZE_MAX) {
          round += 1;
          const chunk = asked.slice(i, i + ROUND_SIZE_MAX);
          const id = `fcround-1000000000-cards${round}`;
          const at = new Date(lastAnsweredAt - (time - 1) * DAY_MS);
          await db.query(
            `insert into flashcards_rounds
               (id, deck_id, mode, show_faces, recall_faces, direction, seed, items, started_at, finished_at)
             values ($1, $2, 'mix', $3, $4, $5, 1, $6, $7, $7)`,
            [
              id,
              DECK,
              JSON.stringify(deck.show),
              JSON.stringify(deck.recall),
              direction,
              JSON.stringify(chunk.map((r) => r.card_id)),
              at,
            ],
          );
          await db.query(
            `insert into flashcards_answers (round_id, seq, card_id, direction, answer, at)
             select $2, seq, card_id, $3, answer, $4
               from jsonb_to_recordset($1::jsonb) as r(seq int, card_id text, answer text)`,
            [
              JSON.stringify(
                chunk.map((r, seq) => ({
                  seq,
                  card_id: r.card_id,
                  answer: time === 1 ? r.last_answer : "right",
                })),
              ),
              id,
              direction,
              at,
            ],
          );
        }
      }
      return `deck ${DECK}: ${seen.size - memory.size} new, ${count("ready")} ready, ${count("rest")} resting`;
    } finally {
      await db.close();
    }
  },
};
export default seed;
