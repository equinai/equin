import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  checkDeckFields,
  compileDeck,
  defineFieldType,
  deckIdKind,
  type CardJson,
  type DeckFields,
} from "../../core";
import { applyOps, modelsAlong, type CompileFields, type DeckOp } from "./ops";
import { pickAfterWrite, type DeckState } from "./state";

const textType = defineFieldType<string>({
  id: "text",
  label: "Text",
  value: z.string(),
  help: "a string",
  text: (v) => v,
});
/** A type computed on write (Toki Pona's sitelen sitelen, here a stand-in). */
const madeType = defineFieldType<string>({
  id: "made",
  label: "Made",
  value: z.string(),
  help: "made on write",
  text: (v) => v,
  computed: { when: "write" },
});
const typeOf = (id: string) =>
  id === "text" ? textType : id === "made" ? madeType : undefined;
const compile: CompileFields = (fields) => {
  const problems = checkDeckFields(fields, typeOf);
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, model: compileDeck(fields, typeOf) };
};
const FIELDS: DeckFields = {
  fields: [
    { id: "front", label: "Front", type: "text", role: "face", required: true },
    { id: "back", label: "Back", type: "text", role: "face", required: true },
  ],
  identity: ["front"],
  summary: ["front", "back"],
  chip: ["front"],
  defaultDirection: { show: ["front"], recall: ["back"] },
};

const empty = (): DeckState => ({
  id: deckIdKind.mint(),
  name: "Deck",
  fields: FIELDS,
  nodes: new Map(),
  cards: new Map(),
  placements: new Map(),
});

/**
 * Apply as the tool does: the fields walked through the ops, every add/edit
 * payload checked by the fields its op sees, and derived. A refused payload
 * answers like a refused op.
 */
function run(state: DeckState, ops: DeckOp[]): ReturnType<typeof applyOps> {
  const along = modelsAlong(compileDeck(state.fields, typeOf), ops, compile);
  if (!along.ok) return { ok: false, problem: along.problems.join("; ") };
  const payloads = new Map<number, CardJson>();
  const derived = new Map<number, CardJson | null>();
  for (const [i, op] of ops.entries()) {
    if (op.op !== "add_card" && op.op !== "edit_card") continue;
    const c = along.models.after[i]!.checkCard(op.payload);
    if (!c.ok)
      return { ok: false, problem: `op ${i} payload ${c.problems.join()}` };
    payloads.set(i, c.payload);
    derived.set(i, null);
  }
  return applyOps(state, along.models, ops, payloads, derived);
}

function ok(r: ReturnType<typeof run>) {
  if (!r.ok) throw new Error(r.problem);
  return r;
}

const cardsOf = (s: DeckState, nodeId: string) =>
  [...s.placements.values()]
    .filter((p) => p.nodeId === nodeId)
    .sort((a, b) => (a.rank < b.rank ? -1 : 1))
    .map((p) => s.cards.get(p.cardId)!.payload.front);

describe("applyOps", () => {
  test("one card in two sections is one card, placed in both", () => {
    const r = ok(
      run(empty(), [
        { op: "add_node", ref: "$common", title: "The 40 most common" },
        { op: "add_node", ref: "$colors", title: "Colors" },
        {
          op: "add_card",
          ref: "$loje",
          payload: { front: "loje", back: "red" },
          nodes: ["$common", "$colors"],
        },
      ]),
    );
    expect(r.state.cards.size).toBe(1);
    expect(r.state.placements.size).toBe(2);
    expect(Object.keys(r.refs).sort()).toEqual(["$colors", "$common", "$loje"]);
  });

  test("adding a card the deck holds is refused; placing it is how", () => {
    const first = ok(
      run(empty(), [
        { op: "add_node", title: "Words" },
        { op: "add_node", title: "Colors" },
        {
          op: "add_card",
          payload: { front: "loje", back: "red" },
          nodes: ["Words"],
        },
      ]),
    ).state;
    const dup = run(first, [
      {
        op: "add_card",
        payload: { front: "loje", back: "red" },
        nodes: ["Colors"],
      },
    ]);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.problem).toContain("place_card");
    const placed = ok(
      run(first, [{ op: "place_card", card: "loje", node: "Colors" }]),
    ).state;
    expect(placed.cards.size).toBe(1);
    const colors = [...placed.nodes.values()].find(
      (n) => n.title === "Colors",
    )!;
    expect(cardsOf(placed, colors.id)).toEqual(["loje"]);
  });

  test("order: appended, after, before; move within a section", () => {
    const s = ok(
      run(empty(), [
        { op: "add_node", ref: "$n", title: "N" },
        { op: "add_card", payload: { front: "a", back: "" }, nodes: ["$n"] },
        { op: "add_card", payload: { front: "c", back: "" }, nodes: ["$n"] },
        {
          op: "add_card",
          ref: "$b",
          payload: { front: "b", back: "" },
          nodes: ["$n"],
        },
        { op: "place_card", card: "$b", node: "$n", after: "a" },
        { op: "add_node", title: "Second", before: "$n" },
      ]),
    ).state;
    const n = [...s.nodes.values()].find((x) => x.title === "N")!;
    expect(cardsOf(s, n.id)).toEqual(["a", "b", "c"]);
    const roots = [...s.nodes.values()]
      .sort((a, b) => (a.rank < b.rank ? -1 : 1))
      .map((x) => x.title);
    expect(roots).toEqual(["Second", "N"]);
  });

  test("an edit keeps the card's id; unplacing its last section is refused", () => {
    const s = ok(
      run(empty(), [
        { op: "add_node", title: "N" },
        { op: "add_card", payload: { front: "a", back: "x" }, nodes: ["N"] },
      ]),
    ).state;
    const [id] = [...s.cards.keys()];
    const edited = ok(
      run(s, [
        { op: "edit_card", card: "a", payload: { front: "a2", back: "y" } },
      ]),
    ).state;
    expect(edited.cards.get(id!)?.payload).toEqual({ front: "a2", back: "y" });
    const r = run(s, [{ op: "unplace_card", card: "a", node: "N" }]);
    expect(r.ok).toBe(false);
  });

  test("deleting a section: refused with sub-sections, or orphans unless asked", () => {
    const s = ok(
      run(empty(), [
        { op: "add_node", ref: "$p", title: "P" },
        { op: "add_node", ref: "$c", title: "C", parent: "$p" },
        { op: "add_card", payload: { front: "a", back: "" }, nodes: ["$c"] },
      ]),
    ).state;
    expect(run(s, [{ op: "delete_node", node: "P" }]).ok).toBe(false);
    expect(run(s, [{ op: "delete_node", node: "C" }]).ok).toBe(false);
    const gone = ok(
      run(s, [{ op: "delete_node", node: "C", delete_orphan_cards: true }]),
    ).state;
    expect(gone.cards.size).toBe(0);
    expect(gone.nodes.size).toBe(1);
  });

  test("a section cannot move under itself; a failed op leaves the input untouched", () => {
    const s = ok(
      run(empty(), [
        { op: "add_node", ref: "$p", title: "P" },
        { op: "add_node", title: "C", parent: "$p" },
      ]),
    ).state;
    const r = run(s, [
      { op: "add_node", title: "D" },
      { op: "move_node", node: "P", parent: "C" },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toStartWith("op 1 (move_node)");
    expect(s.nodes.size).toBe(2);
  });
});

describe("field ops", () => {
  const NOTE = {
    id: "note",
    label: "Note",
    type: "text",
    role: "extra",
    fold: "Explain",
  } as const;
  const withNote = () =>
    ok(
      run(empty(), [
        { op: "add_node", title: "N" },
        { op: "add_field", field: NOTE },
        {
          op: "add_card",
          payload: { front: "a", back: "x", note: "n" },
          nodes: ["N"],
        },
        { op: "add_card", payload: { front: "b", back: "y" }, nodes: ["N"] },
      ]),
    ).state;

  test("a field added before a card is seen by its payload; one placed goes where asked", () => {
    const s = withNote();
    const meaning = {
      id: "meaning",
      label: "Meaning",
      type: "text",
      role: "extra",
      fold: "Explain",
    } as const;
    const r = ok(
      run(s, [
        { op: "add_field", field: meaning, before: "note" },
        {
          op: "edit_card",
          card: "a",
          payload: { front: "a", back: "x", meaning: "m", note: "n" },
        },
      ]),
    ).state;
    expect(r.fields.fields.map((f) => f.id)).toEqual([
      "front",
      "back",
      "meaning",
      "note",
    ]);
    const a = [...r.cards.values()].find((c) => c.payload.front === "a")!;
    expect(a.payload.meaning).toBe("m");
    // The input keeps its fields: the ops apply to a copy.
    expect(s.fields.fields.map((f) => f.id)).toEqual(["front", "back", "note"]);
  });

  test("a payload filling a field before the op adding it is refused", () => {
    const r = run(withNote(), [
      {
        op: "edit_card",
        card: "a",
        payload: { front: "a", back: "x", meaning: "m" },
      },
      {
        op: "add_field",
        field: { id: "meaning", label: "M", type: "text", role: "meta" },
      },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toContain("no field `meaning`");
  });

  test("refused: a field the deck has, a required one, one computed on write, one the fields check refuses", () => {
    const problemOf = (op: DeckOp) => {
      const r = run(withNote(), [op]);
      if (r.ok) throw new Error("expected a refusal");
      return r.problem;
    };
    expect(problemOf({ op: "add_field", field: NOTE })).toContain(
      "has a field `note` already",
    );
    expect(
      problemOf({
        op: "add_field",
        field: { ...NOTE, id: "must", required: true },
      }),
    ).toContain("cannot be `required`");
    expect(
      problemOf({
        op: "add_field",
        field: {
          id: "pic",
          label: "Pic",
          type: "made",
          role: "meta",
          source: "front",
        },
      }),
    ).toContain("made on write");
    expect(
      problemOf({
        op: "add_field",
        field: { id: "x", label: "X", type: "nope", role: "meta" },
      }),
    ).toContain("no field type `nope`");
    expect(
      problemOf({
        op: "add_field",
        field: { id: "y", label: "Y", type: "text", role: "extra" },
      }),
    ).toContain("needs `fold`");
    expect(
      problemOf({
        op: "add_field",
        field: { id: "z", label: "Z", type: "text", role: "meta" },
        after: "nowhere",
      }),
    ).toStartWith("op 0 (add_field): no field `nowhere`");
  });

  test("edit_field renames, refolds and clears options; a fold on a face is refused", () => {
    const r = ok(
      run(withNote(), [
        { op: "edit_field", field: "note", label: "Notes", fold: "Details" },
      ]),
    ).state;
    expect(r.fields.fields.find((f) => f.id === "note")).toEqual({
      ...NOTE,
      label: "Notes",
      fold: "Details",
    });
    const withOptions = ok(
      run(r, [{ op: "edit_field", field: "note", options: { look: "x" } }]),
    ).state;
    expect(
      withOptions.fields.fields.find((f) => f.id === "note")?.options,
    ).toEqual({ look: "x" });
    const cleared = ok(
      run(withOptions, [{ op: "edit_field", field: "note", options: null }]),
    ).state;
    expect(
      "options" in cleared.fields.fields.find((f) => f.id === "note")!,
    ).toBe(false);
    const bad = run(r, [{ op: "edit_field", field: "front", fold: "X" }]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problem).toContain("only an extra takes `fold`");
  });
});

describe("pickAfterWrite", () => {
  const deck = () =>
    ok(
      run(empty(), [
        { op: "add_node", ref: "$words", title: "Words" },
        { op: "add_node", ref: "$empty", title: "Empty", parent: "$words" },
        { op: "add_node", ref: "$w1", title: "Words 1", parent: "$words" },
        { op: "add_node", ref: "$lessons", title: "Lessons" },
        {
          op: "add_card",
          payload: { front: "loje", back: "red" },
          nodes: ["$w1"],
        },
      ]),
    );

  test("a deck with nothing picked gets its first section holding cards", () => {
    const r = deck();
    expect(pickAfterWrite([], r.state)).toEqual([r.refs.$w1 as never]);
  });

  test("a deleted pick falls back the same way; a live one is kept", () => {
    const r = deck();
    const lessons = r.refs.$lessons as never;
    expect(pickAfterWrite([lessons], r.state)).toEqual([lessons]);
    const gone = "fcnode-1-gone" as never;
    expect(pickAfterWrite([gone, lessons], r.state)).toEqual([lessons]);
    expect(pickAfterWrite([gone], r.state)).toEqual([r.refs.$w1 as never]);
  });

  test("a deck with no section picks nothing", () => {
    expect(pickAfterWrite([], empty())).toEqual([]);
  });
});
