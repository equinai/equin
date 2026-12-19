import { z } from "zod";
import { Mcp } from "@plugins/infra/plugins/mcp/server";
import { fieldTypes, templates } from "./registries";
import { DeckOpSchema, OPS_MAX } from "./ops";
import {
  DeckFieldsSchema,
  formatReadDeckAnswer,
  formatWriteDeckAnswer,
} from "../../core";
import { READ_CARDS_MAX, readDeck, readDeckList } from "./read";
import { deckChanges, writeDeck } from "./write";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

/** A new deck's fields: a template's, or written out. */
export const CreateSchema = z
  .object({
    template: z
      .string()
      .min(1)
      .optional()
      .describe("A template's id: the ready-made fields of a kind of deck."),
    fields: DeckFieldsSchema.optional().describe(
      "The deck's own fields (see the tool's description).",
    ),
  })
  .optional()
  .describe(
    "Create the deck `deck` names: `{ template }` or `{ fields }` (one of them).",
  );

/**
 * What a deck may be made of here, for an agent: the templates and the
 * field types (the tools' live description).
 */
export function decksHelp(): string {
  const t = templates();
  const types = fieldTypes();
  return [
    "Templates here (`create: { template }`):",
    ...(t.length === 0
      ? ["- none"]
      : t.map(
          (x) =>
            `- \`${x.id}\` (${x.label}) — faces: ${x.fields.fields
              .filter((f) => f.role === "face")
              .map((f) => `\`${f.id}\``)
              .join(", ")}`,
        )),
    "",
    "A deck's own fields (`create: { fields }`): `{ fields: [{ id, label, type, role: face|attachment|extra|meta, required?, source? (a computed type's input field), attachTo? (an attachment's face), fold? (an extra's fold word: Explain, Details), options? }], identity: [fieldId…] (what makes two cards one: the first filled), summary: [fieldId…], chip: [fieldId…] (a card named in a list), defaultDirection: { show: [face…], recall: [face…] }, ask?: { name?, line?, glyph?, suggestions?, lines?: { what, type }, guidance? }, generate?: { by, what }, example? }`. A card's payload is `{ fieldId: value }`.",
    "Field types here:",
    ...types.map(
      (x) =>
        `- \`${x.id}\` (${x.label})${x.computed === null ? "" : ` — computed on ${x.computed} from its field's \`source\``}: ${x.help}`,
    ),
  ].join("\n");
}

export const readDeckTool = Mcp.tool({
  name: "flashcards_read_deck",
  description: `Read the Flashcards app's decks (on the instance this conversation talks to — main for an agent on a task). Without \`deck\`: every deck, its faces and size. With \`deck\` (its \`fcdeck-…\` id or its name): its payload (its fields, in words), its section tree in order, each section's id, title, example and notes, and under it each card's id and one-line summary, marked with the other sections that hold it (a card sitting in several sections is ONE card). \`node\` (a section's id or title) narrows the read to that section and what is under it. Past ${READ_CARDS_MAX} cards in what is read, sections show counts only: read one section at a time.`,
  inputSchema: {
    deck: z.string().min(1).optional(),
    node: z.string().min(1).optional(),
  },
  async handler(input) {
    if (input.deck === undefined) {
      if (input.node !== undefined)
        return text(
          formatReadDeckAnswer({
            kind: "refused",
            message: "`node` needs a `deck`.",
          }),
        );
      return text(formatReadDeckAnswer(await readDeckList()));
    }
    return text(formatReadDeckAnswer(await readDeck(input.deck, input.node)));
  },
});

export const writeDeckTool = Mcp.tool({
  name: "flashcards_write_deck",
  description: `Create or edit a Flashcards deck: its sections (a tree: groups, lessons, topics) and its cards. \`deck\` is the deck's \`fcdeck-…\` id or name; with \`create\` it is the name of a new deck — \`create: { template }\` (a ready-made deck's fields, listed below) or \`create: { fields }\` (the deck's own fields, see below). \`ops\` apply in order, in ONE transaction: if any op or payload is refused, nothing is written and the answer says which (op index) and why. Every write is recorded as a version of the deck's history, which the user can restore.

Ops (\`op\` field):
- \`add_node\` { title, parent?, example?, notes?, after?|before?, ref? } — a section, last among its siblings unless placed. \`ref\` ("$colors") names it for later ops of this call.
- \`edit_node\` { node, title?, example?, notes? } (null clears example / notes) · \`move_node\` { node, parent?, after?|before? } · \`delete_node\` { node, delete_orphan_cards? } (refused while it has sub-sections, or when it would leave cards in no section unless delete_orphan_cards).
- \`add_card\` { payload, nodes: [section, …], origin?, ref? } — ONE new card, in every section listed (at the end of each). \`payload\` is \`{ fieldId: value }\` for the deck's written fields (\`flashcards_read_deck\` says them). A card whose identity the deck already holds (Toki Pona: the same text) is refused: place the existing card instead.
- \`place_card\` { card, node, after?|before? } — put an existing card in another section too (or move it within one). \`unplace_card\` { card, node } — take it out of one section (refused if it would be in none).
- \`edit_card\` { card, payload } — its whole new payload; the card keeps its id and the user's memory of it. \`delete_card\` { card } — gone, with its memory.
- \`rename_deck\` { name }.
- \`add_field\` { field: { id, label, type, role, source?, attachTo?, fold?, options? }, after?|before? (a field id) } — a new field for the deck's cards, last in its field order unless placed (extras are drawn in that order). Checked as \`create: { fields }\` is; never \`required\` (the cards the deck holds do not fill it), never a type computed on write. Later ops of the call see it: add the field, then \`edit_card\` each card to fill it, in one call.
- \`edit_field\` { field (its id), label?, fold?, options? (null clears) } — how a field is named and drawn; its id, type and role stay.

A section is named by its \`fcnode-…\` id, a \`$ref\` of this call, or its title when unique; a card by its \`fccard-…\` id, a \`$ref\`, or its identity (Toki Pona: its text, e.g. "loje"). Read the deck first (\`flashcards_read_deck\`) to see ids. The answer gives each \`$ref\`'s id.`,
  liveDescription: async () => decksHelp(),
  inputSchema: {
    deck: z.string().min(1),
    create: CreateSchema,
    ops: z.array(DeckOpSchema).max(OPS_MAX),
  },
  async handler(input) {
    const out = await writeDeck(input);
    return text(
      formatWriteDeckAnswer(
        out.kind === "refused"
          ? out
          : {
              kind: "written",
              name: out.name,
              deckId: out.deckId,
              changes: deckChanges(out.diff, out.created),
              refs: Object.entries(out.refs),
            },
      ),
    );
  },
});
