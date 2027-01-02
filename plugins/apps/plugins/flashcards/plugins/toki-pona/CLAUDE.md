# toki-pona

Toki Pona for Flashcards: three field types, a template and a generator.

- **`toki-pona-text`** — any Toki Pona text: a word, a phrase (`loje
  laso`) or a sentence, in latin letters. Its identity text drops the
  closing mark and commas (one card per deck); its ask suggestions are a
  word's or a sentence's.
- **`sitelen-pona`** — computed when drawn, from its field's `source` (a
  `toki-pona-text` field): the font below.
- **`sitelen-sitelen`** — computed when written, from its `source`: the
  `machine/` half's derive (`FlashcardsServer.FieldDerive`), stored in the
  card's `derived` under the field's id.
- **`TOKI_PONA_DECK`** (core; the `toki-pona` template): `word`
  (toki-pona-text), `english` (text-list, its meanings shown together),
  `sitelen-pona` and `sitelen-sitelen` (both from `word`) — four faces; a
  new deck shows sitelen pona + word and recalls English. Answers are
  self-graded: nothing is matched against them.

## sitelen pona: a font shipped with the plugin

`web/internal/nasin-nanpa.otf` (nasin-nanpa 4.0.2, MIT, licence beside it) is
imported as a file (`framework/font-import`: an `ImportedFont` whose `src`
is a file of the plugin's artifact, never base64 in the JS) and declared once
through the FontFace API when a face first renders (`declareNasinNanpa`).
The latin text is drawn by the font's ligatures; never letter-space it.

The face does not hand the font the card's text as typed: `sitelenPonaText`
(core) writes each proper name as its name box, `[kasi alasa nena alasa telo
alasa]` for `Kanata` — one glyph per letter, a word starting with it, as pu
writes names — since the font draws a typed name as latin letters (each `a`
as the word `a`). A name may only hold Toki Pona's fourteen letters (the
payload refuses others). Commas are dropped: the font draws `,` as a
cartouche tick under the glyph before it. `.` `!` `?` `:` draw as sitelen
pona punctuation.

## sitelen sitelen: rendered on write, stored with the card

The `machine/` half's derive renders each written card's picture with
olafjanssen/sitelen-sitelen-renderer (MIT): its wasm is the
`sitelen-sitelen-renderer` dependency (`deps/`, a pinned 4 MB download,
installed on first use; a write waits up to 45 s for it, then is refused).
The wasm-bindgen JS glue is NOT loaded — a backend never imports code by a
computed path — `machine/internal/sitelen-wasm.ts` binds the pinned wasm's
few exports itself (a different wasm fails to instantiate). A word the
renderer has no glyph for refuses the card (it draws a proper name itself,
as syllable glyphs in a cartouche). The SVG is stored made colourable
(`themeableSvg`): the renderer's `<style>` removed, every inline `style`
turned into presentation attributes (an inline style beats the stylesheet:
the `?` glyph's white paper stayed white in the dark theme) and every white
fill spelled `#FFF`. `toki-pona-face.css` colours it from the theme — ink
the foreground, `#FFF` paper the card (the glyphs are `<symbol>`s, so the
rules also start at `symbol[id^="tp-"]`). A change to `themeableSvg` reaches
stored cards only when they are written again: an `edit_card` with the same
payload derives the picture anew.

A card written where the renderer does not run has no picture (`derived`
null): the website's demo writes its Toki Pona course through
`flashcards/fixtures` on a host without the derive, so its cards carry
sitelen pona only. The round offers only the faces a card fills (the deck's
`filled_fields` for the picker), and the face draws a muted "No sitelen
sitelen picture" should it ever be asked.

## In the round's ask thread

`ask` in `TOKI_PONA_DECK`: the agent is told the card's word and English;
the head names the card by its word (its sitelen pona — the `glyph` field —
before it), the strip shows its English; a word card suggests "Use it in a
sentence", "Other meanings?", "How is the glyph drawn?", "Easy to confuse
with?", a phrase or sentence "Break it down", "Why this word order?", "Say it
another way", "Make it a question". The agent may answer `lines` (Toki Pona
and its English), drawn by `toki-pona-text`'s `AskLine`: the sentence in sitelen pona, its words
in italics over their English, and a play button — the browser's speech
synthesis (`primitives/dom/speech-synthesis`) in an Italian voice at 0.85×,
since Toki Pona's letters read as in Italian; disabled where the browser
cannot speak. A row alone in its block draws the glyphs large.

## "10 more" sentences (`machine/internal/generate.ts`)

The `toki-pona-sentences` generator (`FlashcardsServer.Generator`, named by
the template's `generate.by`; see the `generate` plugin): one Sonnet call
(`runClaudePrint` with a zod `output`) asked for 16 sentences for the lesson
from its notes and example, its existing sentences (never repeated), and the
vocabulary the user has reached — the word cards of this lesson, the lessons
before it and every card met. Each answer is checked by `unknownWords`
(core, tested): every word must be a word card of the deck (a card whose
text is one lowercase word — a word only seen inside a sentence does not
count) and every proper name one the deck's cards already use; any other is
refused, never stored.

Exhibit: `flashcards-toki-pona/faces` (every face at every size).

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: The Toki Pona field types, web half: toki-pona-text (the word in the serif's italics; its sample "pona" in italics; its ask rows — the sentence in sitelen pona, its words and English, and a play button reading it aloud with the browser's speech synthesis in an Italian voice), sitelen-pona (drawn from its source by the nasin-nanpa 4.0.2 font, MIT, shipped as this plugin's own file and declared once through the FontFace API; a lesson's example in glyphs, a card's glyph in lists and the ask head) and sitelen-sitelen (the server-rendered SVG, coloured by the theme). The Toki Pona field types, server half (every host): toki-pona-text, sitelen-pona and sitelen-sitelen declared to FlashcardsServer.FieldType, so a Toki Pona deck's cards and faces are checked anywhere (the picture itself is made by the machine/ half), and the toki-pona template (`create: { template: "toki-pona" }`).
- Web:
  - Contributes:
    - `Flashcards.FieldType` "toki-pona-text" → `TokiPonaTextFace`
    - `Flashcards.FieldType` "sitelen-pona" → `SitelenPonaFace`
    - `Flashcards.FieldType` "sitelen-sitelen" → `SitelenSitelenFace`
  - Uses:
    - `apps/flashcards/decks.Flashcards`
    - `primitives/css/text.Text`
    - `primitives/css/ui-kit.ControlSizeProvider`
    - `primitives/dom/speech-synthesis.speechSupport`
    - `primitives/icon-button.IconButton`
- Server:
  - Contributes:
    - `flashcards.field-type` "sitelen-pona"
    - `flashcards.field-type` "sitelen-sitelen"
    - `flashcards.field-type` "toki-pona-text"
    - `flashcards.template` "toki-pona"
    - `flashcards.field-derive` "sitelen-sitelen"
    - `flashcards.generator` "toki-pona-sentences"
  - Uses: `apps/flashcards/decks.FlashcardsServer`
- Core:
  - Uses:
    - `apps/flashcards/decks.DeckFields`
    - `apps/flashcards/decks.defineFieldType`
  - Exports (types):
    - `TokiCard`
    - `Vocabulary`
  - Exports (values):
    - `isWordCard`
    - `sitelenPonaText`
    - `sitelenPonaType`
    - `sitelenSitelenType`
    - `TOKI_FIELDS`
    - `TOKI_PONA_DECK`
    - `TOKI_PONA_SENTENCES`
    - `TokiCardSchema`
    - `tokiPonaTextType`
    - `TokiTextSchema`
    - `unknownWords`
    - `vocabularyOf`
- Deps:
  - Uses:
    - `infra/deps.defineDep`
    - `infra/deps/download.download`
  - Exports (values):
    - `SITELEN_WASM_FILE`
    - `sitelenSitelenRendererDep`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --background`
    - `ui/tokens/color-palette --border`
    - `ui/tokens/color-palette --card`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --muted-foreground`
    - `ui/tokens/font-family --font-sans`
    - `ui/tokens/font-family --font-serif`
  - Imported by: `apps/website/demos/workspace/story`
- Exemptions:
  - Exempts itself from: `surface-parts:no-spacing-in-feature-css` — `web/components/toki-pona-ask.css` (local-part)

<!-- AUTOGENERATED:END -->
