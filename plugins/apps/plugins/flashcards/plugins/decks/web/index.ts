import type { PluginDefinition } from "@plugins/framework/plugins/web-sdk/core";
import { IdKinds } from "@plugins/ids/web";
import { cardIdKind, deckIdKind, nodeIdKind } from "../core";
import { Flashcards } from "./slots";

export {
  Flashcards,
  useDeckModel,
  useFieldTypeParts,
  type FieldFaceProps,
  type FieldTypeParts,
} from "./slots";
export {
  CardChip,
  CardExtras,
  CardFace,
  FieldView,
  type CardOf,
} from "./components/card-face";

export default {
  description:
    "Flashcards decks, web half: registers the fcdeck / fcnode / fccard id kinds and owns Flashcards.FieldType — every field type's renderer, dispatched on the type id (with its picker sample, section example and ask rows beside it) — and the one card composition every view draws a card with: CardFace (a face, its attachments above it), CardExtras (the card's extras folded, one fold open at a time, drawn after every face the answer shows), FieldView and CardChip. useDeckModel compiles a deck's fields against the field types here.",
  contributions: [
    IdKinds.Kind({ kind: deckIdKind }),
    IdKinds.Kind({ kind: nodeIdKind }),
    IdKinds.Kind({ kind: cardIdKind }),
  ],
  slots: { fieldType: Flashcards.FieldType },
} satisfies PluginDefinition;
