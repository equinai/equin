// Opens the interview scenes of the prototype (proto-1796941087-qzib19:
// card-ml, card-ml-curve, card-ml-plain) on a fixed round, as
// compare-scene-seed.ts does for the Toki Pona scenes. Runs after
// qa/e2e/ml-sample-seed.ts (the mapping's `seeds` list it first), which leaves
// the "ML interview" deck as the mock's ten sample cards with no round and no
// memory.
//
// A round started by Play draws a round of New at random, so the scene's
// first card was any of the picked seven, not the mock's: the comparison then
// paired L1 vs L2's figure with another card's. This seed starts the round
// through the round endpoint and gives it the deck's ten cards in the mock's
// pool order (card keys ml-1, ml-2, …: L1 vs L2, Bias–variance, Precision vs
// recall, …; the mock deals its whole pool, whatever sections are picked) with
// seed 1, under ML_COMPARE_ROUND — so the scene's appSetup
// opens /flashcards/round/<ML_COMPARE_ROUND> and answers its way to the
// mock's `at`.
import {
  agentFetch,
  openDeployDb,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import type { MappingSeed } from "@plugins/apps/plugins/prototypes/plugins/compare/core";

/** The round the interview scenes open: `/flashcards/round/<ML_COMPARE_ROUND>`. */
const ML_COMPARE_ROUND = "fcround-1000000000-compml";
const DECK = "ML interview";

const seed: MappingSeed = {
  what: `a fixed round on "${DECK}": the deck's ten cards in the mock's order`,
  run: async () => {
    const db = openDeployDb();
    try {
      const [deck] = await db.query<{ id: string }>(
        `select id from flashcards_decks where name = $1`,
        [DECK],
      );
      if (deck === undefined)
        throw new Error(
          `no deck "${DECK}": qa/e2e/ml-sample-seed.ts must run first`,
        );
      // Every card, in the mock's pool order (their keys).
      const cards = await db.query<{ id: string; key: string }>(
        `select id, payload->>'key' as key from flashcards_cards where deck_id = $1`,
        [deck.id],
      );
      const order = (key: string): number => {
        const m = /^ml-(\d+)$/.exec(key);
        if (m === null)
          throw new Error(`a sample card's key is not ml-<n>: "${key}"`);
        return Number(m[1]);
      };
      const items = cards
        .sort((a, b) => order(a.key) - order(b.key))
        .map((c) => c.id);
      if (items.length === 0) throw new Error(`"${DECK}" has no card`);

      await db.query(`delete from flashcards_rounds where id = $1`, [
        ML_COMPARE_ROUND,
      ]);
      const res = await agentFetch(`/api/flashcards/decks/${deck.id}/rounds`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "mix", size: 10 }),
      });
      if (!res.ok)
        throw new Error(`start round: HTTP ${res.status} ${await res.text()}`);
      const started = (await res.json()) as {
        kind: string;
        roundId?: string;
      };
      if (started.kind !== "started" || started.roundId === undefined)
        throw new Error(`start round: ${started.kind}`);
      const [row] = await db.query<{ id: string }>(
        `update flashcards_rounds set id = $2, seed = 1, items = $3 where id = $1 returning id`,
        [started.roundId, ML_COMPARE_ROUND, JSON.stringify(items)],
      );
      if (row === undefined)
        throw new Error(`the started round ${started.roundId} is gone`);
      return `round ${ML_COMPARE_ROUND} on "${DECK}": ${items.length} cards, keys ${cards.map((c) => c.key).join(", ")}`;
    } finally {
      await db.close();
    }
  },
};
export default seed;
