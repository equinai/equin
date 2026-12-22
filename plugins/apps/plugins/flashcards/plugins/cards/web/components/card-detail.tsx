import type { ReactElement } from "react";
import {
  flashcardsCards,
  type DeckModel,
} from "@plugins/apps/plugins/flashcards/plugins/decks/core";
import {
  CardExtras,
  CardFace,
} from "@plugins/apps/plugins/flashcards/plugins/decks/web";
import {
  ANSWER_NAMES,
  cardState,
  restLabel,
} from "@plugins/apps/plugins/flashcards/plugins/memory/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import type { CardRow } from "../internal/card-rows";

/**
 * A card opened in the list (rows and gallery alike): the rest of the card —
 * each face the row does not already say (its summary fields), with its
 * attachments, then its extras folded — and what is
 * remembered of it in the deck's direction: how many times it was asked,
 * the last answer, and how long it still rests (or that it is ready, or
 * never asked).
 */
export function CardDetail({
  row,
  model,
  nowMs,
}: {
  row: CardRow;
  model: DeckModel;
  nowMs: number;
}): ReactElement {
  const read = useLive(flashcardsCards, { ids: [row.cardId] });
  if (read.status === "loading") return <Loading variant="text" />;
  if (read.status === "error")
    return (
      <ResourceErrorInline
        variant="block"
        subject="this card"
        error={read.error}
        refetch={read.refetch}
      />
    );
  const card = read.data[0];
  if (card === undefined)
    return <Text tone="muted">This card was deleted.</Text>;
  // The row already says the card in words (its summary fields): the open
  // card draws the rest — the glyphs, the answer — else every face.
  const filled = model.fills(card.payload, card.derived);
  const said = new Set(model.fields.summary);
  const all = model.fields.fields.filter(
    (f) => f.role === "face" && filled.has(f.id),
  );
  const rest = all.filter((f) => !said.has(f.id));
  const faces = rest.length > 0 ? rest : all;
  return (
    <Stack gap="md" data-part="fc.card-detail">
      {/* The faces' gap: the step nearest the mock's 30px (D44, dec-1797812371-r0cew3). */}
      <Stack direction="row" gap="2xl" align="center" justify="center" wrap>
        {faces.map((f) => (
          <CardFace
            key={f.id}
            model={model}
            face={f.id}
            card={card}
            size="answer"
          />
        ))}
      </Stack>
      <CardExtras model={model} card={card} />
      <Text tone="muted" variant="caption" data-part="fc.card-memory">
        {memoryLine(row, nowMs)}
      </Text>
    </Stack>
  );
}

/** "Asked 4 times · Last answer Good · Rests 3 days more", or "Not asked yet". */
export function memoryLine(row: CardRow, nowMs: number): string {
  const r = row.record;
  if (r === null) return "Not asked yet";
  const parts = [
    r.asked === 1 ? "Asked once" : `Asked ${r.asked} times`,
    `Last answer ${ANSWER_NAMES[r.lastAnswer]}`,
  ];
  if (cardState(r, nowMs) === "resting")
    parts.push(`Rests ${restLabel(r.dueAt - nowMs)} more`);
  else parts.push("Ready");
  return parts.join(" · ");
}
