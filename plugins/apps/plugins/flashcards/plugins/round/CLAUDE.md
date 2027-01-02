# round

The Flashcards round: what a round looks like while it is played, and when it
is done. Design: prototype `proto-1796941087-qzib19`, scenes `card`,
`card-revealed`, `card-settings`, `done`; plan
`research/2026-12-11-apps-flashcards.md`.

## The pane

`roundPane` — `/flashcards/round/<roundId>`, parented on the app's index
route (`shell/core` `flashcardsHomeRoute`), so its close and the finish
screen's Home go back up to the decks (`useBack`). Chromeless: the round's own
bar is its only chrome. `useStartRound()` starts a round
(`startRoundEndpoint`) and opens it — home's Play and the finish screen's
modes; a mode with nothing to ask toasts and stays.

## The queue is the server's

The screen reads `flashcards.round` live and derives the queue with
`roundState` from the stored answers — a reload lands on the same card. An
answer given here is applied at once (kept as pending until the live read
holds it); one the server does not record (`out-of-turn`, `finished`) is
dropped and the live read says where the round stands. The round is done when
its queue is empty (every card answered right) or it was stopped.

- Revealed, the card's top row says where it comes from (the mock's
  `.meta`, first drawn in its v2): the deck, the sections the card sits in,
  and — for a deck with more than two faces — the direction it asked.
  Hidden before: a section can give the answer away.
- A past card can be looked back at (prototype scene `card-review`): each
  cleared segment is a button. It shows the card revealed under a strip
  ("Card 2 · you answered Right", Back to card N), and the answers again —
  the one given marked "your answer", each other saying what picking it now
  does. A pick is a change (`amends`, memory's `roundState`): Again sends the
  card back into the round, Shaky / Good rate it again from the memory it
  had before (a later answer after a miss only changes the segment). Space / Enter / Esc go back; 1 / 2 / 3 change. The thread and
  its A key are the current card's, off while looking back. An answer logged
  before changes were recorded is a plain segment.
- A card asks one (shown, recalled) pair of the round's direction — among
  the pairs it fills both faces of (`facePairs`) — picked by its place in
  the round (`(index × 5 + 1) mod pairs`), so it asks the same way after a
  reload. One thing to guess: the answer is that one recalled face; under
  it, small and in the deck's order, the faces picked On the answer
  (decks' `answerFacesOf`: the user's pick, by default the direction's
  faces) that the card fills — the same ones on every card, so a round
  recalling two faces never swaps their order. The card is
  drawn by decks' `CardFace`: the round names no field type.
- The answer buttons say what each does by the scheduler's own rule
  (FSRS: `restAfter`, `restLabel`), in red / yellow / green: Again "in a few
  cards" / "next"; Shaky "rests …" (shorter than Good, and the card is
  marked harder); Good "rests …". Both clear the card for this round. After
  a miss the card is already rated, so both say the rest the miss gave. A
  segment cleared with a shaky answer is yellow. Not soon (`far`) is no
  longer offered.
- Keys (surface shortcuts, never shown): Space / Enter reveal, 1 / ← Again,
  2 / ↓ Shaky, 3 / → / Space Good, S or `,` settings, Esc closes the side
  pane, else leaves. The finish screen: Enter starts Mix (home's Play); a mode picked
  there is for that round only.
  Space / Enter on a control reached by keyboard (Retry, Send, a suggestion,
  Settings) are the control's: the shortcuts step aside
  (`keyActivatesFocusedControl`, ui-kit) instead of acting as well.

## The side pane holds one content at a time

`SideContent` (`side-pane.tsx`) is a union: the settings (the deck's
`DeckSelector` — the `selector` plugin's, as on home, without the lessons'
examples — and the cards per round), or the thread asking an agent about the
card on screen (the `ask` plugin's `AskThread`). S and A swap them; X, Esc or
the same key closes. A is live only once the answer is shown, where the
card's corner carries the `AskButton` bubble. Answering the card closes the
thread (it is the card's turn's: the next card starts with none). Below
640px the thread is a bottom sheet over the dimmed card; from 640 to 900px
the pane, settings or thread, slides over the round's right edge (400px).

## Compare

`e2e/proto-1796941087-qzib19.parts.json` maps the four round scenes, the
three interview cards (`card-ml`, `card-ml-curve`, `card-ml-plain`) and the
five ask scenes. The interview scenes play the deck "ML interview"
(`qa/e2e/ml-sample-seed.ts`: the mock's ten sample cards, no memory) on one
fixed round, `/flashcards/round/fcround-1000000000-compml`, the deck's
ten cards in the mock's order (`e2e/ml-round-seed.ts`) — never through Play,
which draws a round of New at random.

Every other round scene and every ask scene opens one fixed round,
`/flashcards/round/fcround-1000000000-compare`, that
`e2e/compare-scene-seed.ts` leaves in the scene's state: the
Toki Pona deck's rounds, memory and threads wiped (worktree database only), a round of
its first 10 cards with seed 1, answered up to the mock's card, the scene's
threads written with fixed replies (an earlier, finished round for
`ask-past` / `ask-dot`). The mock's
interview-deck scenes (`ask-ml`, `ask-past`, `ask-dot`) are checked on Toki
Pona cards.

Both are the mapping's `seeds` (compare's `MappingSeed`): compare-diff runs
them before each scene they name, since a scene's round answers cards and so
moves where the next round opens. `qa/e2e/ml-sample.ts` and
`e2e/compare-seed.ts --scene <scene>` run them by hand.

## Pixels across the fields refactor

`e2e/fields-pixels.ts` captured 52 scenes (home, rounds, finish screens, the
ask thread, the Toki Pona faces exhibit) before card kinds became deck
fields, and compares a build against them (`--compare <dir>`): every scene
must differ by 0 px. It seeds two question & answer decks (qa's fields)
when they are missing, and waits for every finite animation to end before
each shot.

## Flows

`e2e/round-verify.ts` plays the app end to end with keys only: Play from
home, a miss that comes back 2 to 4 cards later, a reload mid-round, Space on
a keyboard-focused control (it is the control's, never Right), the finish
screen, then each of New cards / Mix / Rehearse holding the miss.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The Flashcards round (/flashcards/round/<roundId>), chromeless and full-surface: the study screen — close, one progress segment per card (right first try, cleared after a miss, or shaky), the settings button; a bare card revealed by a click or Space; Again (red, back in a few cards) / Shaky (yellow, right but unsure: a shorter rest) / Good (green), each saying how long it will rest (the FSRS scheduler's own rule); keys 1 / ←, 2 / ↓, 3 / → / Space, S or , for settings, Esc, none shown — a missed card coming back a few cards later until answered right, the queue replayed from the stored answers so a reload resumes; the side pane (one content at a time, settings for now: the deck's selector as on home and the cards per round); and the finish screen — cards done, the ones that took more than one try, Continue with a free-form count and New cards / Mix / Rehearse (Mix — home's Play — marked, Enter starts it; a pick is for that round only), the misses in the next round, Home. useStartRound starts a round and opens it (home's Play, Continue).
- Web:
  - Slots: `roundPane.Actions`
  - Slot contributors: `roundPane.Actions` ← `primitives.pane`
  - Contributes: `Pane.Register` "flashcards-round"
  - Uses: 38 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `primitives/pane` ×6
    - `apps/flashcards/ask` ×4
    - `apps/flashcards/decks` ×4
    - `apps/flashcards/selector` ×4
    - `primitives/css/ui-kit` ×3
    - `network/live/live-state` ×2
    - `primitives/hover-reveal` ×2
    - `infra/endpoints.useEndpointMutation`
    - `network/live.useLive`
    - `primitives/css/center.Center`
    - `primitives/css/grid.Grid`
    - `primitives/css/halo.Halo`
    - `primitives/css/placeholder.Placeholder`
    - `primitives/css/scroll.Scroll`
    - `primitives/dom/render-mode.useMediaQuery`
    - `primitives/link-gesture.linkProps`
    - `primitives/loading.Loading`
    - `primitives/shortcuts.useSurfaceShortcuts`
    - `shell/notifications.useToast`
    - `ui/icons.Icon`
  - Exports (values):
    - `roundPane`
    - `useStartRound`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --background`
    - `ui/tokens/color-palette --border`
    - `ui/tokens/color-palette --card`
    - `ui/tokens/color-palette --card-foreground`
    - `ui/tokens/color-palette --destructive`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --info`
    - `ui/tokens/color-palette --meter-fill`
    - `ui/tokens/color-palette --muted`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/color-palette --primary`
    - `ui/tokens/color-palette --success`
    - `ui/tokens/color-palette --warning`
    - `ui/tokens/font-family --font-serif`
    - `ui/tokens/shadow --shadow-lg`
  - Imported by: `apps/flashcards/home`
- Exemptions:
  - Exempts itself from: `surface-parts:no-spacing-in-feature-css` — `web/components/round.css` (local-part)

<!-- AUTOGENERATED:END -->
