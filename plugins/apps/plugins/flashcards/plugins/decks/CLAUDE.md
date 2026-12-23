# decks

Decks live in the database, on the instance the user runs (main); deck
content is never shipped in the repo. Agents edit them through two MCP tools
(their channel into main); every write is a version of the deck's history.

## Model

- `flashcards_decks` — a deck: name (unique), `fields` (what its cards are:
  `DeckFieldsSchema`, below), `filled_fields` (the fields at least one card
  fills, kept by every write — the face picker offers only these), and what
  the user last chose to study (picked nodes, shown / recalled faces, the
  faces on the answer — `answer_faces`, null until picked, read through
  `answerFacesOf` — round size, mode).
- `flashcards_nodes` — the section tree (groups, lessons, topics): parent,
  title, fractional `rank` among siblings, `example`, `notes`.
- `flashcards_cards` — a card: `payload` (authored, one value per written
  field, checked by the deck's fields) and `derived` (the write-computed
  fields' values, made on write — Toki Pona's sitelen sitelen SVG),
  `origin` (`authored` | `generated`).
- `flashcards_placements` — (card, node) at a `rank` among the node's cards.
  **A card can sit in several sections and stays ONE card** (one id, so one
  memory per direction): answering it in one section counts in all.
  The deck's `identity` keeps it from holding the same card twice:
  adding one the deck holds is refused, naming the card to `place_card`.

The deck's direction is its shown and recalled faces; `directionKey` (core)
spells it once (`sitelen-pona,word>english`) — memory is kept per direction.
`updateDeckSettingsEndpoint` (`PATCH /api/flashcards/decks/:deckId/settings`)
changes what the user chose: picked sections (the deck's own), faces (its
face fields, a real direction — read from the deck's fields alone, so it
works on a host without some field type), round size. The round mode is not
kept: home's Play is always Mix (`DEFAULT_ROUND_MODE`).

A deck never rests with nothing picked while it holds sections: every write
ends with `pickAfterWrite` — the picks it keeps (a deleted section's pick
goes), else the first section in deck order that holds cards (a new deck's
first lesson, or a deck whose picked sections were all deleted). Home's Play
still says why it cannot start (no cards picked, nothing new, …).

Live reads: `flashcards.decks` (whole set, oldest first), `flashcards.nodes` and
`flashcards.placements` (whole set per `deckId`), `flashcards.cards` (window
by `deckId`, or `{ ids }`).

**A value keyed by one deck id** (`flashcards.card-summaries`, memory's
`flashcards.progress` / `flashcards.deck-memory`, presets'
`flashcards.presets`) answers `DeckRead<T>` (core: `deckReadSchema(value)`):
`{ kind: "found", value }` or `{ kind: "no-such-deck" }`. The id comes from
a URL or a page that outlived the deck, so a miss is an answer, never a
loader crash. Its loader is `readDeck(exec, deckId, (deck) => …)` (server):
the one deck lookup, handing the read the deck's row — a loader never looks
the deck up itself. A view reading several narrows them with
`allFound({ … })` and draws the deck as gone on a miss.

## Field types are code, a deck's fields are data

A deck declares its fields (`DeckFieldsSchema`, core `fields.ts`): each
`{ id, label, type, role, required?, source?, attachTo?, fold?, options? }`,
its `role` one of `face` (a side a round can show or ask), `attachment`
(drawn above the face it `attachTo`), `extra` (under the answer, in its
`fold`), `meta` (kept, not drawn); then `identity`, `summary`, `chip`,
`defaultDirection`, and optional `ask`, `generate` and `example`. Ready-made
fields are templates (`FlashcardsServer.Template`: qa's `question-answer`,
toki-pona's `toki-pona`); an agent may also write its own.

`compileDeck(fields, typeOf)` (core) turns them into a `DeckModel` against
the field types a runtime has — `checkCard`, `identity`, `summary`,
`fills`, `valueOf`, `payloadHelp`, `ask` — and throws `DeckFieldsError`
when a field names a type not here or the fields do not hold together
(`checkDeckFields`). Server: `deckModelOf(fields)`; web:
`useDeckModel(fields)`. Nothing in core, the tools, home, the round or the
ask thread names a field type.

A field type (`defineFieldType`, core) is a plugin's: its value check, its
help for an agent, its text, whether it is computed (`render`: drawn from
its `source`; `write`: made on write and stored in `derived`). A type
plugin contributes:

- server (portable): `FlashcardsServer.FieldType({ type })`; for a
  write-computed type, `FlashcardsServer.FieldDerive({ type, derive })`
  (partial: may live in `machine/`) — `derive` takes a write's source
  values at once; when it is not on the host the write is refused
  (`DeriveUnavailableError`), or, for a fixture (`missingDerive: "skip"`),
  the field is left unfilled. A deck's `generate.by` names a
  `FlashcardsServer.Generator` ("10 more", partial).
- web: `Flashcards.FieldType({ match: type.id, parts, component })` — a
  dispatch slot drawing one value (`FieldFaceProps`: field, value, source,
  size), with optional `Sample` (the face picker's chip), `Example` (a
  section's example in the picker) and `AskLine` (the ask thread's rows).

**One card composition.** `CardFace` (web) draws a face of a card: the face
and the filled attachments above it. `CardExtras` draws the card's extras,
one fold per `fold` word (in deck order, one open at a time) — the whole
card's, so a view draws them last, after every face its answer shows.
`CardChip` draws a card in a list (its `chip` fields, inline); `FieldView`
one field.

**Faces a card fills.** A card need not fill every face: a round asks one
of its direction's (shown × recalled) pairs the card fills both of
(`facePairs`), and a card filling none is left out of a round
(memory's `askableCards`). The Show / Recall picker shows when the deck has
more than two face fields, and lists those in `filled_fields`.

## Tools

- `flashcards_read_deck({ deck?, node? })` — no deck: the decks; a deck (id
  or name): its tree with each card's id and summary, marked with the other
  sections holding it; `node` narrows to a subtree. Past 400 cards, counts
  only.
- `flashcards_write_deck({ deck, create?: { template } | { fields }, ops })` — ops in order
  (`add_node`, `edit_node`, `move_node`, `delete_node`, `add_card { payload,
  nodes[] }`, `edit_card`, `place_card`, `unplace_card`, `delete_card`,
  `rename_deck`, `add_field { field, after?|before? }`, `edit_field { field,
  label?, fold?, options? }`). Sections are named by id, `$ref` (set by an earlier op of
  the call) or unique title; cards by id, `$ref` or identity. Every payload is
  checked and derived BEFORE the transaction; the ops then apply to an
  in-memory copy (`applyOps`, pure, tested) and the difference is written in
  one transaction holding the deck's row (`writeDeckState`). Any refusal
  writes nothing.

  **A deck's fields grow, they never shrink.** `add_field` adds a field the
  deck's cards do not fill yet, `edit_field` changes how one is named and
  drawn (label, fold, options) — so every card the deck holds stays valid,
  and no op removes a field, retypes one or touches `identity`. Before any
  payload is checked, `modelsAlong` walks the call's ops through the fields:
  each field op applied and the result checked whole by the same check a new
  deck's `create: { fields }` gets (the schema, then `checkDeckFields`), so
  the ops after it — an `edit_card` filling the new field — are checked by
  the fields it made, and one call adds a field and fills the cards. Refused:
  an id the deck has, a `required` field (the cards it holds do not fill it),
  a type computed on write (they were written without it). The write stores
  the new fields (`DeckDiff.fields`, said as `N fields added` in the answer
  and the version's label); `filled_fields` follows the cards as on any
  write. Removing or retyping a field is no op: memory and study settings
  are kept per face, and a card's value is checked by its field's type.

- `flashcards_import_deck({ deck, create?, file, removeCards? })` (the
  `machine/` half: it reads a file on this computer) — a whole deck from a
  **source-format file** or a **deck document**. A file with a top-level
  `"format"` field is converted by the `FlashcardsServer.SourceFormat`
  contribution of that id (`DeckSourceFormat`, core: `{ id, fields, label,
  toDocument }`, pure, owned and tested by its plugin — qa's
  `interview-flashcards/v2`), so an agent imports the user's file as is and
  keeps no converter of its own; a deck it creates gets the format's fields.
  Otherwise the file is a deck document
  (`DeckDocumentSchema`, core: `{ sections: [{ title, example?, notes?,
  sections?, cards?: [payload…] }] }`). The way in for a deck too big for
  ops (thousands of cards: an agent cannot write them as tool arguments).
  Importing makes the deck exactly the document (`server/internal/sync.ts`,
  pure, tested): sections matched by title path (sibling titles must
  differ), cards by the deck's `identity` — a matched card keeps its id,
  so its memory; its derived data is kept while its payload is unchanged
  and derived again otherwise (only those are derived). What the document
  no longer holds is removed — **only when the call says how many**:
  `removeCards` must equal the count the import removes (absent = 0), else
  it is refused naming the count and the cards. A removed card's memory
  rows cascade with it; a history restore brings the card back (same id)
  but not its memory, so an empty or cut-short file can never wipe a deck by
  accident. Ranks are minted deterministically from order,
  so re-importing an unchanged document writes nothing. Same transaction and
  history version as a write (`commitDeck`, shared with `writeDeck`).

Each tool's answer text is written by one formatter and read back by one
reader in core (`tool-answer.ts`: `formatReadDeckAnswer` /
`readReadDeckAnswer`, and the same pair for write and import), so the
transcript cards (the `tool-cards` plugin) cannot drift from what the tool
says. Change an answer there, never in the tool.

`writeDeck` (the write tool's work, `by` naming the writer in the version's
label) and `readDeckState` are exported for the generate plugin.

## History

`flashcards-deck` history source, `coalesce: false`: one version per write
(labelled with what changed). A version holds the content without derived
data or study settings, so it stays the size of the text; a restore keeps a
card's derived data when its payload is unchanged and derives it again
otherwise. Ids are kept, so restored cards keep their memory. A version holds the deck's fields too, and a restore brings them back (a
field added since goes, its cards' values with the version's payloads) —
except a face added since: the memory and study settings are kept per
face, so that restore is refused. Restore through
`POST /api/history/flashcards-deck/:deckId/versions/:versionId/restore`
(home's open deck card: its history button opens the dialog, each version
shown as its sections and card counts against the deck now).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Flashcards decks, web half: registers the fcdeck / fcnode / fccard id kinds and owns Flashcards.FieldType — every field type's renderer, dispatched on the type id (with its picker sample, section example and ask rows beside it) — and the one card composition every view draws a card with: CardFace (a face, its attachments above it), CardExtras (the card's extras folded, one fold open at a time, drawn after every face the answer shows), FieldView and CardChip. useDeckModel compiles a deck's fields against the field types here. Flashcards decks, the record: the flashcards_decks / flashcards_nodes / flashcards_cards / flashcards_placements tables (a card belongs to its deck and sits in one or more of its sections — one card, one memory, however many sections hold it), served live (flashcards.decks, .nodes and .placements per deck, .cards as a window and by id); the field-type registries — FlashcardsServer.FieldType (portable: a deck's cards and faces are checked on every host), FieldDerive (a write-computed field's maker, partial), Generator (“10 more”, partial), Template (a ready-made deck's fields) and SourceFormat; the flashcards_read_deck and flashcards_write_deck MCP tools (ops in order, one transaction, every payload checked and derived before any row is written); the deck history source (every tool write a version, restorable); and the deck settings endpoint (picked sections, shown / recalled faces — the deck's direction — round size); and the Flashcards task category, the one a new deck asked of an agent is filed under.
- Web:
  - Slots: `Flashcards.FieldType`
  - Slot contributors:
    - `Flashcards.FieldType` ← `apps.flashcards.field-types`
    - `Flashcards.FieldType` ← `apps.flashcards.toki-pona`
  - Contributes:
    - `IdKinds.Kind` "fccard"
    - `IdKinds.Kind` "fcdeck"
    - `IdKinds.Kind` "fcnode"
  - Uses:
    - `ids.IdKinds`
    - `primitives/collapsible.FoldMotion`
    - `primitives/collapsible.useCollapsible`
    - `primitives/css/text.Text`
    - `primitives/slot-render.defineDispatchSlot`
  - Exports (types):
    - `CardOf`
    - `FieldFaceProps`
    - `FieldTypeParts`
  - Exports (values):
    - `CardChip`
    - `CardExtras`
    - `CardFace`
    - `FieldView`
    - `Flashcards`
    - `useDeckModel`
    - `useFieldTypeParts`
- Server:
  - Contributes:
    - `taskCategory` "flashcards"
    - `ids.kind` "fccard"
    - `ids.kind` "fcdeck"
    - `ids.kind` "fcnode"
    - `resource.declare` "flashcards.card-summaries"
    - `resource.declare` "flashcards.cards"
    - `resource.declare` "flashcards.cards:groups"
    - `resource.declare` "flashcards.cards:rows"
    - `resource.declare` "flashcards.decks"
    - `resource.declare` "flashcards.decks:rows"
    - `resource.declare` "flashcards.nodes"
    - `resource.declare` "flashcards.nodes:rows"
    - `resource.declare` "flashcards.placements"
    - `resource.declare` "flashcards.placements:rows"
    - `fork-data-keep` "flashcards_cards"
  - Uses:
    - `database.db`
    - `history/engine.defineHistorySource`
    - `history/engine.recordVersion`
    - `ids.IdKinds`
    - `infra/endpoints.HttpError`
    - `infra/endpoints.implement`
    - `infra/entities.defaultNow`
    - `infra/entities.defineEntity`
    - `infra/mcp.Mcp`
    - `network/live.serveCollection`
    - `network/live.serveValue`
    - `tasks/task-category.TaskCategory`
  - DB schema: `plugins/apps/plugins/flashcards/plugins/decks/server/internal/tables.ts`
  - Exports (types):
    - `CardState`
    - `DeckCreate`
    - `DeckOp`
    - `DeckRow`
    - `DeckState`
    - `DeckTemplate`
    - `DeriveResult`
    - `DeriveValue`
    - `FieldDerive`
    - `GenerateAnswer`
    - `GenerateInput`
    - `Generator`
    - `ImportDeckInput`
    - `ImportDeckOutcome`
    - `NodeState`
    - `RefusedCard`
    - `WriteDeckInput`
    - `WriteDeckOutcome`
  - Exports (values):
    - `_flashcardsCards`
    - `_flashcardsDecks`
    - `_flashcardsNodes`
    - `_flashcardsPlacements`
    - `CreateSchema`
    - `deckChanges`
    - `deckModelOf`
    - `decksHelp`
    - `deriveCards`
    - `DeriveUnavailableError`
    - `fieldTypeOf`
    - `FlashcardsServer`
    - `generatorOf`
    - `importDeck`
    - `readDeck`
    - `readDeckState`
    - `sourceFormatOf`
    - `sourceFormats`
    - `writeDeck`
  - Register:
    - `defineHistorySource('flashcards-deck')`
    - `mcpTool('flashcards_read_deck')`
    - `mcpTool('flashcards_write_deck')`
  - Resources:
    - `flashcards.card-summaries` (push, capped: CARDS_PER_DECK_MAX)
    - `flashcards.cards` (keyed, window)
    - `flashcards.cards:groups` (push)
    - `flashcards.cards:rows` (keyed, point)
    - `flashcards.decks` (keyed)
    - `flashcards.decks:rows` (keyed, point)
    - `flashcards.nodes` (keyed)
    - `flashcards.nodes:rows` (keyed, point)
    - `flashcards.placements` (keyed)
    - `flashcards.placements:rows` (keyed, point)
  - Routes: `PATCH /api/flashcards/decks/:deckId/settings`
- Core:
  - Uses:
    - `fields.FieldsRecord`
    - `fields.nullable`
    - `fields/date/config.dateField`
    - `fields/int/config.intField`
    - `fields/json/config.jsonField`
    - `fields/rank/config.rankField`
    - `fields/text/config.enumTextField`
    - `fields/text/config.textField`
    - `ids.defineIdKind`
    - `ids.idKindField`
    - `ids.IdOf`
    - `infra/endpoints.defineEndpoint`
    - `infra/entities.entityRef`
    - `network/live.liveCollection`
    - `network/live.liveValue`
    - `network/live/query-resource.compositeKey`
    - `packages/list-bound.cappedList`
    - `packages/list-bound.cappedRecord`
  - Exports (types):
    - `CardAsk`
    - `CardId`
    - `CardJson`
    - `CardOrigin`
    - `CardSummary`
    - `DeckChangeCount`
    - `DeckChanges`
    - `DeckDocument`
    - `DeckDocumentSection`
    - `DeckField`
    - `DeckFields`
    - `DeckId`
    - `DeckListEntry`
    - `DeckModel`
    - `DeckRead`
    - `DeckSnapshot`
    - `DeckSourceFormat`
    - `DeckToolRefusal`
    - `Direction`
    - `DirectionKey`
    - `FieldRole`
    - `FieldSize`
    - `FieldType`
    - `FieldTypeLookup`
    - `FieldTypeSpec`
    - `ImportDeckAnswer`
    - `NodeId`
    - `PayloadCheck`
    - `ReadDeckAnswer`
    - `ReadDeckCard`
    - `ReadDeckSection`
    - `ReadImportDeckAnswer`
    - `ReadReadDeckAnswer`
    - `ReadWriteDeckAnswer`
    - `RoundMode`
    - `SourceConversion`
    - `ValueCheck`
    - `WriteDeckAnswer`
  - Exports (values):
    - `allFound`
    - `answerFacesOf`
    - `CARD_ORIGINS`
    - `cardFields`
    - `cardIdKind`
    - `CardJsonSchema`
    - `CARDS_PER_DECK_MAX`
    - `cardsEntityRef`
    - `CardSummariesSchema`
    - `checkDeckFields`
    - `compileDeck`
    - `DECK_DOCUMENT_BOUNDS`
    - `DECK_HISTORY_SOURCE`
    - `DeckDocumentSchema`
    - `deckFields`
    - `DeckFieldSchema`
    - `DeckFieldsError`
    - `DeckFieldsSchema`
    - `deckIdKind`
    - `deckReadSchema`
    - `DECKS_MAX`
    - `decksEntityRef`
    - `DeckSnapshotSchema`
    - `DEFAULT_ROUND_MODE`
    - `defineFieldType`
    - `describeDeckChanges`
    - `directionKey`
    - `directionProblem`
    - `facePairs`
    - `FACES_MAX`
    - `FIELD_ROLES`
    - `FIELDS_MAX`
    - `FLASHCARDS_CATEGORY_ID`
    - `flashcardsCards`
    - `flashcardsCardSummaries`
    - `flashcardsDecks`
    - `flashcardsNodes`
    - `flashcardsPlacements`
    - `formatImportDeckAnswer`
    - `formatReadDeckAnswer`
    - `formatWriteDeckAnswer`
    - `GENERIC_ASK_SUGGESTIONS`
    - `NO_SUCH_DECK`
    - `nodeFields`
    - `nodeIdKind`
    - `NODES_PER_DECK_MAX`
    - `nodesEntityRef`
    - `placementFields`
    - `PLACEMENTS_PER_DECK_MAX`
    - `placementsEntityRef`
    - `readImportDeckAnswer`
    - `readReadDeckAnswer`
    - `readWriteDeckAnswer`
    - `ROUND_MODES`
    - `ROUND_SIZE_MAX`
    - `updateDeckSettingsEndpoint`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --muted-foreground`
  - Imported by:
    - `apps/flashcards/ask`
    - `apps/flashcards/cards`
    - `apps/flashcards/field-types`
    - `apps/flashcards/fixtures`
    - `apps/flashcards/generate`
    - `apps/flashcards/home`
    - `apps/flashcards/memory`
    - `apps/flashcards/presets`
    - `apps/flashcards/qa`
    - `apps/flashcards/round`
    - `apps/flashcards/selector`
    - `apps/flashcards/toki-pona`
    - `apps/flashcards/tool-cards`
    - `apps/website/demos/workspace/story`
- Exemptions:
  - Exempts itself from: `surface-parts:no-spacing-in-feature-css` — `web/components/card-face.css` (local-part)
- Machine:
  - Register: `mcpTool('flashcards_import_deck')`

<!-- AUTOGENERATED:END -->
