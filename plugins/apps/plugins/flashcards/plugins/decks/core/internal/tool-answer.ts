/**
 * The text of the three deck tools' answers (`flashcards_read_deck`,
 * `flashcards_write_deck`, `flashcards_import_deck`), written by the tools and
 * read back by their transcript cards, from this one place so the two cannot
 * drift. A text a reader does not recognise stays text.
 */

/** How many rows of one kind a write added, changed and removed. */
export interface DeckChangeCount {
  added: number;
  changed: number;
  removed: number;
}

/** What a write or an import did to a deck. */
export interface DeckChanges {
  created: boolean;
  renamed: boolean;
  /** The deck's fields (an answer from before fields could change: none). */
  fields: DeckChangeCount;
  sections: DeckChangeCount;
  cards: DeckChangeCount;
  placements: DeckChangeCount;
}

const COUNTED = ["fields", "sections", "cards", "placements"] as const;
const VERBS = ["added", "changed", "removed"] as const;

/** One line saying what a write changed (also the history version's label). */
export function describeDeckChanges(c: DeckChanges): string {
  const parts: string[] = [];
  if (c.created) parts.push("deck created");
  if (c.renamed) parts.push("renamed");
  for (const what of COUNTED)
    for (const verb of VERBS)
      if (c[what][verb] > 0) parts.push(`${c[what][verb]} ${what} ${verb}`);
  return parts.length === 0 ? "nothing changed" : parts.join(", ");
}

/** `describeDeckChanges` read back; null when `text` is not one. */
export function readDeckChanges(text: string): DeckChanges | null {
  const zero = (): DeckChangeCount => ({ added: 0, changed: 0, removed: 0 });
  const c: DeckChanges = {
    created: false,
    renamed: false,
    fields: zero(),
    sections: zero(),
    cards: zero(),
    placements: zero(),
  };
  if (text === "nothing changed") return c;
  for (const part of text.split(", ")) {
    if (part === "deck created") c.created = true;
    else if (part === "renamed") c.renamed = true;
    else {
      const m =
        /^(\d+) (fields|sections|cards|placements) (added|changed|removed)$/.exec(
          part,
        );
      if (!m) return null;
      c[m[2] as (typeof COUNTED)[number]][m[3] as (typeof VERBS)[number]] =
        Number(m[1]);
    }
  }
  return c;
}

/** A refusal: nothing was written; each problem in the tool's words (a problem may run over several lines). */
export interface DeckToolRefusal {
  kind: "refused";
  problems: readonly string[];
}

function formatRefusal(problems: readonly string[]): string {
  return `Refused — nothing was written:\n${problems.map((p) => `- ${p}`).join("\n")}`;
}

function readRefusal(text: string): DeckToolRefusal | null {
  const listed = /^Refused — nothing was written:\n([\s\S]*)$/.exec(text);
  if (listed) {
    const problems: string[] = [];
    for (const line of listed[1]!.split("\n")) {
      if (line.startsWith("- ")) problems.push(line.slice(2));
      else if (problems.length > 0)
        problems[problems.length - 1] += `\n${line}`;
      else problems.push(line);
    }
    return { kind: "refused", problems };
  }
  // Before the answer was typed, the import's file checks read `Refused — <why>`.
  const single = /^Refused — ([\s\S]*)$/.exec(text);
  if (single) return { kind: "refused", problems: [single[1]!] };
  return null;
}

// ─── flashcards_read_deck ────────────────────────────────────────────────

/** One deck as the deck list names it. */
export interface DeckListEntry {
  name: string;
  id: string;
  /** Its faces, by label (an old answer: its card kind). */
  faces: string;
  cards: number;
}

/** One card as a deck read lists it under a section. */
export interface ReadDeckCard {
  id: string;
  /** The kind's one-line summary (the payload's JSON when the kind is unknown here). */
  summary: string;
  generated: boolean;
  /** The titles of the other sections holding the card. */
  alsoIn: readonly string[];
}

/** One section of a deck read, in tree order (`depth` 0 at the read's roots). */
export interface ReadDeckSection {
  depth: number;
  id: string;
  title: string;
  /** The cards placed directly in it. */
  cardCount: number;
  example: string | null;
  notes: string | null;
  /** Its cards, in order — empty when the read counts only. */
  cards: readonly ReadDeckCard[];
}

export type ReadDeckAnswer =
  /** Every deck, by name (none: the list is empty). */
  | { kind: "decks"; decks: readonly DeckListEntry[] }
  /** One deck's tree, or one section's subtree. */
  | {
      kind: "deck";
      name: string;
      id: string;
      /** The deck's faces, by label (`English, sitelen pona, …`); an old answer's card kind. */
      faces: string;
      cards: number;
      sections: number;
      /** The deck's payload in words — its lines verbatim; null in an old answer whose card kind was not there. */
      payloadHelp: string | null;
      /** Past the listing limit: how many cards the read covers, counted per section only. */
      countedOnly: number | null;
      tree: readonly ReadDeckSection[];
    }
  | { kind: "no-deck"; deck: string }
  | { kind: "no-section"; deck: string; section: string }
  /** The call was wrong (a `node` without a `deck`). */
  | { kind: "refused"; message: string };

export type ReadReadDeckAnswer =
  ReadDeckAnswer | { kind: "text"; text: string };

/** A value on one line: a read's lines never break inside one. */
const oneLine = (s: string) => s.replace(/\n/g, " / ");

export function formatReadDeckAnswer(answer: ReadDeckAnswer): string {
  switch (answer.kind) {
    case "decks":
      if (answer.decks.length === 0)
        return 'No decks yet. Create one with `flashcards_write_deck({ deck: "<name>", create: { template } or { fields }, ops })`.';
      return [
        `${answer.decks.length} decks:`,
        ...answer.decks.map(
          (d) => `- "${d.name}" ${d.id} — ${d.faces}, ${d.cards} cards`,
        ),
      ].join("\n");
    case "no-deck":
      return `No deck "${answer.deck}". Call without \`deck\` to list them.`;
    case "no-section":
      return `No section "${answer.section}" in "${answer.deck}".`;
    case "refused":
      return `Refused: ${answer.message}`;
    case "deck": {
      const lines = [
        `Deck "${answer.name}" ${answer.id} — faces \`${answer.faces}\`, ${answer.cards} cards, ${answer.sections} sections.`,
        answer.payloadHelp === null
          ? "(A field type of this deck is not here: payloads shown raw.)"
          : `Payload: ${oneLine(answer.payloadHelp)}`,
      ];
      if (answer.countedOnly !== null)
        lines.push(
          `${answer.countedOnly} cards here: listed per section only; read one section (\`node\`) to see its cards.`,
        );
      lines.push("");
      for (const s of answer.tree) {
        const pad = "  ".repeat(s.depth);
        lines.push(
          `${pad}- ${s.id} "${oneLine(s.title)}" (${s.cardCount} cards)`,
        );
        if (s.example !== null)
          lines.push(`${pad}  example: ${oneLine(s.example)}`);
        if (s.notes !== null) lines.push(`${pad}  notes: ${oneLine(s.notes)}`);
        for (const c of s.cards)
          lines.push(
            `${pad}  · ${c.id} ${oneLine(c.summary)}${c.generated ? " [generated]" : ""}${c.alsoIn.length > 0 ? ` (also in ${c.alsoIn.map((t) => `"${oneLine(t)}"`).join(", ")})` : ""}`,
          );
      }
      if (answer.tree.length === 0) lines.push("(no sections yet)");
      return lines.join("\n");
    }
  }
}

const DECK_HEADER =
  /^Deck "(.*)" (\S+) — (?:kind|faces) `([^`]*)`, (\d+) cards, (\d+) sections\.$/;
const SECTION_LINE = /^((?: {2})*)- (\S+) "(.*)" \((\d+) cards\)$/;
const CARD_LINE =
  /^ *· (\S+) (.*?)( \[generated\])?(?: \(also in ((?:"[^"]*"(?:, )?)+)\))?$/;
const COUNTED_LINE = /^(\d+) cards here: listed per section only;/;

export function readReadDeckAnswer(text: string): ReadReadDeckAnswer {
  if (text.startsWith("No decks yet.")) return { kind: "decks", decks: [] };
  const list = /^(\d+) decks:\n/.exec(text);
  if (list) {
    const decks: DeckListEntry[] = [];
    for (const line of text.split("\n").slice(1)) {
      const m = /^- "(.*)" (\S+) — (.*), (\d+) cards$/.exec(line);
      if (!m) return { kind: "text", text };
      decks.push({ name: m[1]!, id: m[2]!, faces: m[3]!, cards: Number(m[4]) });
    }
    return { kind: "decks", decks };
  }
  const noDeck = /^No deck "(.*)"\./.exec(text);
  if (noDeck) return { kind: "no-deck", deck: noDeck[1]! };
  const noSection = /^No section "(.*)" in "(.*)"\.$/.exec(text);
  if (noSection)
    return { kind: "no-section", section: noSection[1]!, deck: noSection[2]! };
  // Before the answer was typed this refusal read `` `node` needs a `deck`. ``.
  if (text === "`node` needs a `deck`.")
    return { kind: "refused", message: "`node` needs a `deck`." };
  const refused = /^Refused: ([\s\S]*)$/.exec(text);
  if (refused) return { kind: "refused", message: refused[1]! };

  const blank = text.indexOf("\n\n");
  if (blank < 0) return { kind: "text", text };
  const head = text.slice(0, blank).split("\n");
  const header = DECK_HEADER.exec(head[0]!);
  if (!header) return { kind: "text", text };
  const faces = header[3]!;
  let countedOnly: number | null = null;
  const helpLines: string[] = [];
  for (const line of head.slice(1)) {
    const counted = COUNTED_LINE.exec(line);
    if (counted) countedOnly = Number(counted[1]);
    else helpLines.push(line);
  }
  const unknownKind =
    helpLines.join("\n") ===
    "(A field type of this deck is not here: payloads shown raw.)";

  const tree: ReadDeckSection[] = [];
  const body = text.slice(blank + 2);
  if (body !== "(no sections yet)")
    for (const line of body.split("\n")) {
      const section = SECTION_LINE.exec(line);
      if (section) {
        tree.push({
          depth: section[1]!.length / 2,
          id: section[2]!,
          title: section[3]!,
          cardCount: Number(section[4]),
          example: null,
          notes: null,
          cards: [],
        });
        continue;
      }
      const at = tree.at(-1);
      if (at === undefined) return { kind: "text", text };
      const field = /^ *(example|notes): (.*)$/.exec(line);
      if (field) {
        tree[tree.length - 1] = { ...at, [field[1]!]: field[2]! };
        continue;
      }
      const card = CARD_LINE.exec(line);
      if (!card) return { kind: "text", text };
      tree[tree.length - 1] = {
        ...at,
        cards: [
          ...at.cards,
          {
            id: card[1]!,
            summary: card[2]!,
            generated: card[3] !== undefined,
            alsoIn:
              card[4] === undefined
                ? []
                : [...card[4].matchAll(/"([^"]*)"/g)].map((m) => m[1]!),
          },
        ],
      };
    }
  return {
    kind: "deck",
    name: header[1]!,
    id: header[2]!,
    faces,
    cards: Number(header[4]),
    sections: Number(header[5]),
    payloadHelp: unknownKind
      ? null
      : helpLines.join("\n").replace(/^Payload: /, ""),
    countedOnly,
    tree,
  };
}

// ─── flashcards_write_deck ───────────────────────────────────────────────

export type WriteDeckAnswer =
  | {
      kind: "written";
      name: string;
      deckId: string;
      changes: DeckChanges;
      /** Each `$ref` of the call and the id it got. */
      refs: readonly (readonly [string, string])[];
    }
  | DeckToolRefusal;

export type ReadWriteDeckAnswer =
  WriteDeckAnswer | { kind: "text"; text: string };

const WRITTEN = /^Deck "(.*)" (\S+): (.*?)\.(?=\n|$| It now holds)/;

export function formatWriteDeckAnswer(answer: WriteDeckAnswer): string {
  if (answer.kind === "refused") return formatRefusal(answer.problems);
  return [
    `Deck "${answer.name}" ${answer.deckId}: ${describeDeckChanges(answer.changes)}.`,
    ...(answer.refs.length > 0
      ? ["Refs:", ...answer.refs.map(([k, v]) => `- ${k} → ${v}`)]
      : []),
  ].join("\n");
}

export function readWriteDeckAnswer(text: string): ReadWriteDeckAnswer {
  const refused = readRefusal(text);
  if (refused) return refused;
  const m = WRITTEN.exec(text);
  const changes = m ? readDeckChanges(m[3]!) : null;
  if (!m || changes === null) return { kind: "text", text };
  const refs: [string, string][] = [];
  for (const line of text.split("\n").slice(1)) {
    if (line === "Refs:") continue;
    const ref = /^- (\S+) → (\S+)$/.exec(line);
    if (!ref) return { kind: "text", text };
    refs.push([ref[1]!, ref[2]!]);
  }
  return { kind: "written", name: m[1]!, deckId: m[2]!, changes, refs };
}

// ─── flashcards_import_deck ──────────────────────────────────────────────

export type ImportDeckAnswer =
  | {
      kind: "imported";
      name: string;
      deckId: string;
      changes: DeckChanges;
      /** What the deck holds now. */
      sections: number;
      cards: number;
      /** Cards that were in the deck before and kept their progress. */
      kept: number;
    }
  | DeckToolRefusal;

export type ReadImportDeckAnswer =
  ImportDeckAnswer | { kind: "text"; text: string };

export function formatImportDeckAnswer(answer: ImportDeckAnswer): string {
  if (answer.kind === "refused") return formatRefusal(answer.problems);
  return `Deck "${answer.name}" ${answer.deckId}: ${describeDeckChanges(answer.changes)}. It now holds ${answer.sections} sections and ${answer.cards} cards; ${answer.kept} of them were in the deck before and kept their progress.`;
}

export function readImportDeckAnswer(text: string): ReadImportDeckAnswer {
  const refused = readRefusal(text);
  if (refused) return refused;
  const m = WRITTEN.exec(text);
  const changes = m ? readDeckChanges(m[3]!) : null;
  const holds =
    / It now holds (\d+) sections and (\d+) cards; (\d+) of them were in the deck before/.exec(
      text,
    );
  if (!m || changes === null || !holds) return { kind: "text", text };
  return {
    kind: "imported",
    name: m[1]!,
    deckId: m[2]!,
    changes,
    sections: Number(holds[1]),
    cards: Number(holds[2]),
    kept: Number(holds[3]),
  };
}
