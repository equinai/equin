import { count, eq } from "drizzle-orm";
import { db } from "@plugins/database/server";
import { recordVersion } from "@plugins/history/plugins/engine/server";
import {
  DECK_HISTORY_SOURCE,
  describeDeckChanges,
  type DeckChanges,
  DECKS_MAX,
  deckIdKind,
  checkDeckFields,
  DeckFieldsSchema,
  type CardJson,
  type DeckDocument,
  type DeckFields,
  type DeckId,
  type DeckModel,
} from "../../core";
import {
  deckModelOf,
  deriveCards,
  DeriveUnavailableError,
  fieldTypeOf,
  templateOf,
  templates,
} from "./registries";
import { flattenDocument, payloadsToDerive, syncToDocument } from "./sync";
import { applyOps, modelsAlong, type CompileFields, type DeckOp } from "./ops";
import {
  emptyDiff,
  loadDeckState,
  writeDeckState,
  type DeckDiff,
  type DeckState,
} from "./state";
import { _flashcardsDecks } from "./tables";

/** The deck `id`'s content as it is now (no lock), or null when there is no such deck. */
export function readDeckState(id: DeckId): Promise<DeckState | null> {
  return loadDeckState(db, id, { lock: false });
}

/** A deck as the tools find it: by id, or by its (unique) name. */
export async function findDeck(
  ref: string,
): Promise<{ id: DeckId; name: string; fields: DeckFields } | null> {
  const where = deckIdKind.is(ref)
    ? eq(_flashcardsDecks.id, deckIdKind.parse(ref))
    : eq(_flashcardsDecks.name, ref);
  const [row] = await db
    .select({
      id: _flashcardsDecks.id,
      name: _flashcardsDecks.name,
      fields: _flashcardsDecks.fields,
    })
    .from(_flashcardsDecks)
    .where(where);
  return row ?? null;
}

/**
 * What a new deck's cards are: a template's fields (`{ template: "toki-pona" }`)
 * or fields written out (`{ fields }`). An import of a source-format file may
 * name neither: the format's fields are taken.
 */
export interface DeckCreate {
  template?: string | undefined;
  fields?: DeckFields | undefined;
}

export interface WriteDeckInput {
  deck: string;
  create?: DeckCreate;
  ops: readonly DeckOp[];
  /** Who writes, as the history version's label starts (default the tool's name). */
  by?: string;
}

export type WriteDeckOutcome =
  | {
      kind: "written";
      deckId: DeckId;
      name: string;
      created: boolean;
      diff: DeckDiff;
      refs: Record<string, string>;
    }
  | { kind: "refused"; problems: string[] };

type Refused = Extract<WriteDeckOutcome, { kind: "refused" }>;

const refused = (...problems: string[]): Refused => ({
  kind: "refused",
  problems,
});

/** What a write did, as the deck tools' answers and the history label say it. */
export function deckChanges(diff: DeckDiff, created: boolean): DeckChanges {
  return {
    created,
    renamed: diff.renamed,
    fields: diff.fields,
    sections: diff.nodes,
    cards: diff.cards,
    placements: diff.placements,
  };
}

/**
 * `flashcards_write_deck`'s work: check every payload with the deck's fields,
 * derive its write-computed fields, then apply the ops in ONE transaction
 * holding the deck's row, and record the result as a version of the deck's
 * history.
 */
export async function writeDeck(
  input: WriteDeckInput,
): Promise<WriteDeckOutcome> {
  const target = await resolveTarget(input.deck, input.create, null);
  if (target.kind === "refused") return target;
  // The fields each op sees: a field op changes them for the ops after it.
  const along = modelsAlong(target.model, input.ops, compileFields);
  if (!along.ok) return refused(...along.problems);
  const models = along.models;
  // Field ops never add or retype a field computed on write, so the final
  // model derives what every model of the call would.
  const model = models.after.at(-1) ?? models.before;

  // Check, then derive, every payload the ops write — before any row is touched.
  const problems: string[] = [];
  const payloads = new Map<number, CardJson>();
  for (const [i, op] of input.ops.entries()) {
    if (op.op !== "add_card" && op.op !== "edit_card") continue;
    const checked = models.after[i]!.checkCard(op.payload);
    if (checked.ok) payloads.set(i, checked.payload);
    else
      for (const p of checked.problems)
        problems.push(`op ${i} (${op.op}) payload ${p}`);
  }
  // The payloads that parsed are derived even when another was refused, so
  // one answer names every problem of the call.
  const order = [...payloads.keys()];
  let results;
  try {
    results = await deriveCards(
      model,
      order.map((i) => payloads.get(i)!),
    );
  } catch (err) {
    if (err instanceof DeriveUnavailableError) return refused(err.message);
    throw err;
  }
  const derived = new Map<number, CardJson | null>();
  for (const [j, r] of results.entries()) {
    const i = order[j]!;
    if (r.ok) derived.set(i, r.derived);
    else
      for (const p of r.problems)
        problems.push(`op ${i} (${input.ops[i]!.op}): ${p}`);
  }
  if (problems.length > 0) return refused(...problems);

  return commitDeck(
    target,
    input.deck,
    input.by ?? "flashcards_write_deck",
    (before) => {
      const applied = applyOps(before, models, input.ops, payloads, derived);
      return applied.ok
        ? { ok: true, state: applied.state, refs: applied.refs }
        : applied;
    },
  );
}

/** The deck a write targets (found, or to create) and its compiled fields, or why there is none. */
type Target =
  | {
      kind: "target";
      model: DeckModel;
      found: { id: DeckId; name: string; fields: DeckFields } | null;
    }
  | Refused;

/** The templates here, as a refusal names them. */
const templateList = () =>
  templates()
    .map((t) => `\`${t.id}\``)
    .join(", ") || "none";

/**
 * A deck's fields as this host checks them — the schema, then
 * `checkDeckFields` against the field types here — compiled. What a new
 * deck's written-out fields and every field op of a write are checked by.
 */
const compileFields: CompileFields = (fields) => {
  const parsed = DeckFieldsSchema.safeParse(fields);
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.map(
        (i) => `${i.path.join(".")}: ${i.message}`,
      ),
    };
  const problems = checkDeckFields(parsed.data, fieldTypeOf);
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, model: deckModelOf(parsed.data) };
};

/** The fields a `create` gives a new deck, or why it gives none. */
function fieldsOfCreate(
  create: DeckCreate,
  formatFields: DeckFields | null,
): { ok: true; fields: DeckFields } | Refused {
  if (create.template !== undefined && create.fields !== undefined)
    return refused("`create` takes `template` or `fields`, not both");
  if (create.template !== undefined) {
    const t = templateOf(create.template);
    return t === null
      ? refused(
          `no template "${create.template}" here (templates: ${templateList()})`,
        )
      : { ok: true, fields: t.fields };
  }
  if (create.fields !== undefined) {
    const compiled = compileFields(create.fields);
    return compiled.ok
      ? { ok: true, fields: compiled.model.fields }
      : refused(...compiled.problems.map((p) => `create.fields: ${p}`));
  }
  if (formatFields !== null) return { ok: true, fields: formatFields };
  return refused(
    `\`create\` needs \`template\` (templates: ${templateList()}) or \`fields\``,
  );
}

async function resolveTarget(
  deck: string,
  create: DeckCreate | undefined,
  formatFields: DeckFields | null,
): Promise<Target> {
  const found = await findDeck(deck);
  if (create !== undefined && found !== null)
    return refused(
      `a deck named "${deck}" already exists (${found.id}): leave out \`create\` to edit it`,
    );
  if (create === undefined && found === null)
    return refused(
      `no deck "${deck}": pass \`create: { template }\` (templates: ${templateList()}) or \`create: { fields }\` to create it`,
    );
  if (create !== undefined && deckIdKind.is(deck))
    return refused("a new deck's `deck` is its name, not an id");
  let fields: DeckFields;
  if (found !== null) fields = found.fields;
  else {
    const made = fieldsOfCreate(create!, formatFields);
    if (!("ok" in made)) return made;
    fields = made.fields;
  }
  return { kind: "target", model: deckModelOf(fields), found };
}

/** What a write makes of the deck's content, or why it is refused. */
type Change =
  | { ok: true; state: DeckState; refs: Record<string, string> }
  | { ok: false; problem: string };

/**
 * Create the deck when the target is new, then apply `change` to its
 * content in ONE transaction holding the deck's row, write the difference
 * and record it as a version of the deck's history labelled `by: <diff>`.
 * Any refusal (from `change` too) writes nothing — a deck this call created
 * included.
 */
async function commitDeck(
  target: Extract<Target, { kind: "target" }>,
  deckName: string,
  by: string,
  change: (before: DeckState) => Change,
): Promise<WriteDeckOutcome> {
  const { found, model } = target;
  const outcome = await db
    .transaction(async (tx) => {
      let before: DeckState | null;
      let created = false;
      if (found === null) {
        const [decks] = await tx.select({ n: count() }).from(_flashcardsDecks);
        if (decks === undefined)
          throw new Error("flashcards: count() answered no row");
        if (decks.n >= DECKS_MAX) return refused(`at most ${DECKS_MAX} decks`);
        const id = deckIdKind.mint();
        const dir = model.fields.defaultDirection;
        await tx.insert(_flashcardsDecks).values({
          id,
          name: deckName,
          fields: model.fields,
          filledFields: [],
          showFaces: [...dir.show],
          recallFaces: [...dir.recall],
        });
        created = true;
        before = await loadDeckState(tx, id, { lock: true });
      } else {
        before = await loadDeckState(tx, found.id, { lock: true });
      }
      if (before === null)
        return refused(`deck "${deckName}" was deleted meanwhile`);
      const applied = change(before);
      if (!applied.ok) {
        // Throwing rolls back a deck this call created; the refusal is returned below.
        throw new RefusedInTx(applied.problem);
      }
      if (
        applied.state.name !== before.name &&
        (await findDeckByNameIn(tx, applied.state.name)) !== null
      )
        throw new RefusedInTx(
          `a deck named "${applied.state.name}" already exists`,
        );
      const diff = await writeDeckState(tx, before, applied.state);
      return {
        kind: "written" as const,
        deckId: before.id,
        name: applied.state.name,
        created,
        diff,
        refs: applied.refs,
      };
    })
    .catch((err: unknown) => {
      if (err instanceof RefusedInTx) return refused(err.message);
      throw err;
    });

  if (
    outcome.kind === "written" &&
    (outcome.created || !emptyDiff(outcome.diff))
  )
    await recordVersion(DECK_HISTORY_SOURCE, outcome.deckId, {
      label: `${by}: ${describeDeckChanges(deckChanges(outcome.diff, outcome.created))}`,
    });
  return outcome;
}

export interface ImportDeckInput {
  deck: string;
  create?: DeckCreate;
  document: DeckDocument;
  /**
   * The fields of the source format the document was converted from: what a
   * deck the import creates gets when `create` names none.
   */
  formatFields?: DeckFields;
  /**
   * How many of the deck's cards this import removes — 0 when it must remove
   * none. Any other count refuses the import, naming the cards
   * (`syncToDocument`): a removed card takes the user's memory of it.
   */
  removeCards: number;
  /** Who imports, as the history version's label starts. */
  by: string;
  /**
   * `skip`: a write-computed field whose derive this host has not is left
   * unfilled instead of refusing the import — a fixture's, on a host without
   * the computer (a browser host's seed; Toki Pona's sitelen sitelen renderer
   * is machine/ only, so its cards are written without a picture).
   */
  missingDerive?: "refuse" | "skip";
}

export type ImportDeckOutcome =
  | (Extract<WriteDeckOutcome, { kind: "written" }> & {
      /** Cards that were in the deck before and still are (their memory kept). */
      kept: number;
      cards: number;
      sections: number;
    })
  | Refused;

/**
 * `flashcards_import_deck`'s work: make the deck exactly `document`
 * (`syncToDocument`): every payload checked by the deck's fields and derived
 * before the transaction (only those new or changed), then one transaction
 * and one history version, like any write.
 */
export async function importDeck(
  input: ImportDeckInput,
): Promise<ImportDeckOutcome> {
  const target = await resolveTarget(
    input.deck,
    input.create,
    input.formatFields ?? null,
  );
  if (target.kind === "refused") return target;
  const model = target.model;
  const flat = flattenDocument(input.document, model);
  if (!flat.ok) return refused(...flat.problems);
  const current =
    target.found === null ? null : await readDeckState(target.found.id);
  const toDerive = payloadsToDerive(
    current ?? emptyState(model.fields),
    flat.doc,
    model,
  );
  const identities = [...toDerive.keys()];
  let results;
  try {
    results = await deriveCards(
      model,
      identities.map((i) => toDerive.get(i)!),
      { missing: input.missingDerive ?? "refuse" },
    );
  } catch (err) {
    if (err instanceof DeriveUnavailableError) return refused(err.message);
    throw err;
  }
  const derived = new Map<string, CardJson | null>();
  const problems: string[] = [];
  for (const [j, r] of results.entries()) {
    if (r.ok) derived.set(identities[j]!, r.derived);
    else
      for (const p of r.problems)
        problems.push(`card "${identities[j]}": ${p}`);
  }
  if (problems.length > 0) return refused(...problems);

  let kept = 0;
  const outcome = await commitDeck(target, input.deck, input.by, (before) => {
    const synced = syncToDocument(before, flat.doc, model, derived, {
      removeCards: input.removeCards,
    });
    if (!synced.ok) return synced;
    kept = synced.kept;
    return { ok: true, state: synced.state, refs: {} };
  });
  if (outcome.kind === "refused") return outcome;
  return {
    ...outcome,
    kept,
    cards: flat.doc.cards.size,
    sections: flat.doc.sections.length,
  };
}

/** A deck with nothing in it: what a deck the import creates holds before. */
function emptyState(fields: DeckFields): DeckState {
  return {
    id: deckIdKind.mint(),
    name: "",
    fields,
    nodes: new Map(),
    cards: new Map(),
    placements: new Map(),
  };
}

/** A refusal found inside the transaction: thrown to roll it back, answered as a refusal. */
class RefusedInTx extends Error {}

async function findDeckByNameIn(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  name: string,
): Promise<DeckId | null> {
  const [row] = await tx
    .select({ id: _flashcardsDecks.id })
    .from(_flashcardsDecks)
    .where(eq(_flashcardsDecks.name, name));
  return row?.id ?? null;
}
