// Seeds this build's "ML interview" deck for the prototype's interview scenes
// (proto-1796941087-qzib19: home-ml, card-ml, card-ml-curve, card-ml-plain):
// the mock's own ten sample cards — read from the prototype's index.html,
// figures included — in the mock's tree, its picked sections (Fundamentals,
// Metrics, Optimisation, Regularisation), round size 10, mode New, and no
// memory. So a round opens on the mock's first card (L1 vs L2), the next one
// on Bias–variance, the third on Precision vs recall — which the round's
// parts mapping answers its way to. Run it before each of those scenes: a
// scene's round answers cards and so moves what the next round opens on.
//
//   ./equin run plugins/apps/plugins/flashcards/plugins/qa/e2e/ml-sample.ts
//   ./equin run plugins/apps/plugins/prototypes/plugins/compare/e2e/compare-diff.ts \
//     --name proto-1796941087-qzib19 --scene card-ml --options theme=dark --fail-on-metrics \
//     --metrics plugins/apps/plugins/flashcards/plugins/round/e2e/proto-1796941087-qzib19.parts.json
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentFetch,
  openDeployDb,
  report,
} from "@plugins/framework/plugins/tooling/plugins/e2e-harness/e2e";
import { prototypesDir } from "@plugins/apps/plugins/prototypes/data-dirs";
import type { E2eScript } from "@plugins/framework/plugins/tooling/plugins/e2e-harness/core";
import { callTool } from "./mcp";

export const e2e = {
  kind: "tool",
  target: "build",
  writes: true,
  run: {
    manual: ["stateful"],
    why: "makes the build's deck \"ML interview\" the mock's sample and clears its memory; no tool deletes a deck",
  },
} satisfies E2eScript;

const PROTO = "proto-1796941087-qzib19";
const DECK = "ML interview";
const CONVERSATION = "e2e-flashcards-ml-sample";
const PICKED = ["Fundamentals", "Metrics", "Optimisation", "Regularisation"];

const r = report(`flashcards: seed "${DECK}" from ${PROTO}`);

interface MockCard {
  label: string;
  q: string;
  a: string | string[];
  fig?: string;
}

/**
 * The mock's figures and interview cards: its script from the figures'
 * helpers (`const axes`) to the end of the card pool (`const POOL = {…};`), run on
 * its own — plain data and template strings, nothing of the page.
 */
function mockCards(): {
  cards: MockCard[];
  figures: Record<string, string>;
} {
  // The prototype's own file (the app serves it only on its content host).
  const html = readFileSync(
    join(prototypesDir.path, PROTO, "index.html"),
    "utf8",
  );
  // From the figures' helpers to the pool's closing `};` at the start of a
  // line — never further: what follows the pool reads the page's state.
  const from = html.indexOf("const axes =");
  const pool = html.indexOf("const POOL = {", from);
  const close = pool < 0 ? -1 : html.indexOf("\n};", pool);
  const to = close < 0 ? -1 : close + "\n};".length;
  if (from < 0 || pool < 0 || to < 0)
    throw new Error(
      "the prototype's script moved: no `const axes` … `const POOL = { … };` span to read the cards from",
    );
  const read = new Function(
    `${html.slice(from, to)}\nreturn { figures: FIG, cards: POOL.ml };`,
  ) as () => { cards: MockCard[]; figures: Record<string, string> };
  return read();
}

const { cards, figures } = mockCards();
r.ok(
  "the mock holds its ten interview cards",
  cards.length === 10,
  `${cards.length}`,
);

const payloads = cards.map((c, i) => ({
  key: `ml-${i + 1}`,
  question: c.q,
  answer: c.a,
  ...(c.fig === undefined
    ? {}
    : {
        figure: {
          svg: figures[c.fig]!.replace(/\s*\n\s*/g, " "),
          alt: c.label,
        },
      }),
  explanation: `${c.label}, in plain words.`,
  details: `${c.label}: the expert's notes.`,
  related: [c.label],
}));
const lesson = (title: string, ...at: number[]) => ({
  title,
  cards: at.map((i) => payloads[i]!),
});
// The mock's tree; the first three cards open the first picked lesson, so a
// round of New asks them first.
const doc = {
  sections: [
    {
      title: "Classical ML",
      sections: [
        lesson("Fundamentals", 0, 1, 2),
        lesson("Metrics", 3),
        lesson("Trees & ensembles", 7),
      ],
    },
    {
      title: "Deep learning",
      sections: [
        lesson("Optimisation", 5, 6),
        lesson("Regularisation", 4),
        lesson("Architectures", 9),
      ],
    },
    {
      title: "Transformers & LLMs",
      sections: [
        lesson("Attention"),
        lesson("Fine-tuning"),
        lesson("Retrieval & serving"),
      ],
    },
    {
      title: "ML systems",
      sections: [lesson("Data & features", 8), lesson("Experimentation")],
    },
  ],
};
const file = join(
  mkdtempSync(join(tmpdir(), "fc-ml-sample-")),
  "ml-sample.json",
);
writeFileSync(file, JSON.stringify(doc));

const exists = (
  await callTool(CONVERSATION, "flashcards_read_deck", {})
).includes(DECK);
const imported = await callTool(CONVERSATION, "flashcards_import_deck", {
  deck: DECK,
  file,
  ...(exists ? {} : { create: { template: "question-answer" } }),
});
r.ok(
  "imported",
  /It now holds 15 sections and 10 cards/.test(imported),
  imported,
);

const db = openDeployDb();
try {
  const [deck] = await db.query<{ id: string }>(
    "select id from flashcards_decks where name = $1",
    [DECK],
  );
  if (deck === undefined) throw new Error(`no deck "${DECK}" after the import`);
  const nodes = await db.query<{ id: string; title: string }>(
    "select id, title from flashcards_nodes where deck_id = $1",
    [deck.id],
  );
  const picked = PICKED.map((t) => {
    const n = nodes.find((x) => x.title === t);
    if (n === undefined) throw new Error(`no section "${t}"`);
    return n.id;
  });
  const res = await agentFetch(`/api/flashcards/decks/${deck.id}/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pickedNodeIds: picked,
      roundSize: 10,
    }),
  });
  r.ok("picked the mock's sections", res.ok, `HTTP ${res.status}`);
  // Memory has no endpoint to forget it (a person never asks to); the
  // sample's memory is this build's test data.
  const rounds = await db.query(
    "delete from flashcards_rounds where deck_id = $1 returning id",
    [deck.id],
  );
  const memory = await db.query(
    "delete from flashcards_memory where deck_id = $1 returning card_id",
    [deck.id],
  );
  r.note(`cleared ${rounds.length} rounds and ${memory.length} memory rows`);
} finally {
  await db.close();
}
await r.finish();
