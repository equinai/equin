import { isAbsolute } from "node:path";
import { z } from "zod";
import { Mcp } from "@plugins/infra/plugins/mcp/server";
import { readFile, stat } from "@plugins/packages/plugins/timed-fs/core";
import {
  DeckDocumentSchema,
  formatImportDeckAnswer,
  type DeckDocument,
  type DeckFields,
} from "../../core";
import {
  CreateSchema,
  deckChanges,
  importDeck,
  sourceFormatOf,
  sourceFormats,
} from "../../server";

/** The largest deck document read (a 3,000-card deck with 240 figures is ~5 MB). */
const DOCUMENT_BYTES_MAX = 16 * 1024 * 1024;

/**
 * How deep a document may nest, objects and arrays counted: far past any real
 * section tree, and well short of what the recursive schema check can walk.
 */
const DOCUMENT_NESTING_MAX = 64;

/** How deep `value` nests (0 for a scalar), walked without recursion. */
function nesting(value: unknown): number {
  let deepest = 0;
  const stack: [unknown, number][] = [[value, 0]];
  while (stack.length > 0) {
    const [v, d] = stack.pop()!;
    if (typeof v !== "object" || v === null) continue;
    deepest = Math.max(deepest, d + 1);
    if (deepest > DOCUMENT_NESTING_MAX) return deepest;
    for (const child of Object.values(v)) stack.push([child, d + 1]);
  }
  return deepest;
}

/** At most this many schema problems are named. */
const ISSUES_SHOWN = 20;

type Read =
  | { ok: true; document: DeckDocument; fields?: DeckFields }
  | { ok: false; problems: readonly string[] };

/**
 * The deck document a parsed file is: converted by the source format its
 * `"format"` field names, else read as a deck document itself.
 */
function readDocument(json: unknown): Read {
  const format =
    typeof json === "object" && json !== null && "format" in json
      ? json.format
      : undefined;
  if (format !== undefined) {
    const known = sourceFormats().map((f) => f.id);
    const source = typeof format === "string" ? sourceFormatOf(format) : null;
    if (source === null)
      return {
        ok: false,
        problems: [
          `the file's format ${JSON.stringify(format)} is none the app reads (${known.join(", ") || "none here"}); a deck document has no \`format\` field`,
        ],
      };
    const converted = source.toDocument(json);
    if (!converted.ok)
      return {
        ok: false,
        problems: converted.problems.map((p) => `${source.id}: ${p}`),
      };
    const doc = DeckDocumentSchema.safeParse(converted.document);
    if (!doc.success)
      throw new Error(
        `flashcards: source format ${source.id} made no deck document: ${doc.error.message}`,
      );
    return { ok: true, document: doc.data, fields: source.fields };
  }
  const doc = DeckDocumentSchema.safeParse(json);
  if (!doc.success)
    return {
      ok: false,
      problems: [
        "not a deck document:",
        ...doc.error.issues
          .slice(0, ISSUES_SHOWN)
          .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
      ],
    };
  return { ok: true, document: doc.data };
}

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

/** The tool's refusal: nothing was written, each problem in words. */
const refuse = (...problems: string[]) =>
  text(formatImportDeckAnswer({ kind: "refused", problems }));

/**
 * `flashcards_import_deck`: a whole deck from a JSON file on this computer —
 * the path for a deck too large to write through `flashcards_write_deck`'s
 * ops. Desktop-only: it reads the agent's file; the deck is written on the
 * instance the call reaches, like every deck tool.
 */
export const importDeckTool = Mcp.tool({
  name: "flashcards_import_deck",
  description: `Make a Flashcards deck exactly the content of a file on this computer, in ONE transaction and one history version (restorable). For a whole deck or a big change: thousands of cards go through one call, never through \`flashcards_write_deck\` ops.

The file (\`file\`: an absolute path) is either a deck document or a file in a source format the app reads (below), named by its top-level \`"format"\` field — import such a file AS IS: never convert it yourself. A deck document is \`{ "sections": [Section, …] }\`, Section = \`{ "title", "example"?, "notes"?, "sections"?: [Section, …], "cards"?: [payload, …] }\` — the section tree in order, each section's cards as payloads of the deck (\`{ fieldId: value }\`: \`flashcards_read_deck\` says a deck's payload; \`flashcards_write_deck\` lists the templates and field types). A card in two sections is written in both, with the same payload.

Importing again keeps progress: a section is matched by its title path (sibling titles must differ), a card by its deck's identity fields (a question & answer card: its \`key\`, else its question) — a matched card keeps its id and the user's memory of it, its payload replaced. Whatever the file no longer holds is removed — and a removed card's memory is deleted with it, which restoring the deck's history does NOT bring back (the card returns, unlearned). So an import removes cards only when \`removeCards\` is exactly how many it removes: without it, an import that would remove any is refused, naming the count and the cards. Pass \`removeCards\` only when the user's file really dropped those cards (an empty or cut-short file removes everything it lost). The answer counts what was added, changed, removed and kept. Any refused payload refuses the whole import, naming the section and card: then nothing is written — a payload naming a field the deck does not have included (an import never changes a deck's fields: add the field first with \`flashcards_write_deck\`'s \`add_field\`). \`create\` creates the deck \`deck\` names: \`{ template }\` or \`{ fields }\` — or \`{}\` for a source-format file, whose format gives the fields.`,
  liveDescription: async () => {
    const formats = sourceFormats();
    if (formats.length === 0) return "Source formats here: none.";
    return [
      "Source formats here (the file's `format` field):",
      ...formats.map(
        (f) =>
          `- \`${f.id}\` (faces: ${f.fields.fields
            .filter((x) => x.role === "face")
            .map((x) => x.label)
            .join(", ")}): ${f.label}`,
      ),
    ].join("\n");
  },
  inputSchema: {
    deck: z.string().min(1),
    create: CreateSchema,
    file: z
      .string()
      .min(1)
      .describe(
        "Absolute path of the file (JSON): a deck document, or a file in a source format.",
      ),
    removeCards: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        "Exactly how many of the deck's cards this import removes, with their memory. Leave out unless a refusal named that count and the removal is meant.",
      ),
  },
  async handler(input) {
    if (!isAbsolute(input.file))
      return refuse(`\`file\` must be an absolute path (got ${input.file})`);
    const size = (await stat(input.file)).size;
    if (size > DOCUMENT_BYTES_MAX)
      return refuse(
        `${input.file} is ${size} bytes; a deck document is at most ${DOCUMENT_BYTES_MAX}`,
      );
    const raw = new TextDecoder().decode(await readFile(input.file));
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch (err) {
      if (err instanceof SyntaxError)
        return refuse(`${input.file} is not JSON: ${err.message}`);
      throw err;
    }
    const depth = nesting(json);
    if (depth > DOCUMENT_NESTING_MAX)
      return refuse(
        `${input.file} nests ${depth} levels deep; a deck document nests at most ${DOCUMENT_NESTING_MAX} (sections inside sections, then a card's own fields)`,
      );
    const read = readDocument(json);
    if (!read.ok) return refuse(...read.problems);
    const out = await importDeck({
      deck: input.deck,
      ...(input.create === undefined ? {} : { create: input.create }),
      document: read.document,
      ...(read.fields === undefined ? {} : { formatFields: read.fields }),
      removeCards: input.removeCards ?? 0,
      by: "flashcards_import_deck",
    });
    if (out.kind === "refused") return refuse(...out.problems);
    return text(
      formatImportDeckAnswer({
        kind: "imported",
        name: out.name,
        deckId: out.deckId,
        changes: deckChanges(out.diff, out.created),
        sections: out.sections,
        cards: out.cards,
        kept: out.kept,
      }),
    );
  },
});
