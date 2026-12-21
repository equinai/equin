# memory

What the user knows of each card, the rounds they play and every answer.
The rules are the plan's "Scheduler" section
(`research/2026-12-11-apps-flashcards.md`), agreed with the user: no due
counts, no streaks, no timers anywhere.

## Scheduler (core, pure, tested)

FSRS (FSRS-7 through `ts-fsrs`, fractional days, target recall
`TARGET_RETENTION` 0.9): each card keeps its own stability and difficulty, so
a card that was hard to learn comes back sooner and its rests grow slower.
Plan: `research/2026-12-11-apps-flashcards-fsrs.md`.

- Three answers are offered (`OFFERED_ANSWERS`): Again (`wrong`, FSRS Again),
  Shaky (`shaky`, Hard: right but not sure) and Good (`right`, Good). Not
  soon (`far`) is no longer offered; logged ones rate as Good.
- Only a card's **rating answer** moves its memory: its first answer in a
  round, or a change of that answer (`RoundState.ratedBy`). The answers after
  a miss only drive the in-round queue.
- `rate(prev, answer, at)` — the FSRS state after one rating (never before
  the card's last review). `nextMemory(prev, { answer, at })` — the
  memory after a rating answer: FSRS state, last answer and when.
- `restAfter(memory, answer, rates, now)` — how long the card will rest
  after an answer (null for Again: it stays in the round), so the answer
  buttons say what each does; `restLabel(ms)` says it in words ("12 hours",
  "3 days", "2 months").
- `isReady` (its rest is over), `recallNow` (FSRS's chance of recalling it
  now), `isKnown` (its last rating was Shaky or Good).
- `roundState(round, answers, exists)` — the in-round queue, derived from
  the round's items, seed and logged answers only, so a reload resumes
  exactly. A wrong answer at `seq` puts the card back `reaskGap(seed, seq)`
  (2 to 4) cards later, at the end when fewer are left; Shaky and Good clear
  it. A card deleted while
  the round runs is skipped where it would be asked; its past answers still
  replay, so the others do not move. The server checks every answer against
  it; a surface may run it on its own answer before the push lands.
  `cleared` lists the cards cleared (shaky / right / not soon) in order — the
  progress segments. A logged answer with `amends` changes a cleared card's
  answer (it names its seq in `cleared`) instead of answering the head:
  shaky ↔ right ↔ not soon keeps its place, wrong takes it out and sends it back
  `reaskGap(seed, seq)` cards later, missed.
- `deckOrder(nodes, placements, picked)` — the picked sections' cards (a
  picked section counts with everything under it), depth first by rank, each
  card once. `buildRound({ mode, size, cards, memory, now, seed })`: decided
  afresh from the memory alone, never from the round before (a round stopped
  partway leaves only its answers). In every mode the cards last rated Again,
  rested or not (a card missed in a round, even one cleared later in it, is
  in the next round; the finish screen promises it); then New = never
  answered in this direction, drawn at random by the round's seed from every
  picked section (so a round is not always the first section's next cards;
  the drawn items are stored, so a reload resumes); Rehearse = ready (rest
  over), the lowest recall now first; Mix = ready, then new. That decides
  which cards; the seed then shuffles their order, so a round stopped partway
  does not open the next one on the same cards in the same order (cards
  learnt together share a memory, so recall alone ranks them in the order
  they were last asked).
- `sectionProgress` — a section's bar: the distinct cards in and under it
  known (`isKnown`) in the deck's current direction.

Directions (`directionKey`, `directionProblem`) are the decks plugin's, as
the direction is a deck setting.

## Tables

- `flashcards_memory` — (card, direction) → its FSRS state (`fsrs`
  jsonb: stability, difficulty, when it is ready again), last answer, when. Started fresh when FSRS came (the old
  step ladder was dropped). Cascades with its card and deck.
- `flashcards_rounds` — deck, mode, direction (faces and key), seed, items,
  started, finished. Several may run on a deck at once: starting one never
  ends another (a round ends when its queue empties or it is stopped).
- `flashcards_answers` — (round, seq) → card, direction, answer, amends (the
  seq it changes, or null), before (the card's memory before it — a change
  copies the one of the answer it replaces; null on rows logged before FSRS,
  which cannot be changed), at. Append-only — a change is a
  later row, never an update; no FK to the card (see `roundState`).

## Reads (live) and writes

- `useLive(flashcardsRound, { roundId })` — `{ kind: "found", view }` (the
  round, its answers, its cards gone from the deck and each card's memory in
  its direction; derive the queue with `roundState`) or
  `{ kind: "no-such-round" }`: the id comes from a URL (a stale link, a
  deleted round), so a miss is an answer the round pane's guard draws as Not
  Found, never a loader crash. `loadRoundView` (server barrel) is for a
  caller already holding the round (its row locked, or just started) and
  throws on a miss.
- `useLive(flashcardsProgress, { deckId })` — the deck's direction, every
  section's `{ known, total }`, the deck's, the picked sections' cards never
  seen and known (the finish screen's mode choices), and its running round
  to resume. Like every deck-keyed value (`flashcards.deck-memory` too) it
  answers decks' `DeckRead`: `{ kind: "found", value }` or
  `{ kind: "no-such-deck" }`, read through decks' `readDeck`.
- `startRoundEndpoint` `POST /api/flashcards/decks/:deckId/rounds { mode, size }`
  → `started { roundId }` | `nothing-to-ask`. Finishes the deck's running
  round; records `size` as the deck's round size (the mode is not kept).
- `answerCardEndpoint` `POST /api/flashcards/rounds/:roundId/answers { seq, cardId, answer, amends }`
  → `recorded { done }` | `out-of-turn` (not the queue's head at that seq,
  or `amends` not the card's clearing answer: nothing written) |
  `not-changeable` (the answer changed predates `before`) | `finished`. A
  change of a rating answer rates the card again from the memory before the
  answer it replaces. The answer that empties the queue finishes the round.
- `finishRoundEndpoint` `POST /api/flashcards/rounds/:roundId/finish` — stop early.
- Deck settings (picked sections, faces, round size):
  `updateDeckSettingsEndpoint` in `decks`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Flashcards memory, web half: registers the fcround id kind. The screens read the rounds and progress live (flashcards.round, flashcards.progress) and derive a round's queue with roundState, all from core. Flashcards memory, the record: flashcards_memory (what is known of each card per direction: its FSRS state — stability, difficulty, when it is ready again — its last answer and when), flashcards_rounds (a round's cards, direction and seed; several may run on a deck at once) and flashcards_answers (append-only); the start / answer / finish endpoints, each one transaction checked against the round's queue replayed from its answers; and the live reads flashcards.round (a round with its answers), flashcards.progress (a deck's section bars in its current direction, and its running round) and flashcards.deck-memory (each card's memory and times asked in the deck's direction — the All cards list's).
- Web:
  - Contributes: `IdKinds.Kind` "fcround"
  - Uses: `ids.IdKinds`
- Server:
  - Contributes:
    - `ids.kind` "fcround"
    - `resource.declare` "flashcards.deck-memory"
    - `resource.declare` "flashcards.progress"
    - `resource.declare` "flashcards.round"
  - Uses:
    - `apps/flashcards/decks._flashcardsCards`
    - `apps/flashcards/decks._flashcardsDecks`
    - `apps/flashcards/decks._flashcardsNodes`
    - `apps/flashcards/decks._flashcardsPlacements`
    - `apps/flashcards/decks.DeckRow`
    - `apps/flashcards/decks.fieldTypeOf`
    - `apps/flashcards/decks.readDeck`
    - `database.db`
    - `database/sql-column.parsedJson`
    - `database/sql-column.parsedText`
    - `database/sql-projection.parsed`
    - `ids.idColumn`
    - `ids.IdKinds`
    - `ids.idRef`
    - `infra/endpoints.HttpError`
    - `infra/endpoints.implement`
    - `network/live.serveValue`
  - DB schema: `plugins/apps/plugins/flashcards/plugins/memory/server/internal/tables.ts`
  - Exports (values):
    - `_flashcardsAnswers`
    - `_flashcardsMemory`
    - `_flashcardsRounds`
    - `loadRoundView`
  - Resources:
    - `flashcards.deck-memory` (push, capped: CARDS_PER_DECK_MAX)
    - `flashcards.progress` (push, capped: NODES_PER_DECK_MAX)
    - `flashcards.round` (push, capped: ANSWERS_PER_ROUND_MAX, capped: ROUND_SIZE_MAX, capped: FACES_MAX)
  - Routes:
    - `POST /api/flashcards/decks/:deckId/rounds`
    - `POST /api/flashcards/rounds/:roundId/answers`
    - `POST /api/flashcards/rounds/:roundId/finish`
- Core:
  - Uses:
    - `apps/flashcards/decks.cardIdKind`
    - `apps/flashcards/decks.CARDS_PER_DECK_MAX`
    - `apps/flashcards/decks.deckIdKind`
    - `apps/flashcards/decks.deckReadSchema`
    - `apps/flashcards/decks.FACES_MAX`
    - `apps/flashcards/decks.nodeIdKind`
    - `apps/flashcards/decks.NODES_PER_DECK_MAX`
    - `apps/flashcards/decks.ROUND_MODES`
    - `apps/flashcards/decks.ROUND_SIZE_MAX`
    - `ids.defineIdKind`
    - `ids.IdOf`
    - `infra/endpoints.defineEndpoint`
    - `network/live.liveValue`
    - `packages/list-bound.cappedList`
    - `packages/seeded-random.mulberry32`
  - Exports (types):
    - `Answer`
    - `AnswerBefore`
    - `BuildRoundInput`
    - `CardOutcome`
    - `CardRecord`
    - `CardState`
    - `ClearedCard`
    - `DeckMemory`
    - `DeckProgress`
    - `FsrsState`
    - `LoggedAnswer`
    - `Memory`
    - `Round`
    - `RoundAnswer`
    - `RoundId`
    - `RoundRead`
    - `RoundState`
    - `RoundView`
    - `Tally`
  - Exports (values):
    - `ANSWER_NAMES`
    - `AnswerBeforeSchema`
    - `answerCardEndpoint`
    - `ANSWERS`
    - `ANSWERS_PER_ROUND_MAX`
    - `buildRound`
    - `CARD_STATES`
    - `CardRecordSchema`
    - `cardState`
    - `DeckMemorySchema`
    - `deckOrder`
    - `DeckProgressSchema`
    - `finishRoundEndpoint`
    - `flashcardsDeckMemory`
    - `flashcardsProgress`
    - `flashcardsRound`
    - `FsrsStateSchema`
    - `isKnown`
    - `isReady`
    - `MemorySchema`
    - `nextMemory`
    - `NO_SUCH_ROUND`
    - `OFFERED_ANSWERS`
    - `REASK_MAX_GAP`
    - `REASK_MIN_GAP`
    - `reaskGap`
    - `recallNow`
    - `restAfter`
    - `restLabel`
    - `RoundAnswerSchema`
    - `roundIdKind`
    - `RoundReadSchema`
    - `RoundSchema`
    - `roundState`
    - `RoundViewSchema`
    - `sectionProgress`
    - `startRoundEndpoint`
    - `TARGET_RETENTION`
- Cross-plugin:
  - Imported by:
    - `apps/flashcards/ask`
    - `apps/flashcards/cards`
    - `apps/flashcards/fixtures`
    - `apps/flashcards/generate`
    - `apps/flashcards/home`
    - `apps/flashcards/presets`
    - `apps/flashcards/round`
    - `apps/flashcards/selector`

<!-- AUTOGENERATED:END -->
