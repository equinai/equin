import { z } from "zod";
import { cappedList } from "@plugins/packages/plugins/list-bound/core";
import { directionProblem, type Direction } from "./direction";
import { CardJsonSchema, FACES_MAX, type CardJson } from "./card-json";

/**
 * What a field is on a card:
 * - `face` — a side the card shows or asks for (the Show / Recall choices);
 * - `attachment` — drawn above the face it is attached to (`attachTo`): a
 *   figure explaining the answer, a picture that is the question;
 * - `extra` — under the revealed answer (after every face it shows),
 *   folded behind its `fold` word ("Explain", "Details"); fields sharing a
 *   word share a fold;
 * - `meta` — kept with the card, never drawn (a source key, tags).
 */
export const FIELD_ROLES = ["face", "attachment", "extra", "meta"] as const;
export type FieldRole = (typeof FIELD_ROLES)[number];

/**
 * Where a field's value is drawn: on the card (`card`), as the revealed
 * answer (`answer`), small among the card's other faces (`chip`), inside a
 * fold (`extra`), inline in a list of cards (`inline`: the finish screen's
 * chips, in the chip's own words), as a card's title in All cards (`title`:
 * a row's or a tile's name, in the list's title type and the field's own
 * look — a word in italics, as the prototype's `.cr i`), or as a card's mark
 * at the size its host gives (`glyph`).
 */
export type FieldSize =
  "card" | "answer" | "chip" | "extra" | "inline" | "title" | "glyph";

/** The most fields one deck declares (a card's payload holds at most `CARD_JSON_KEYS_MAX` keys). */
export const FIELDS_MAX = 24;

/** A field id: what a payload key, a face id and a direction spell it as. */
const FIELD_ID_RE = /^[a-z][a-z0-9-]{0,39}$/;
const FieldIdSchema = z
  .string()
  .regex(FIELD_ID_RE, "a field id is lowercase letters, digits and -");

export const DeckFieldSchema = z.object({
  /** The payload key, and for a face its face id (stored in directions and memory). */
  id: FieldIdSchema,
  label: z.string().trim().min(1).max(60),
  /** A field type id (`defineFieldType`). */
  type: z.string().min(1).max(60),
  role: z.enum(FIELD_ROLES),
  /** Every card writes it. */
  required: z.boolean().optional(),
  /** A computed field's: the field its value is made from. */
  source: FieldIdSchema.optional(),
  /** An attachment's: the face it is drawn above. */
  attachTo: FieldIdSchema.optional(),
  /** An extra's: the word of the fold it is drawn in. */
  fold: z.string().trim().min(1).max(40).optional(),
  /** What the field type reads besides the value (text: its `look`). */
  options: CardJsonSchema.optional(),
});
export type DeckField = z.infer<typeof DeckFieldSchema>;

const FieldIdsSchema = cappedList(FieldIdSchema, { max: FIELDS_MAX });

/**
 * What a deck's cards are: its fields, and which of them say what. Decks
 * are data; field types are code (`defineFieldType`, contributed by
 * plugins), so the app names no field type — a deck does.
 */
export const DeckFieldsSchema = z.object({
  fields: cappedList(DeckFieldSchema, { max: FIELDS_MAX }).min(1),
  /** What makes two cards the same card in the deck: the first of these the card fills. */
  identity: FieldIdsSchema.min(1),
  /** One line naming a card for an agent: these fields' text, joined. */
  summary: FieldIdsSchema.min(1),
  /** A card named in a list of cards (the finish screen): these fields, inline. */
  chip: FieldIdsSchema.min(1),
  /** The direction a new deck starts on. */
  defaultDirection: z.object({
    show: cappedList(FieldIdSchema, { max: FACES_MAX }).min(1),
    recall: cappedList(FieldIdSchema, { max: FACES_MAX }).min(1),
  }),
  /** The round's ask-an-agent thread; each part defaults (`DeckModel.ask`). */
  ask: z
    .object({
      /** The thread's head and its field's placeholder. Default: the summary. */
      name: FieldIdSchema.optional(),
      /** The context strip's line. Default: the summary. */
      line: FieldIdSchema.optional(),
      /** Drawn before the name in the head, at `glyph` size. */
      glyph: FieldIdSchema.optional(),
      /** The field whose type suggests the questions. Default: generic ones. */
      suggestions: FieldIdSchema.optional(),
      /** Rows the agent may answer, drawn by field type `type`'s `AskLine`. */
      lines: z
        .object({ what: z.string().min(1).max(500), type: z.string().min(1) })
        .optional(),
      /** More words for the agent about these cards. */
      guidance: z.string().min(1).max(4000).optional(),
    })
    .optional(),
  /** "10 more" on a lesson: written by generator `by`; `what` names them ("sentences"). */
  generate: z
    .object({ by: z.string().min(1), what: z.string().min(1).max(40) })
    .optional(),
  /** The field whose type draws a section's example in the section picker. */
  example: FieldIdSchema.optional(),
});
export type DeckFields = z.infer<typeof DeckFieldsSchema>;

/** What a check refused, in words an agent can act on. */
export type PayloadCheck =
  | { readonly ok: true; readonly payload: CardJson }
  | { readonly ok: false; readonly problems: readonly string[] };

/** What a field type's value check answered. */
export type ValueCheck =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly problems: readonly string[] };

/** A field type as written by its plugin (`defineFieldType`). */
export interface FieldTypeSpec<V> {
  readonly id: string;
  readonly label: string;
  /** The value, checked (and normalized) on every write. */
  readonly value: z.ZodType<V>;
  /** The value's shape in words, for an agent (a deck's payload help is built from these). */
  readonly help: string;
  /** The value as plain text: a summary, the ask card, a default chip. */
  readonly text: (value: V) => string;
  /** The value as an identity reads it (Toki Pona: no closing mark, no commas). Default: `text`. */
  readonly identityText?: (value: V) => string;
  /**
   * The value is not written but made from the field's `source`: when the
   * card is drawn (`render`: sitelen pona's font), or by a server derive
   * when the card is written (`write`, stored in the card's `derived`).
   */
  readonly computed?: { readonly when: "render" | "write" };
  /** Questions the ask thread offers about a card, read off the value. */
  readonly askSuggestions?: (value: V) => readonly string[];
}

/** A declared field type, its methods taking the stored JSON (`unknown` to a generic consumer). */
export interface FieldType {
  readonly id: string;
  readonly label: string;
  readonly help: string;
  readonly computed: "render" | "write" | null;
  readonly check: (raw: unknown) => ValueCheck;
  readonly text: (value: unknown) => string;
  readonly identityText: (value: unknown) => string;
  readonly askSuggestions: ((value: unknown) => readonly string[]) | null;
}

function problemsOf(error: z.ZodError): string[] {
  return error.issues.map((i) =>
    i.path.length === 0 ? i.message : `${i.path.join(".")}: ${i.message}`,
  );
}

/** Declare a field type (in its plugin's `core/`), for its web and server contributions. */
export function defineFieldType<V>(spec: FieldTypeSpec<V>): FieldType {
  const parse = (raw: unknown): V => spec.value.parse(raw);
  return {
    id: spec.id,
    label: spec.label,
    help: spec.help,
    computed: spec.computed?.when ?? null,
    check(raw) {
      const parsed = spec.value.safeParse(raw);
      return parsed.success
        ? { ok: true, value: parsed.data }
        : { ok: false, problems: problemsOf(parsed.error) };
    },
    text: (v) => spec.text(parse(v)),
    identityText: (v) =>
      spec.identityText === undefined
        ? spec.text(parse(v))
        : spec.identityText(parse(v)),
    askSuggestions:
      spec.askSuggestions === undefined
        ? null
        : (v) => spec.askSuggestions!(parse(v)),
  };
}

/** The questions any card is offered when its deck names no field to suggest them. */
export const GENERIC_ASK_SUGGESTIONS: readonly string[] = [
  "Explain it like I’m new to it",
  "Give me an example",
  "Why is this the answer?",
  "How could I remember it?",
];

/** The ask thread's parts with every default applied (`DeckModel.ask`). */
export interface CardAsk {
  /** The card as the agent is told it: each written field as `Label: text`. */
  readonly card: (payload: CardJson) => string;
  readonly name: (payload: CardJson) => string;
  readonly line: (payload: CardJson) => string;
  readonly suggestions: (payload: CardJson) => readonly string[];
  /** The field drawn before the name in the head, or null. */
  readonly glyph: DeckField | null;
  readonly lines: { readonly what: string; readonly type: string } | null;
  readonly guidance: string | null;
}

/**
 * A deck's fields compiled against the field types a runtime holds: what
 * every consumer (the tools, home, the round, the ask thread) uses, never
 * naming a field type.
 */
export interface DeckModel {
  readonly fields: DeckFields;
  /** The face fields, in the deck's order. */
  readonly faces: readonly DeckField[];
  readonly field: (id: string) => DeckField;
  readonly typeOf: (field: DeckField) => FieldType;
  /** The fields a server derive fills when a card is written. */
  readonly derivedFields: readonly DeckField[];
  /** The payload's shape in words, for an agent. */
  readonly payloadHelp: string;
  /** Parse an authored payload; the problems name each refused field. */
  readonly checkCard: (raw: unknown) => PayloadCheck;
  readonly identity: (payload: CardJson) => string;
  readonly summary: (payload: CardJson) => string;
  /** The fields a card has a value for (computed ones included). */
  readonly fills: (payload: CardJson, derived: CardJson | null) => Set<string>;
  /** The value a field draws (undefined for a render-computed field). */
  readonly valueOf: (
    field: DeckField,
    payload: CardJson,
    derived: CardJson | null,
  ) => unknown;
  /** The value of a field's `source`, or undefined. */
  readonly sourceOf: (field: DeckField, payload: CardJson) => unknown;
  readonly ask: CardAsk;
}

/** A deck's fields that do not hold together, or name a field type not here. */
export class DeckFieldsError extends Error {
  override name = "DeckFieldsError";
}

/** Look a field type up by id (a runtime's registry). */
export type FieldTypeLookup = (id: string) => FieldType | undefined;

/** Why `fields` is not a deck's fields here, or an empty list. Pure. */
export function checkDeckFields(
  fields: DeckFields,
  typeOf: FieldTypeLookup,
): string[] {
  const problems: string[] = [];
  const byId = new Map<string, DeckField>();
  for (const f of fields.fields) {
    if (byId.has(f.id)) problems.push(`two fields \`${f.id}\``);
    byId.set(f.id, f);
  }
  const known = (id: string, what: string): DeckField | undefined => {
    const f = byId.get(id);
    if (f === undefined) problems.push(`${what} names no field \`${id}\``);
    return f;
  };
  for (const f of fields.fields) {
    const type = typeOf(f.type);
    if (type === undefined) {
      problems.push(`field \`${f.id}\`: no field type \`${f.type}\` here`);
      continue;
    }
    if (type.computed !== null) {
      if (f.source === undefined)
        problems.push(
          `field \`${f.id}\` is computed (${type.id}): it needs a \`source\``,
        );
      else {
        const s = known(f.source, `field \`${f.id}\`'s source`);
        if (s !== undefined && typeOf(s.type)?.computed != null)
          problems.push(
            `field \`${f.id}\`'s source \`${s.id}\` is computed itself`,
          );
      }
    } else if (f.source !== undefined)
      problems.push(
        `field \`${f.id}\` is written, not computed: it takes no \`source\``,
      );
    if (f.role === "attachment") {
      if (f.attachTo === undefined)
        problems.push(`attachment \`${f.id}\` needs \`attachTo\` (a face)`);
      else if (known(f.attachTo, `attachment \`${f.id}\``)?.role !== "face")
        problems.push(`attachment \`${f.id}\` is attached to no face`);
    } else if (f.attachTo !== undefined)
      problems.push(`only an attachment takes \`attachTo\` (\`${f.id}\`)`);
    if (f.role === "extra" && f.fold === undefined)
      problems.push(
        `extra \`${f.id}\` needs \`fold\` (the word that opens it)`,
      );
    if (f.role !== "extra" && f.fold !== undefined)
      problems.push(`only an extra takes \`fold\` (\`${f.id}\`)`);
  }
  const faces = fields.fields.filter((f) => f.role === "face");
  if (faces.length < 2)
    problems.push("a deck has at least two faces (one shown, one recalled)");
  for (const id of fields.identity) {
    const f = known(id, "`identity`");
    if (f !== undefined && typeOf(f.type)?.computed != null)
      problems.push(`\`identity\` names computed field \`${id}\``);
  }
  for (const id of fields.summary) known(id, "`summary`");
  for (const id of fields.chip) known(id, "`chip`");
  const dir = fields.defaultDirection;
  for (const id of [...dir.show, ...dir.recall])
    if (known(id, "`defaultDirection`")?.role !== "face")
      problems.push(`\`defaultDirection\` names \`${id}\`, not a face`);
  const dirProblem = directionProblem(dir);
  if (dirProblem !== null)
    problems.push(`\`defaultDirection\` is no direction: ${dirProblem}`);
  const ask = fields.ask;
  if (ask !== undefined) {
    for (const [k, id] of [
      ["name", ask.name],
      ["line", ask.line],
      ["glyph", ask.glyph],
      ["suggestions", ask.suggestions],
    ] as const)
      if (id !== undefined) known(id, `\`ask.${k}\``);
    if (ask.lines !== undefined && typeOf(ask.lines.type) === undefined)
      problems.push(`\`ask.lines\`: no field type \`${ask.lines.type}\` here`);
  }
  if (fields.example !== undefined) known(fields.example, "`example`");
  return problems;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Compile a deck's fields against `typeOf`. Throws `DeckFieldsError` when
 * they do not hold together or a type is not here (a deck's fields were
 * checked when it was created, so that is a runtime missing a plugin).
 */
export function compileDeck(
  fields: DeckFields,
  typeOf: FieldTypeLookup,
): DeckModel {
  const problems = checkDeckFields(fields, typeOf);
  if (problems.length > 0)
    throw new DeckFieldsError(`deck fields: ${problems.join("; ")}`);
  const byId = new Map(fields.fields.map((f) => [f.id, f]));
  const field = (id: string): DeckField => {
    const f = byId.get(id);
    if (f === undefined) throw new DeckFieldsError(`no field \`${id}\``);
    return f;
  };
  const type = (f: DeckField): FieldType => typeOf(f.type)!;
  const written = fields.fields.filter((f) => type(f).computed === null);
  const faces = fields.fields.filter((f) => f.role === "face");
  const derivedFields = fields.fields.filter(
    (f) => type(f).computed === "write",
  );

  const fills = (payload: CardJson, derived: CardJson | null) => {
    const out = new Set<string>();
    for (const f of fields.fields) {
      const c = type(f).computed;
      const has =
        c === null
          ? payload[f.id] !== undefined
          : c === "render"
            ? payload[f.source!] !== undefined
            : derived?.[f.id] !== undefined && derived[f.id] !== null;
      if (has) out.add(f.id);
    }
    return out;
  };
  const textOf = (payload: CardJson, id: string): string | null => {
    const f = field(id);
    const v = payload[f.id];
    return v === undefined ? null : type(f).text(v);
  };
  const joined = (payload: CardJson, ids: readonly string[]) =>
    ids
      .map((id) => textOf(payload, id))
      .filter((t) => t !== null)
      .join(" — ");
  const summary = (payload: CardJson) => joined(payload, fields.summary);
  const askOf = fields.ask ?? {};

  return {
    fields,
    faces,
    field,
    typeOf: type,
    derivedFields,
    payloadHelp: payloadHelpOf(fields, type),
    checkCard(raw) {
      if (!isObject(raw))
        return { ok: false, problems: ["a card is an object of field values"] };
      const problems: string[] = [];
      const payload: Record<string, unknown> = {};
      for (const key of Object.keys(raw))
        if (!byId.has(key))
          problems.push(
            `no field \`${key}\` (fields: ${written.map((f) => f.id).join(", ")})`,
          );
        else if (type(byId.get(key)!).computed !== null)
          problems.push(
            `\`${key}\` is made from \`${byId.get(key)!.source}\`: leave it out`,
          );
      for (const f of written) {
        const raw_ = raw[f.id];
        if (raw_ === undefined) {
          if (f.required === true) problems.push(`${f.id}: required`);
          continue;
        }
        const checked = type(f).check(raw_);
        if (checked.ok) payload[f.id] = checked.value;
        else for (const p of checked.problems) problems.push(`${f.id}: ${p}`);
      }
      if (problems.length > 0) return { ok: false, problems };
      const filled = fills(payload, null);
      const fillsFace = (f: DeckField) =>
        filled.has(f.id) ||
        (type(f).computed === "write" && filled.has(f.source!));
      if (!faces.some(fillsFace))
        return { ok: false, problems: ["the card fills no face"] };
      return { ok: true, payload: CardJsonSchema.parse(payload) };
    },
    identity(payload) {
      for (const id of fields.identity) {
        const v = payload[id];
        if (v !== undefined) return type(field(id)).identityText(v);
      }
      throw new DeckFieldsError(
        `a card fills none of the identity fields ${fields.identity.join(", ")}`,
      );
    },
    summary,
    fills,
    valueOf: (f, payload, derived) => {
      const c = type(f).computed;
      return c === null
        ? payload[f.id]
        : c === "write"
          ? (derived?.[f.id] ?? undefined)
          : undefined;
    },
    sourceOf: (f, payload) =>
      f.source === undefined ? undefined : payload[f.source],
    ask: {
      card: (payload) =>
        written
          .filter((f) => payload[f.id] !== undefined)
          .map((f) => `${f.label}: ${type(f).text(payload[f.id])}`)
          .join("\n"),
      name: (p) =>
        askOf.name === undefined
          ? summary(p)
          : (textOf(p, askOf.name) ?? summary(p)),
      line: (p) =>
        askOf.line === undefined
          ? summary(p)
          : (textOf(p, askOf.line) ?? summary(p)),
      suggestions: (p) => {
        if (askOf.suggestions === undefined) return GENERIC_ASK_SUGGESTIONS;
        const f = field(askOf.suggestions);
        const suggest = type(f).askSuggestions;
        const v = p[f.id];
        return suggest === null || v === undefined
          ? GENERIC_ASK_SUGGESTIONS
          : suggest(v);
      },
      glyph: askOf.glyph === undefined ? null : field(askOf.glyph),
      lines: askOf.lines ?? null,
      guidance: askOf.guidance ?? null,
    },
  };
}

/** A deck's payload in words: its written fields, then the computed ones. */
function payloadHelpOf(
  fields: DeckFields,
  type: (f: DeckField) => FieldType,
): string {
  const written = fields.fields.filter((f) => type(f).computed === null);
  const computed = fields.fields.filter((f) => type(f).computed !== null);
  const shape = `\`{ ${written.map((f) => `"${f.id}"${f.required === true ? "" : "?"}`).join(", ")} }\``;
  const lines = written.map(
    (f) =>
      `\`${f.id}\` (${f.label}, ${f.role}${f.required === true ? ", required" : ""}): ${type(f).help}`,
  );
  const made =
    computed.length === 0
      ? ""
      : ` Made by the app, never written: ${computed.map((f) => `\`${f.id}\` (${f.label}, from \`${f.source}\`)`).join(", ")}.`;
  return `${shape} — ${lines.join(" · ")}.${made}`;
}

/**
 * The (shown, recalled) pairs of `direction` a card can be asked in: both
 * faces filled, in the direction's order (shown, then recalled).
 */
export function facePairs(
  direction: Direction,
  filled: ReadonlySet<string>,
): { from: string; to: string }[] {
  return direction.show
    .flatMap((from) => direction.recall.map((to) => ({ from, to })))
    .filter((p) => filled.has(p.from) && filled.has(p.to));
}
