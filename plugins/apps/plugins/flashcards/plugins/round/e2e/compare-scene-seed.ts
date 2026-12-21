// Puts this checkout's Toki Pona deck in the state one compare scene of the
// prototype (proto-1796941087-qzib19) shows, so the scene's appSetup only
// opens a fixed round and clicks — it never depends on what was played
// before. The round's parts mapping names it in its `seeds`, so compare-diff
// runs it before each round or ask scene; `compare-seed.ts --scene <scene>`
// runs it by hand.
//
// What it does, on the worktree database only (openDeployDb refuses main):
//   1. the Toki Pona deck (the oldest with a Toki Pona text field and a picked section) forgets every round, answer,
//      card memory and ask thread;
//   2. starts that round (size 10, as the mock), renames it to
//      COMPARE_ROUND with seed 1, so a miss goes back the same gap every run,
//      and sets its cards to the picked sections' first 10 in deck order (a
//      real round of New draws them at random);
//   3. answers it through the answer endpoint up to the scene's card (the
//      mock's `at`), or to the end for `done` (the mock's ok ok no ok no ok…);
//   4. writes the scene's threads straight into flashcards_ask_messages (the
//      replies an agent would have written, fixed here: a real reply is a
//      Sonnet call, never the same twice). ask-past / ask-dot get an earlier
//      thread on the card in a finished EARLIER_ROUND.
//
// The mock's ask-ml / ask-past / ask-dot scenes are on an interview deck;
// they are checked here on Toki Pona cards, with the mock's questions.

import {
  agentFetch,
  openDeployDb,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import {
  deckOrder,
  roundState,
  type LoggedAnswer,
} from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import type {
  CardId,
  NodeId,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import type { AskReply } from "@plugins/apps/plugins/flashcards/plugins/ask/core";
import type { MappingSeed } from "@plugins/apps/plugins/prototypes/plugins/compare/core";

/** The round every seeded scene opens: `/flashcards/round/<COMPARE_ROUND>`. */
const COMPARE_ROUND = "fcround-1000000000-compare";
const EARLIER_ROUND = "fcround-1000000000-earlier";

type Answer = "right" | "wrong";
type Thread = { question: string; reply: AskReply }[];

const P = (text: string) => ({ type: "paragraph" as const, text });
const LINES = (...lines: [string, string][]) => ({
  type: "lines" as const,
  lines: lines.map(([text, gloss]) => ({ text, gloss })),
});

interface SceneSeed {
  /** Answers given before the scene's card (the mock's `at` − 1), or the whole round. */
  answers: Answer[] | "done";
  /** This turn's thread on the card at the head. */
  thread?: Thread;
  /** A thread on the same card in an earlier, finished round. */
  earlier?: Thread;
}

const R = (n: number): Answer[] => Array<Answer>(n).fill("right");
const SENTENCE: Thread = [
  {
    question: "Use it in a sentence",
    reply: {
      blocks: [
        P("Two, with words you already know:"),
        LINES(
          ["mi wile e ni", "I want this."],
          ["ni li pona", "This is good."],
        ),
      ],
    },
  },
];
const EXAMPLE: Thread = [
  {
    question: "Give me an example",
    reply: {
      blocks: [
        P("Two, with words you already know:"),
        {
          type: "bullets",
          items: ["**mi** moku: I eat", "**sina** pona: you are good"],
        },
      ],
    },
  },
];

/** The scenes it seeds, by name. */
export const SCENES: Record<string, SceneSeed | undefined> = {
  card: { answers: [] },
  "card-revealed": { answers: R(2) },
  "card-settings": { answers: R(3) },
  done: { answers: "done" },
  "ask-open": { answers: R(2) },
  "ask-toki": { answers: [], thread: SENTENCE },
  "ask-ml": {
    answers: [],
    thread: [
      {
        question: "When would I pick it over another word?",
        reply: {
          blocks: [
            P(
              "Pick it when **only a few** words would do: it covers the rest.",
            ),
            {
              type: "bullets",
              items: [
                "**this word**: the plain sense, most of the time",
                "**another**: when you mean something narrower",
                "Unsure: say both, *one after the other*",
              ],
            },
          ],
        },
      },
      {
        question: "why does it cover so much?",
        reply: {
          blocks: [
            P(
              "Toki Pona has about 120 words, so each one covers a wide field of meaning, and the context narrows it.",
            ),
            P(
              "Read in another sentence, the **same** word may mean something else.",
            ),
          ],
        },
      },
    ],
  },
  "ask-past": { answers: R(2), earlier: EXAMPLE },
  "ask-dot": { answers: R(2), earlier: EXAMPLE },
};

const seed: MappingSeed = {
  what: "the Toki Pona deck's compare round in the scene's state",
  run: async ({ state }) => {
    const scene = SCENES[state];
    if (scene === undefined)
      throw new Error(
        `no compare seed for scene "${state}" (${Object.keys(SCENES).join(" | ")})`,
      );
    let msg = 0;
    const db = openDeployDb();
    try {
      const [deck] = await db.query<{ id: string; name: string }>(
        `select id, name from flashcards_decks
          where exists (select 1 from jsonb_array_elements(fields->'fields') f
                        where f->>'type' = 'toki-pona-text')
            and jsonb_array_length(picked_node_ids) > 0
          order by created_at limit 1`,
      );
      if (deck === undefined)
        throw new Error(
          "no Toki Pona deck with a picked section in this worktree's database",
        );

      await db.query(`delete from flashcards_rounds where deck_id = $1`, [
        deck.id,
      ]);
      await db.query(`delete from flashcards_memory where deck_id = $1`, [
        deck.id,
      ]);
      await db.query(`delete from flashcards_ask_messages where deck_id = $1`, [
        deck.id,
      ]);

      async function post<T>(path: string, body?: unknown): Promise<T> {
        const res = await agentFetch(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!res.ok)
          throw new Error(`${path}: ${res.status} ${await res.text()}`);
        const text = await res.text();
        return (text === "" ? undefined : JSON.parse(text)) as T;
      }

      /** The picked sections' first 10 cards, in deck order. */
      async function firstTen(): Promise<CardId[]> {
        const [picked] = await db.query<{ ids: NodeId[] }>(
          `select picked_node_ids as ids from flashcards_decks where id = $1`,
          [deck!.id],
        );
        const nodes = await db.query<{
          id: NodeId;
          parentId: NodeId | null;
          rank: string;
        }>(
          `select id, parent_id as "parentId", rank from flashcards_nodes where deck_id = $1`,
          [deck!.id],
        );
        const placements = await db.query<{
          cardId: CardId;
          nodeId: NodeId;
          rank: string;
        }>(
          `select card_id as "cardId", node_id as "nodeId", rank from flashcards_placements where deck_id = $1`,
          [deck!.id],
        );
        return deckOrder(nodes, placements, new Set(picked!.ids)).slice(0, 10);
      }

      /** Starts a round of Mix on the forgotten deck, renames it `id` (seed 1) and gives it the deck's first 10 cards. */
      async function startRound(id: string): Promise<CardId[]> {
        // Mix, the mock's mode (the finish screen marks it): on a deck that
        // remembers nothing it asks the same cards as New.
        const started = await post<{ kind: string; roundId?: string }>(
          `/api/flashcards/decks/${deck!.id}/rounds`,
          { mode: "mix", size: 10 },
        );
        if (started.kind !== "started")
          throw new Error(`start round: ${started.kind}`);
        const [row] = await db.query<{ items: CardId[] }>(
          `update flashcards_rounds set id = $2, seed = 1, items = $3 where id = $1 returning items`,
          [started.roundId, id, JSON.stringify(await firstTen())],
        );
        return row!.items;
      }

      async function head(
        id: string,
        items: CardId[],
      ): Promise<{ seq: number; cardId: CardId | undefined }> {
        const answers = await db.query<LoggedAnswer & Record<string, unknown>>(
          `select seq, card_id as "cardId", answer, amends from flashcards_answers where round_id = $1`,
          [id],
        );
        const state = roundState({ items, seed: 1 }, answers);
        return { seq: state.nextSeq, cardId: state.queue[0] };
      }

      async function answer(
        id: string,
        items: CardId[],
        a: Answer,
      ): Promise<void> {
        const { seq, cardId } = await head(id, items);
        if (cardId === undefined) throw new Error("the round is already done");
        const res = await post<{ kind: string }>(
          `/api/flashcards/rounds/${id}/answers`,
          {
            seq,
            cardId,
            answer: a,
            amends: null,
          },
        );
        if (res.kind !== "recorded")
          throw new Error(`answer ${seq}: ${res.kind}`);
      }

      async function writeThread(
        roundId: string,
        cardId: CardId,
        turn: number,
        thread: Thread,
        at: Date,
      ): Promise<void> {
        let pos = 0;
        for (const { question, reply } of thread) {
          for (const row of [
            {
              role: "user",
              text: question,
              reply: null,
              lastAnswer: { kind: "new" },
            },
            { role: "agent", text: null, reply, lastAnswer: null },
          ]) {
            msg += 1;
            await db.query(
              `insert into flashcards_ask_messages
                 (id, deck_id, card_id, round_id, turn, pos, role, state, text, reply, last_answer, created_at)
               values ($1, $2, $3, $4, $5, $6, $7, 'done', $8, $9, $10, $11)`,
              [
                `fcask-1000000000-cmp${msg}`,
                deck!.id,
                cardId,
                roundId,
                turn,
                pos,
                row.role,
                row.text,
                row.reply === null ? null : JSON.stringify(row.reply),
                row.lastAnswer === null ? null : JSON.stringify(row.lastAnswer),
                new Date(at.getTime() + pos * 1000),
              ],
            );
            pos += 1;
          }
        }
      }

      if (scene.earlier !== undefined) {
        // The earlier round asks the same first 10 cards (nothing is remembered):
        // its thread is on the card the scene's round reaches after its answers.
        const items = await startRound(EARLIER_ROUND);
        const at = scene.answers === "done" ? 0 : scene.answers.length;
        const weeksAgo = new Date(Date.now() - 21 * 24 * 3600 * 1000);
        await db.query(
          `update flashcards_rounds set started_at = $2 where id = $1`,
          [EARLIER_ROUND, weeksAgo],
        );
        await writeThread(
          EARLIER_ROUND,
          items[at]!,
          0,
          scene.earlier,
          weeksAgo,
        );
        await post(`/api/flashcards/rounds/${EARLIER_ROUND}/finish`);
      }

      const items = await startRound(COMPARE_ROUND);
      if (scene.answers === "done") {
        // The mock's #done: ok ok no ok no, then right until the queue empties.
        const plan: Answer[] = ["right", "right", "wrong", "right", "wrong"];
        for (const a of plan) await answer(COMPARE_ROUND, items, a);
        while ((await head(COMPARE_ROUND, items)).cardId !== undefined)
          await answer(COMPARE_ROUND, items, "right");
      } else {
        for (const a of scene.answers) await answer(COMPARE_ROUND, items, a);
      }

      if (scene.thread !== undefined) {
        const { seq, cardId } = await head(COMPARE_ROUND, items);
        await writeThread(
          COMPARE_ROUND,
          cardId!,
          seq,
          scene.thread,
          new Date(),
        );
      }

      const now = await head(COMPARE_ROUND, items);
      return `deck ${deck.name}: ${COMPARE_ROUND} at seq ${now.seq}, card ${now.cardId ?? "(done)"}`;
    } finally {
      await db.close();
    }
  },
};
export default seed;
