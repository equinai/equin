import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { IdKinds } from "@plugins/ids/server";
import {
  answerCardEndpoint,
  finishRoundEndpoint,
  roundIdKind,
  startRoundEndpoint,
} from "../core";
import {
  handleAnswerCard,
  handleFinishRound,
  handleStartRound,
} from "./internal/handlers";
import {
  deckMemoryServed,
  progressServed,
  roundServed,
} from "./internal/resources";

export { loadRoundView } from "./internal/resources";

export {
  _flashcardsAnswers,
  _flashcardsMemory,
  _flashcardsRounds,
} from "./internal/tables";

export default {
  description:
    "Flashcards memory, the record: flashcards_memory (what is known of each card per direction: its FSRS state — stability, difficulty, when it is ready again — its last answer and the round it was last missed in), flashcards_rounds (a round's cards, direction and seed; several may run on a deck at once) and flashcards_answers (append-only); the start / answer / finish endpoints, each one transaction checked against the round's queue replayed from its answers; and the live reads flashcards.round (a round with its answers), flashcards.progress (a deck's section bars in its current direction, and its running round) and flashcards.deck-memory (each card's memory and times asked in the deck's direction — the All cards list's).",
  httpRoutes: {
    [startRoundEndpoint.route]: handleStartRound,
    [answerCardEndpoint.route]: handleAnswerCard,
    [finishRoundEndpoint.route]: handleFinishRound,
  },
  contributions: [
    IdKinds.Kind({ kind: roundIdKind }),
    ...roundServed.declare,
    ...progressServed.declare,
    ...deckMemoryServed.declare,
  ],
} satisfies ServerPluginDefinition;
