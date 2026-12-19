import { z } from "zod";
import type { ToolViewProps } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/core";
import { ToolCallCard } from "@plugins/conversations/plugins/conversation-view/plugins/jsonl-viewer/plugins/tool-call/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Row } from "@plugins/primitives/plugins/css/plugins/row/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import {
  readImportDeckAnswer,
  readReadDeckAnswer,
  readWriteDeckAnswer,
  type DeckChanges,
  type ReadDeckSection,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";

/** px of indentation per section level. */
const INDENT = 16;

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** The tool's refusal or error, in its own words. */
function Problems({ problems }: { problems: readonly string[] }) {
  return (
    <Stack gap="xs">
      {problems.map((p, i) => (
        <Text
          key={i}
          as="p"
          variant="caption"
          className="text-destructive whitespace-pre-wrap"
        >
          {p}
        </Text>
      ))}
    </Stack>
  );
}

/** An answer this build cannot read — or the error the call failed with: the tool's text as it is. */
function TextAnswer({ text, failed }: { text: string; failed?: boolean }) {
  if (failed) return <Problems problems={[text]} />;
  return (
    <Text as="p" variant="caption" tone="muted" className="whitespace-pre-wrap">
      {text}
    </Text>
  );
}

/**
 * What a write did to the cards, short enough for the row ("new deck, 2 cards
 * added"); the sections and placements it touched are inside (ChangeLines).
 */
function cardChanges(c: DeckChanges): string {
  const parts: string[] = [];
  if (c.created) parts.push("new deck");
  const cards = [
    c.cards.added > 0 && `${c.cards.added} added`,
    c.cards.changed > 0 && `${c.cards.changed} edited`,
    c.cards.removed > 0 && `${c.cards.removed} removed`,
  ].filter((p): p is string => p !== false);
  const touched = (x: DeckChanges["cards"]) =>
    x.added + x.changed + x.removed > 0;
  if (cards.length > 0) parts.push(`cards ${cards.join(", ")}`);
  else if (touched(c.placements)) parts.push("cards placed");
  else if (touched(c.sections)) parts.push("sections changed");
  if (touched(c.fields) && !c.created) parts.push("fields changed");
  if (c.renamed && !c.created) parts.push("renamed");
  return parts.length === 0 ? "nothing changed" : parts.join(", ");
}

/** What a write did, one line per kind of row it touched. */
function ChangeLines({ changes }: { changes: DeckChanges }) {
  const lines: string[] = [];
  if (changes.created) lines.push("Deck created");
  if (changes.renamed) lines.push("Deck renamed");
  const say = (what: string, c: DeckChanges["cards"], changed = "changed") => {
    const parts = [
      c.added > 0 && `${c.added} added`,
      c.changed > 0 && `${c.changed} ${changed}`,
      c.removed > 0 && `${c.removed} removed`,
    ].filter((p): p is string => p !== false);
    if (parts.length > 0) lines.push(`${what}: ${parts.join(", ")}`);
  };
  say("Fields", changes.fields);
  say("Cards", changes.cards, "edited");
  say("Sections", changes.sections);
  say("Placements", changes.placements);
  if (lines.length === 0) lines.push("Nothing changed");
  return (
    <Stack gap="xs">
      {lines.map((l) => (
        <Text key={l} as="p" variant="caption">
          {l}
        </Text>
      ))}
    </Stack>
  );
}

// ─── flashcards_read_deck ────────────────────────────────────────────────

/** `flashcards_read_deck`'s input, as its card draws it. */
export const ReadDeckInputSchema = z.looseObject({
  deck: z.string().optional(),
  node: z.string().optional(),
});
export type ReadDeckInput = z.infer<typeof ReadDeckInputSchema>;

function SectionRows({ section }: { section: ReadDeckSection }) {
  return (
    <>
      <Row size="sm" indent={section.depth * INDENT} title={section.id}>
        <Fill as="span" className="truncate font-medium">
          {section.title}
        </Fill>
        <Text variant="caption" tone="muted" className={rigidClass()}>
          {plural(section.cardCount, "card")}
        </Text>
      </Row>
      {section.example !== null && (
        <Row size="sm" indent={(section.depth + 1) * INDENT}>
          <Fill as="span" className="truncate text-muted-foreground">
            Example: {section.example}
          </Fill>
        </Row>
      )}
      {section.notes !== null && (
        <Row size="sm" indent={(section.depth + 1) * INDENT}>
          <Fill as="span" className="truncate text-muted-foreground">
            Notes: {section.notes}
          </Fill>
        </Row>
      )}
      {/* eslint-disable-next-line data-view/no-adhoc-row-list -- a section's cards as the tool's answer text listed them, not a live record set */}
      {section.cards.map((c) => (
        <Row
          key={c.id}
          size="sm"
          indent={(section.depth + 1) * INDENT}
          title={c.id}
        >
          <Fill as="span" className="truncate">
            {c.summary}
          </Fill>
          {c.generated && (
            <Badge variant="muted" className={rigidClass()}>
              generated
            </Badge>
          )}
          {c.alsoIn.length > 0 && (
            <Text
              variant="caption"
              tone="muted"
              className={rigidClass()}
              title={c.alsoIn.join(", ")}
            >
              also in {plural(c.alsoIn.length, "section")}
            </Text>
          )}
        </Row>
      ))}
    </>
  );
}

export function ReadDeckView({ event, input }: ToolViewProps<ReadDeckInput>) {
  const answer = event.result ? readReadDeckAnswer(event.result.content) : null;
  const where =
    input.node === undefined ? undefined : `section "${input.node}"`;
  if (answer?.kind === "decks")
    return (
      <ToolCallCard
        event={event}
        summary="Decks"
        note={`· ${plural(answer.decks.length, "deck")}`}
      >
        {answer.decks.length === 0 ? (
          <Text as="p" variant="caption" tone="muted">
            No decks yet.
          </Text>
        ) : (
          <Stack gap="none">
            {/* eslint-disable-next-line data-view/no-adhoc-row-list -- the decks as the tool's answer text listed them, not a live record set */}
            {answer.decks.map((d) => (
              <Row key={d.id} size="sm" title={d.id}>
                <Fill as="span" className="truncate">
                  {d.name}
                </Fill>
                <Badge variant="muted" className={rigidClass()}>
                  {d.faces}
                </Badge>
                <Text variant="caption" tone="muted" className={rigidClass()}>
                  {plural(d.cards, "card")}
                </Text>
              </Row>
            ))}
          </Stack>
        )}
      </ToolCallCard>
    );
  if (answer?.kind === "deck")
    return (
      <ToolCallCard
        event={event}
        summary={
          where === undefined ? answer.name : `${answer.name} · ${where}`
        }
        note={`· ${plural(answer.cards, "card")}, ${plural(answer.sections, "section")}`}
      >
        <Stack gap="none">
          {answer.countedOnly !== null && (
            <Text as="p" variant="caption" tone="muted">
              {answer.countedOnly} cards read: counted per section, not listed.
            </Text>
          )}
          {answer.payloadHelp === null && (
            <Text as="p" variant="caption" tone="muted">
              A field type of this deck is not here: cards shown raw.
            </Text>
          )}
          {answer.tree.length === 0 ? (
            <Text as="p" variant="caption" tone="muted">
              No sections yet.
            </Text>
          ) : (
            answer.tree.map((s) => <SectionRows key={s.id} section={s} />)
          )}
        </Stack>
      </ToolCallCard>
    );
  const missing =
    answer?.kind === "no-deck"
      ? `No deck "${answer.deck}".`
      : answer?.kind === "no-section"
        ? `No section "${answer.section}" in "${answer.deck}".`
        : answer?.kind === "refused"
          ? answer.message
          : null;
  return (
    <ToolCallCard
      event={event}
      summary={
        input.deck === undefined
          ? "Decks"
          : where === undefined
            ? input.deck
            : `${input.deck} · ${where}`
      }
      note={
        answer?.kind === "no-deck"
          ? "· no such deck"
          : answer?.kind === "no-section"
            ? "· no such section"
            : answer?.kind === "refused"
              ? "· refused"
              : undefined
      }
      isError={missing !== null || undefined}
      defaultOpen={missing !== null || event.result?.isError === true}
    >
      {missing !== null && <Problems problems={[missing]} />}
      {answer?.kind === "text" && (
        <TextAnswer text={answer.text} failed={event.result?.isError} />
      )}
    </ToolCallCard>
  );
}

// ─── flashcards_write_deck ───────────────────────────────────────────────

const OpSchema = z.looseObject({ op: z.string() });

/** A tool call's `create`, as its card draws it (an older call's `kind` too). */
const CreateInputSchema = z.looseObject({
  template: z.string().optional(),
  fields: z.looseObject({ fields: z.array(z.unknown()) }).optional(),
  kind: z.string().optional(),
});

/** What a call's `create` makes, in words. */
function createWords(create: z.infer<typeof CreateInputSchema>): string {
  if (create.template !== undefined)
    return `Creates a ${create.template} deck.`;
  if (create.fields !== undefined)
    return `Creates a deck of ${plural(create.fields.fields.length, "field")}.`;
  if (create.kind !== undefined) return `Creates a ${create.kind} deck.`;
  return "Creates the deck.";
}
type OpInput = z.infer<typeof OpSchema>;

/** `flashcards_write_deck`'s input, as its card draws it. */
export const WriteDeckInputSchema = z.looseObject({
  deck: z.string(),
  create: CreateInputSchema.optional(),
  ops: z.array(OpSchema),
});
export type WriteDeckInput = z.infer<typeof WriteDeckInputSchema>;

/** The op's target in a few words: what it names first. */
function opTarget(op: OpInput): string {
  for (const key of ["title", "name", "card", "node", "field"] as const) {
    const v = op[key];
    if (typeof v === "string") return v;
  }
  // `add_field` names its field as a whole (`{ id, label, … }`).
  const field = op["field"];
  if (typeof field === "object" && field !== null && "id" in field) {
    const id = field.id;
    if (typeof id === "string") return id;
  }
  const payload = op["payload"];
  if (typeof payload === "object" && payload !== null) {
    const first = Object.values(payload).find((v) => typeof v === "string");
    if (typeof first === "string") return first;
  }
  return "";
}

export function WriteDeckView({ event, input }: ToolViewProps<WriteDeckInput>) {
  const answer = event.result
    ? readWriteDeckAnswer(event.result.content)
    : null;
  const written = answer?.kind === "written" ? answer : null;
  const refused = answer?.kind === "refused" ? answer : null;
  return (
    <ToolCallCard
      event={event}
      summary={written?.name ?? input.deck}
      note={
        written !== null
          ? `· ${cardChanges(written.changes)}`
          : refused !== null
            ? "· refused, nothing written"
            : `· ${plural(input.ops.length, "op")}`
      }
      isError={refused !== null || undefined}
      defaultOpen={refused !== null || event.result?.isError === true}
    >
      <Stack gap="sm">
        {refused !== null && <Problems problems={refused.problems} />}
        {written !== null && <ChangeLines changes={written.changes} />}
        {input.create !== undefined && (
          <Text as="p" variant="caption" tone="muted">
            {createWords(input.create)}
          </Text>
        )}
        {input.ops.length > 0 && (
          <Stack gap="none">
            {/* eslint-disable-next-line data-view/no-adhoc-row-list -- the ops the call sent (its input), not a record set */}
            {input.ops.map((op, i) => (
              <Row key={i} size="sm">
                <Text
                  variant="caption"
                  tone="muted"
                  className={`${rigidClass()} tabular-nums`}
                >
                  {i}
                </Text>
                <Badge variant="muted" className={rigidClass()}>
                  {op.op}
                </Badge>
                <Fill as="span" className="truncate">
                  {opTarget(op)}
                </Fill>
              </Row>
            ))}
          </Stack>
        )}
        {written !== null && written.refs.length > 0 && (
          <Stack gap="none">
            {/* eslint-disable-next-line data-view/no-adhoc-row-list -- the ids the answer gave the call's $refs, not a record set */}
            {written.refs.map(([ref, id]) => (
              <Row key={ref} size="sm">
                <Text variant="caption" className={rigidClass()}>
                  {ref}
                </Text>
                <Fill as="span" className="truncate text-muted-foreground">
                  → {id}
                </Fill>
              </Row>
            ))}
          </Stack>
        )}
        {answer?.kind === "text" && (
          <TextAnswer text={answer.text} failed={event.result?.isError} />
        )}
      </Stack>
    </ToolCallCard>
  );
}

// ─── flashcards_import_deck ──────────────────────────────────────────────

/** `flashcards_import_deck`'s input, as its card draws it. */
export const ImportDeckInputSchema = z.looseObject({
  deck: z.string(),
  create: CreateInputSchema.optional(),
  file: z.string(),
  removeCards: z.number().optional(),
});
export type ImportDeckInput = z.infer<typeof ImportDeckInputSchema>;

export function ImportDeckView({
  event,
  input,
}: ToolViewProps<ImportDeckInput>) {
  const answer = event.result
    ? readImportDeckAnswer(event.result.content)
    : null;
  const imported = answer?.kind === "imported" ? answer : null;
  const refused = answer?.kind === "refused" ? answer : null;
  return (
    <ToolCallCard
      event={event}
      summary={imported?.name ?? input.deck}
      note={
        imported !== null
          ? `· ${cardChanges(imported.changes)} · ${plural(imported.cards, "card")} now`
          : refused !== null
            ? "· refused, nothing written"
            : undefined
      }
      isError={refused !== null || undefined}
      defaultOpen={refused !== null || event.result?.isError === true}
    >
      <Stack gap="sm">
        {refused !== null && <Problems problems={refused.problems} />}
        <Text
          as="p"
          variant="caption"
          tone="muted"
          className="font-mono break-all"
        >
          {input.file}
        </Text>
        {imported !== null && (
          <>
            <Text as="p" variant="caption">
              The deck holds {plural(imported.sections, "section")} and{" "}
              {plural(imported.cards, "card")}; {imported.kept} of them were in
              it before and kept their progress.
            </Text>
            <ChangeLines changes={imported.changes} />
          </>
        )}
        {(input.create !== undefined || input.removeCards !== undefined) && (
          <Text as="p" variant="caption" tone="muted">
            {[
              input.create !== undefined && createWords(input.create),
              input.removeCards !== undefined &&
                `Allowed to remove ${plural(input.removeCards, "card")}.`,
            ]
              .filter(Boolean)
              .join(" ")}
          </Text>
        )}
        {answer?.kind === "text" && (
          <TextAnswer text={answer.text} failed={event.result?.isError} />
        )}
      </Stack>
    </ToolCallCard>
  );
}
