import { z } from "zod";
import { Rank } from "@plugins/primitives/plugins/rank/core";
import {
  CardJsonSchema,
  CARDS_PER_DECK_MAX,
  cardIdKind,
  DeckFieldSchema,
  NODES_PER_DECK_MAX,
  nodeIdKind,
  PLACEMENTS_PER_DECK_MAX,
  type CardId,
  type CardJson,
  type DeckField,
  type DeckFields,
  type DeckModel,
  type NodeId,
} from "../../core";
import {
  cloneState,
  mintCardId,
  mintNodeId,
  placementKey,
  type DeckState,
  type NodeState,
  type PlacementState,
} from "./state";

/** The most ops one `flashcards_write_deck` call carries. */
export const OPS_MAX = 2000;

const TITLE_MAX = 200;
const TEXT_MAX = 4000;

const LocalRefSchema = z
  .string()
  .regex(
    /^\$[A-Za-z0-9_-]{1,40}$/,
    "a ref is `$` then letters, digits, - or _",
  );

const NodeRefSchema = z
  .string()
  .min(1)
  .describe(
    "A section: its `fcnode-…` id, a `$ref` an earlier `add_node` of this call named, or its exact title when no other section has it.",
  );
const CardRefSchema = z
  .string()
  .min(1)
  .describe(
    "A card: its `fccard-…` id, a `$ref` an earlier `add_card` of this call named, or its identity in the deck (Toki Pona: its text, `loje`).",
  );
const FieldRefSchema = z
  .string()
  .min(1)
  .describe("A field of the deck, by its id (`note`).");
const PositionSchema = {
  after: z
    .string()
    .min(1)
    .optional()
    .describe("Put it right after this sibling (same kind of ref)."),
  before: z
    .string()
    .min(1)
    .optional()
    .describe("Put it right before this sibling (same kind of ref)."),
};

/**
 * One edit of a deck. The whole list is applied in order, in one transaction:
 * any op refused refuses the call and nothing is written.
 */
export const DeckOpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("rename_deck"),
    name: z.string().trim().min(1).max(TITLE_MAX),
  }),
  z.object({
    op: z.literal("add_field"),
    field: DeckFieldSchema.describe(
      "The new field, as in `create: { fields }` — never `required` (the deck's cards do not fill it yet); a type computed on write is refused (the deck's cards were written without it).",
    ),
    after: FieldRefSchema.optional().describe(
      "Put it right after this field in the deck's field order (the order extras and the payload are drawn in).",
    ),
    before: FieldRefSchema.optional().describe(
      "Put it right before this field. Neither: last.",
    ),
  }),
  z.object({
    op: z.literal("edit_field"),
    field: FieldRefSchema,
    label: DeckFieldSchema.shape.label.optional(),
    fold: DeckFieldSchema.shape.fold.describe(
      "An extra's fold word (fields sharing a word share a fold).",
    ),
    options: CardJsonSchema.nullable()
      .optional()
      .describe("What its type reads besides the value; null clears them."),
  }),
  z.object({
    op: z.literal("add_node"),
    ref: LocalRefSchema.optional().describe(
      "Name it for later ops of this call (`$colors`).",
    ),
    parent: NodeRefSchema.nullable()
      .optional()
      .describe("Its parent section; omitted or null: at the root."),
    title: z.string().trim().min(1).max(TITLE_MAX),
    example: z
      .string()
      .max(TEXT_MAX)
      .nullable()
      .optional()
      .describe("A line shown under its title."),
    notes: z
      .string()
      .max(TEXT_MAX)
      .nullable()
      .optional()
      .describe(
        "For a lesson: the grammar it teaches (read by the sentence generator).",
      ),
    ...PositionSchema,
  }),
  z.object({
    op: z.literal("edit_node"),
    node: NodeRefSchema,
    title: z.string().trim().min(1).max(TITLE_MAX).optional(),
    example: z.string().max(TEXT_MAX).nullable().optional(),
    notes: z.string().max(TEXT_MAX).nullable().optional(),
  }),
  z.object({
    op: z.literal("move_node"),
    node: NodeRefSchema,
    parent: NodeRefSchema.nullable()
      .optional()
      .describe(
        "Its new parent (null: the root); omitted: stays under its parent.",
      ),
    ...PositionSchema,
  }),
  z.object({
    op: z.literal("delete_node"),
    node: NodeRefSchema,
    delete_orphan_cards: z
      .boolean()
      .optional()
      .describe(
        "Also delete the cards this leaves in no section (refused otherwise).",
      ),
  }),
  z.object({
    op: z.literal("add_card"),
    ref: LocalRefSchema.optional(),
    payload: z
      .record(z.string(), z.unknown())
      .describe("The card, in the deck's payload shape (its fields)."),
    nodes: z
      .array(NodeRefSchema)
      .min(1)
      .max(50)
      .describe(
        "Every section it sits in, at the end of each. One card, however many sections.",
      ),
    origin: z
      .enum(["authored", "generated"])
      .optional()
      .describe("Default `authored`."),
  }),
  z.object({
    op: z.literal("edit_card"),
    card: CardRefSchema,
    payload: z
      .record(z.string(), z.unknown())
      .describe("Its whole new payload. The card keeps its id and memory."),
  }),
  z
    .object({
      op: z.literal("place_card"),
      card: CardRefSchema,
      node: NodeRefSchema,
      ...PositionSchema,
    })
    .describe("Put an existing card in a section too (or move it within one)."),
  z.object({
    op: z.literal("unplace_card"),
    card: CardRefSchema,
    node: NodeRefSchema,
  }),
  z.object({
    op: z.literal("delete_card"),
    card: CardRefSchema,
  }),
]);
export type DeckOp = z.infer<typeof DeckOpSchema>;

/** What the server derived for each `add_card` / `edit_card` op, by op index. */
export type DerivedByOp = ReadonlyMap<number, CardJson | null>;
/** The checked payload of each `add_card` / `edit_card` op, by op index. */
export type PayloadByOp = ReadonlyMap<number, CardJson>;

/**
 * A deck's fields checked as `create: { fields }` checks them (the schema,
 * then `checkDeckFields` against the field types here) and compiled, or why
 * they are not a deck's fields. The caller's: ops stay pure.
 */
export type CompileFields = (
  fields: DeckFields,
) =>
  { ok: true; model: DeckModel } | { ok: false; problems: readonly string[] };

/**
 * The deck's model through a call: field ops change it for every op after
 * them, so one call can add a field and fill its cards.
 */
export interface OpModels {
  /** The model the call starts from (the deck's fields as stored). */
  readonly before: DeckModel;
  /** The model once op `i` is applied, by op index: what its payload is checked by. */
  readonly after: readonly DeckModel[];
}

/** The fields once a field op is applied, or why it is refused (before the fields are checked as a whole). */
function fieldsAfterOp(
  fields: DeckFields,
  op: Extract<DeckOp, { op: "add_field" | "edit_field" }>,
): { ok: true; fields: DeckFields } | { ok: false; problem: string } {
  const list = fields.fields;
  const indexOf = (id: string) => list.findIndex((f) => f.id === id);
  if (op.op === "edit_field") {
    const at = indexOf(op.field);
    if (at < 0) return { ok: false, problem: `no field \`${op.field}\`` };
    const edited: DeckField = { ...list[at]! };
    if (op.label !== undefined) edited.label = op.label;
    if (op.fold !== undefined) edited.fold = op.fold;
    if (op.options === null) delete edited.options;
    else if (op.options !== undefined) edited.options = op.options;
    return {
      ok: true,
      fields: {
        ...fields,
        fields: list.map((f, i) => (i === at ? edited : f)),
      },
    };
  }
  const f = op.field;
  if (indexOf(f.id) >= 0)
    return { ok: false, problem: `the deck has a field \`${f.id}\` already` };
  if (f.required === true)
    return {
      ok: false,
      problem: `a field added to a deck cannot be \`required\`: the cards it holds do not fill \`${f.id}\` — add it optional`,
    };
  if (op.after !== undefined && op.before !== undefined)
    return { ok: false, problem: "give `after` or `before`, not both" };
  let at = list.length;
  const anchor = op.after ?? op.before;
  if (anchor !== undefined) {
    const i = indexOf(anchor);
    if (i < 0) return { ok: false, problem: `no field \`${anchor}\`` };
    at = op.after !== undefined ? i + 1 : i;
  }
  return {
    ok: true,
    fields: { ...fields, fields: [...list.slice(0, at), f, ...list.slice(at)] },
  };
}

/**
 * Walk a call's ops through the deck's fields: each field op applied and
 * the result checked whole (`compile`, the same check a new deck's fields
 * get), so the ops after it are checked by the fields it made. Pure but for
 * `compile`. The first field op refused refuses the call.
 */
export function modelsAlong(
  before: DeckModel,
  ops: readonly DeckOp[],
  compile: CompileFields,
): { ok: true; models: OpModels } | { ok: false; problems: string[] } {
  const after: DeckModel[] = [];
  let current = before;
  for (const [i, op] of ops.entries()) {
    if (op.op === "add_field" || op.op === "edit_field") {
      const refuse = (problems: readonly string[]) => ({
        ok: false as const,
        problems: problems.map((p) => `op ${i} (${op.op}): ${p}`),
      });
      const next = fieldsAfterOp(current.fields, op);
      if (!next.ok) return refuse([next.problem]);
      const compiled = compile(next.fields);
      if (!compiled.ok) return refuse(compiled.problems);
      if (op.op === "add_field") {
        const added = compiled.model.field(op.field.id);
        if (compiled.model.typeOf(added).computed === "write")
          return refuse([
            `\`${added.id}\` is made on write (${added.type}): the deck's cards were written without it, so it cannot be added to them`,
          ]);
      }
      current = compiled.model;
    }
    after.push(current);
  }
  return { ok: true, models: { before, after } };
}

export type ApplyResult =
  | {
      ok: true;
      state: DeckState;
      /** Each `$ref` this call named, to the id it got. */
      refs: Record<string, string>;
    }
  | { ok: false; problem: string };

class OpRefused extends Error {}

const byRank = <T extends { rank: string }>(a: T, b: T) =>
  a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;

/** The rank for an item placed among `siblings` (sorted), after/before one of them, else last. */
function rankAmong<T extends { rank: string }>(
  siblings: T[],
  anchor: { after?: T; before?: T },
): string {
  const sorted = [...siblings].sort(byRank);
  if (anchor.after !== undefined) {
    const i = sorted.indexOf(anchor.after);
    const next = sorted[i + 1];
    return Rank.between(
      Rank.from(anchor.after.rank),
      next ? Rank.from(next.rank) : null,
    ).toString();
  }
  if (anchor.before !== undefined) {
    const i = sorted.indexOf(anchor.before);
    const prev = i > 0 ? sorted[i - 1] : undefined;
    return Rank.between(
      prev ? Rank.from(prev.rank) : null,
      Rank.from(anchor.before.rank),
    ).toString();
  }
  const last = sorted.at(-1);
  return Rank.between(last ? Rank.from(last.rank) : null, null).toString();
}

/**
 * Apply `ops` to a copy of `before`, in order. Pure: the fields each op
 * sees were walked by the caller (`models`, `modelsAlong`), the payloads
 * checked and derived by them (`payloads` / `derived`, by op index), and
 * the result is written as one diff. The first refused op refuses all,
 * naming its index.
 */
export function applyOps(
  before: DeckState,
  models: OpModels,
  ops: readonly DeckOp[],
  payloads: PayloadByOp,
  derived: DerivedByOp,
): ApplyResult {
  if (models.after.length !== ops.length)
    throw new Error(
      `flashcards: ${models.after.length} models for ${ops.length} ops`,
    );
  // A field op never changes what a card's identity reads (`identity` is
  // not an op's to edit, and a field's type is not either), so one model
  // names every card of the call.
  const model = models.before;
  const s = cloneState(before);
  const nodeRefs = new Map<string, NodeId>();
  const cardRefs = new Map<string, CardId>();
  const identities = new Map<string, CardId>();
  for (const c of s.cards.values())
    identities.set(model.identity(c.payload), c.id);

  const node = (ref: string): NodeState => {
    let id: NodeId | undefined;
    if (ref.startsWith("$")) {
      id = nodeRefs.get(ref);
      if (id === undefined) throw new OpRefused(`no earlier op named ${ref}`);
    } else if (nodeIdKind.is(ref)) {
      id = nodeIdKind.parse(ref);
    } else {
      const named = [...s.nodes.values()].filter((n) => n.title === ref);
      if (named.length > 1)
        throw new OpRefused(
          `${named.length} sections are titled "${ref}" (${named.map((n) => n.id).join(", ")}): name one by id`,
        );
      id = named[0]?.id;
    }
    const n = id === undefined ? undefined : s.nodes.get(id);
    if (n === undefined) throw new OpRefused(`no section ${ref} in this deck`);
    return n;
  };
  const card = (ref: string): CardId => {
    let id: CardId | undefined;
    if (ref.startsWith("$")) {
      id = cardRefs.get(ref);
      if (id === undefined) throw new OpRefused(`no earlier op named ${ref}`);
    } else if (cardIdKind.is(ref)) {
      id = cardIdKind.parse(ref);
    } else {
      id = identities.get(ref);
    }
    if (id === undefined || !s.cards.has(id))
      throw new OpRefused(`no card ${ref} in this deck`);
    return id;
  };
  const nameRef = <T>(refs: Map<string, T>, ref: string | undefined, id: T) => {
    if (ref === undefined) return;
    if (refs.has(ref))
      throw new OpRefused(`${ref} is named twice in this call`);
    refs.set(ref, id);
  };
  const childrenOf = (parentId: NodeId | null, except?: NodeId) =>
    [...s.nodes.values()].filter(
      (n) => n.parentId === parentId && n.id !== except,
    );
  const placementsIn = (nodeId: NodeId, except?: CardId) =>
    [...s.placements.values()].filter(
      (p) => p.nodeId === nodeId && p.cardId !== except,
    );
  const siblingAnchor = (
    siblings: NodeState[],
    op: { after?: string; before?: string },
  ) => {
    if (op.after !== undefined && op.before !== undefined)
      throw new OpRefused("give `after` or `before`, not both");
    const pick = (ref: string | undefined) => {
      if (ref === undefined) return undefined;
      const n = node(ref);
      if (!siblings.includes(n))
        throw new OpRefused(`${ref} is not a sibling here`);
      return n;
    };
    return { after: pick(op.after), before: pick(op.before) };
  };
  const placeAnchor = (
    nodeId: NodeId,
    cardId: CardId,
    op: { after?: string; before?: string },
  ) => {
    if (op.after !== undefined && op.before !== undefined)
      throw new OpRefused("give `after` or `before`, not both");
    const pick = (ref: string | undefined) => {
      if (ref === undefined) return undefined;
      const p = s.placements.get(placementKey(card(ref), nodeId));
      if (p === undefined || p.cardId === cardId)
        throw new OpRefused(`${ref} is not another card of that section`);
      return p;
    };
    return { after: pick(op.after), before: pick(op.before) };
  };
  const place = (
    cardId: CardId,
    nodeId: NodeId,
    op: { after?: string; before?: string },
  ) => {
    const p: PlacementState = {
      cardId,
      nodeId,
      rank: rankAmong(
        placementsIn(nodeId, cardId),
        placeAnchor(nodeId, cardId, op),
      ),
    };
    s.placements.set(placementKey(cardId, nodeId), p);
  };
  const setIdentity = (cardId: CardId, payload: CardJson) => {
    const id = model.identity(payload);
    const holder = identities.get(id);
    if (holder !== undefined && holder !== cardId)
      throw new OpRefused(
        `the deck already holds "${id}" as ${holder}: place that card (\`place_card\`) instead of adding another`,
      );
    identities.set(id, cardId);
  };
  const deleteCard = (cardId: CardId) => {
    const c = s.cards.get(cardId);
    if (c === undefined) return;
    identities.delete(model.identity(c.payload));
    s.cards.delete(cardId);
    for (const [k, p] of s.placements)
      if (p.cardId === cardId) s.placements.delete(k);
  };
  const checked = (i: number): CardJson => {
    const p = payloads.get(i);
    if (p === undefined)
      throw new Error(`flashcards: op ${i} has no checked payload`);
    return p;
  };
  const derivedOf = (i: number): CardJson | null => {
    if (!derived.has(i))
      throw new Error(`flashcards: op ${i} has no derived data`);
    return derived.get(i) ?? null;
  };

  for (const [i, op] of ops.entries()) {
    try {
      switch (op.op) {
        case "rename_deck":
          s.name = op.name;
          break;
        case "add_field":
        case "edit_field":
          s.fields = models.after[i]!.fields;
          break;
        case "add_node": {
          const parent = op.parent == null ? null : node(op.parent).id;
          const siblings = childrenOf(parent);
          const n: NodeState = {
            id: mintNodeId(),
            parentId: parent,
            title: op.title,
            rank: rankAmong(siblings, siblingAnchor(siblings, op)),
            example: op.example ?? null,
            notes: op.notes ?? null,
          };
          s.nodes.set(n.id, n);
          nameRef(nodeRefs, op.ref, n.id);
          break;
        }
        case "edit_node": {
          const n = node(op.node);
          if (op.title !== undefined) n.title = op.title;
          if (op.example !== undefined) n.example = op.example;
          if (op.notes !== undefined) n.notes = op.notes;
          break;
        }
        case "move_node": {
          const n = node(op.node);
          const parent =
            op.parent === undefined
              ? n.parentId
              : op.parent === null
                ? null
                : node(op.parent).id;
          for (let a = parent; a !== null; a = s.nodes.get(a)?.parentId ?? null)
            if (a === n.id)
              throw new OpRefused("a section cannot move under itself");
          const siblings = childrenOf(parent, n.id);
          n.rank = rankAmong(siblings, siblingAnchor(siblings, op));
          n.parentId = parent;
          break;
        }
        case "delete_node": {
          const n = node(op.node);
          const children = childrenOf(n.id);
          if (children.length > 0)
            throw new OpRefused(
              `section "${n.title}" has ${children.length} sections under it: delete or move them first`,
            );
          const held = placementsIn(n.id);
          for (const p of held)
            s.placements.delete(placementKey(p.cardId, p.nodeId));
          const orphans = held
            .map((p) => p.cardId)
            .filter(
              (c) => ![...s.placements.values()].some((p) => p.cardId === c),
            );
          if (orphans.length > 0 && op.delete_orphan_cards !== true)
            throw new OpRefused(
              `deleting "${n.title}" leaves ${orphans.length} cards in no section: place them elsewhere first, or pass delete_orphan_cards: true`,
            );
          for (const c of orphans) deleteCard(c);
          s.nodes.delete(n.id);
          break;
        }
        case "add_card": {
          const id = mintCardId();
          const payload = checked(i);
          setIdentity(id, payload);
          s.cards.set(id, {
            id,
            payload,
            derived: derivedOf(i),
            origin: op.origin ?? "authored",
          });
          const targets = op.nodes.map((r) => node(r).id);
          if (new Set(targets).size !== targets.length)
            throw new OpRefused("`nodes` names a section twice");
          for (const t of targets) place(id, t, {});
          nameRef(cardRefs, op.ref, id);
          break;
        }
        case "edit_card": {
          const id = card(op.card);
          const c = s.cards.get(id)!;
          const payload = checked(i);
          identities.delete(model.identity(c.payload));
          setIdentity(id, payload);
          c.payload = payload;
          c.derived = derivedOf(i);
          break;
        }
        case "place_card":
          place(card(op.card), node(op.node).id, op);
          break;
        case "unplace_card": {
          const id = card(op.card);
          const n = node(op.node);
          if (!s.placements.delete(placementKey(id, n.id)))
            throw new OpRefused(`${op.card} is not in "${n.title}"`);
          if (![...s.placements.values()].some((p) => p.cardId === id))
            throw new OpRefused(
              `${op.card} would be in no section: place it elsewhere first, or delete it (\`delete_card\`)`,
            );
          break;
        }
        case "delete_card":
          deleteCard(card(op.card));
          break;
      }
    } catch (err) {
      if (err instanceof OpRefused)
        return { ok: false, problem: `op ${i} (${op.op}): ${err.message}` };
      throw err;
    }
  }

  if (s.nodes.size > NODES_PER_DECK_MAX)
    return {
      ok: false,
      problem: `a deck holds at most ${NODES_PER_DECK_MAX} sections`,
    };
  if (s.cards.size > CARDS_PER_DECK_MAX)
    return {
      ok: false,
      problem: `a deck holds at most ${CARDS_PER_DECK_MAX} cards`,
    };
  if (s.placements.size > PLACEMENTS_PER_DECK_MAX)
    return {
      ok: false,
      problem: `a deck holds at most ${PLACEMENTS_PER_DECK_MAX} card placements`,
    };
  const refs: Record<string, string> = {};
  for (const [k, v] of nodeRefs) refs[k] = v;
  for (const [k, v] of cardRefs) refs[k] = v;
  return { ok: true, state: s, refs };
}
