# Flashcards: All cards

## Context

The Flashcards app only shows cards one at a time, inside a round. The user
asked how to see all cards (task-1797347401-bgylts). The answer was designed
first in the prototype proto-1796941087-qzib19 (scenes `home-toki`, `cards*`)
and approved: an open deck card carries **History** and **All cards**; All
cards lists the deck's cards by section, as rows or as a gallery, opening on
the sections selected for rounds with a nested section tree to widen, a
memory filter (New / Ready / Resting), search, and a choice of which fields
are drawn. The user asked that the view switch, the nested filter and the
field choice work "like other data views", so the list is a `DataView` and
its chrome is the DataView's, themed off the mock.

## Status

Built and landed: gallery open-in-place (task-1797773010-77ekfy), the pane
(4b20d97fc6, task-1797773024-uw5mpx), header and toolbar fixes
(task-1797871403-psb5wc). Remaining differences from the mock are with the UI
Design supervisor (task-1797871830-4zsm3m, task-1797873976-vlfvyc,
task-1797781781-im038k).

## What is built

### 1. Per-card memory for a whole deck (`flashcards/memory`)

Today only a round carries per-card memory. Add one live value:

- `flashcards.deck-memory` `{ deckId }` → `{ direction, cards: [{ cardId,
  dueAt, lastAnswer, lastAnsweredAt, asked }] }` for the deck's current
  direction (same direction rule as `flashcards.progress`), `asked` counted
  from `flashcards_answers`. Declared in `memory/core/internal/live.ts`,
  served in `memory/server/internal/resources.ts` beside `loadDeckProgress`
  (its template), recomputed on the same tables' changes. A `wholeList` with
  its reason (bounded by `CARDS_PER_DECK_MAX`).
- Core helper `memoryState(m | undefined, now): "new" | "ready" | "resting"`
  over the existing `isReady`; `restLabel` gives the remaining rest. Unit
  test beside it.

### 2. New sub-plugin `flashcards/plugins/cards`

- **Pane** `cardsPane`: route `deck/:deckId/cards` under
  `flashcardsHomeRoute`, `PaneChrome layout="page"`, title = deck name,
  resolved from `flashcards.decks` (unknown deck → not found). Back returns
  home.
- **Rows**: one row per placement (a card sits in a section; a card in two
  sections is listed in both, as the deck does). Read in memory:
  `useDeckDetail(deckId)` (nodes, placements, progress), `flashcards.cards`
  `{ where: { deckId } }` grown to the whole deck (limit `maxLimit`, then
  `loadMore` while `canGrow`; the surface stays loading until complete, so
  search and filters never run on a prefix), and `flashcards.deck-memory`.
  Combined with `useCombinedResources` and passed as `readiness`.
- **Fields** (built per deck, `cards/web/internal/card-fields.tsx`):
  - one per deck field the deck fills (faces, extras): `type: "text"`,
    `value` = the field type's `text(v)` (so search and sort work), `cell` /
    `token` = `FieldView` at `inline` / `glyph` size (the existing compact
    rendering);
  - `section`: `type: "tag"`, options from the nodes with `parent`, so the
    built-in nested grouping (`groupingId: "tree"`) draws part ▸ section
    headers with rolled-up counts; `sectionSummary` shows "71% known";
  - `memory`: enum new / ready / resting, cell = the mock's dot + label
    ("2 weeks", "Ready", "New");
  - `asked` (number), `lastAnswer` (enum).
- **Views** (`config/apps/flashcards/cards/flashcards.cards.jsonc`): "Rows"
  (`list`) and "Gallery" (`gallery`), both grouped by section tree. Default
  properties as in the mock (rows: glyph, word, English, memory; gallery:
  cover = the deck's glyph face or question, title, English / answer,
  memory). The DataView's own switcher, Properties panel, Filter panel and
  search are used as they are.
- **Opening a card**: rows use the list view's `detail` with
  `detailOnActivate` and `detailExclusive` — the whole card (`CardFace` per
  face at answer size, Listen where the deck has it) and its memory line
  (asked n times, last answer, rest). The gallery opens the same detail in
  place (see Decisions).
- **Memory filter**: a `quickFilters` segmented control on `memory`
  (All / New / Ready / Resting).
- **Sections shown** (`cards/web/components/section-scope.tsx`): a chip in
  the pane's actions opening the deck's tree with tri-state boxes
  (`checkStates` / `toggleChecked` from `primitives/tree/core`) and two
  shortcuts, "Selected for rounds" and "All sections". It is the pane's own
  state, starting at `closeChecked(nodes, deck.pickedNodeIds)`, and narrows
  the rows handed to the DataView; the title's count reads "198 of 517
  cards". It is not written into the saved view: section ids belong to one
  deck, a saved view is shared by all decks. It never changes what rounds
  ask.

### 3. Home deck card (`flashcards/home`)

`deck-card.tsx` open top row: two labelled ghost buttons, **History** (the
existing `DeckHistoryButton`, now a labelled button) and **All cards**
(opens `cardsPane`). Closed: Play only, unchanged. Icons `history` and
`list` added to `flashcards/icons` from the mock's glyphs.

### 4. Theme and compare

- `flashcards/shell` theme gains a `dataViewGroup` fragment measured off the
  mock: view chips, search, group label and count, card title / subtitle /
  token, list title, toolbar spacing.
- `cards/e2e/proto-1796941087-qzib19.parts.json` maps the `cards*` scenes;
  `home/e2e/…parts.json` gains the two buttons. What the DataView draws that
  the mock does not (its Filter / Properties controls in place of the mock's
  Fields button) goes in `appOnly` with a note.

## Decisions

- **DataView chrome, not the mock's toolbar.** The mock's Fields button and
  two-icon switch become the DataView's Properties panel and view switcher,
  as asked. Placement differs from the mock; it is themed, not rebuilt.
- **Gallery: a card opens in place**, as in rows (user decision, 2026-12-20).
  The shared gallery view gained it first (task-1797773010-77ekfy:
  `RowDetailOptions` in data-view core, shared by list and gallery).
- **Section scope is pane state**, not a saved filter (reason above).

## Files

- `plugins/apps/plugins/flashcards/plugins/memory/{core,server}/internal/…`
  (live value, `memoryState`, test)
- `plugins/apps/plugins/flashcards/plugins/cards/` (new: `web/index.ts`,
  `web/panes.tsx`, `web/components/{cards-screen,card-detail,section-scope}.tsx`
  + css, `web/internal/{card-fields,card-rows}.tsx`, `e2e/…parts.json`,
  `CLAUDE.md`)
- `config/apps/flashcards/cards/flashcards.cards.jsonc`
- `plugins/apps/plugins/flashcards/plugins/home/web/components/{deck-card,deck-history}.tsx`, `deck-card.css`
- `plugins/apps/plugins/flashcards/plugins/icons/core/flashcards-icons.ts`
- `plugins/apps/plugins/flashcards/plugins/shell/web/internal/theme.ts`

## Verification

- `./equin test` on `flashcards/memory` and `flashcards/cards` (row building:
  a card in two sections, scope narrowing, memory state).
- `./equin build`, then on the worktree build with the Toki Pona and ML
  interview decks: open a deck → All cards; default scope equals the picked
  sections and its count; widen to All; switch Rows / Gallery; hide and show
  a field in Properties, reload, it holds; New / Ready / Resting; search
  "water"; open a row; open a gallery card; History still opens.
- `compare-diff.ts --metrics cards/e2e/proto-1796941087-qzib19.parts.json
  --fail-on-metrics`, and the home file.
- `register_before_after` for the home deck card and the cards pane.
