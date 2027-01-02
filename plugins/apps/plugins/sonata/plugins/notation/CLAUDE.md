# notation

The `notation` display: the song's **printed sheet music**, as its MusicXML
document writes it. Only a song that has one is offered it
(`SonataPlayer.Display`'s `offeredFor`, over `useSongDocument().notation`): a
MIDI file, a chord grid or a tab has no sheet, and nothing is engraved from
notes. The look and behaviour are `proto-1798804415-u92s0x`.

Engraving is the child plugin [`engraver`](plugins/engraver/CLAUDE.md). This one
puts the sheet on the stage, follows the music, and opens it to learning aids.

```
document.notation (PrintedScore) + hidden tracks + note size + stage width
  ─ paper.ts ─► request ─ useSheet ─► Sheet ─ linkScore ─ moments.ts ─► SheetLine[]
      ─► ScrollSheet (windowed)  |  PagedSheet (pages.ts, page-turn.ts)
```

- `web/internal/` is pure and tested: the paper's measures (`paper`), places to
  be on the sheet in played order (`moments`), page breaks (`pages`), which page
  is open and how far its turn is (`page-turn`).
- `web/components/notation.tsx` decides between the states and lays the sheet;
  the two layouts take the same `LaidSheet`.

## Rules

- **Time goes through moments.** A `SheetMoment` is one onset on one line; a
  repeated bar has one per pass. The current one is `momentAt(moments, beat)`,
  so repeats and loops need no case of their own. Where the staves shown only
  rest, a moment has no `strikes`: a bar or a line is never skipped.
- **The request carries its paper.** A sheet is drawn on the paper it was
  engraved for (`state.request.paper`), so a resize never stretches old music
  over new measures. The old sheet stays up until the new one is ready.
- **A hidden track leaves the sheet**: its staves are engraved out, the lines
  close up. All hidden is said in words.
- **The paper is white and the ink black** whatever the theme: it is print.
  Colour comes only from the aids, and a note's from its track (`track-mixer`).
- **A page turns only when the next line is on it.** Over the last line of a
  page the next page comes down on the lines already played, unless the music
  goes back (a repeat, a loop). Any other move is a jump, without animation.
- **A click on a repeated bar** goes to the pass nearest the playhead.
- Without following, the sheet or the page stays where the reader left it.
- **A sheet laid out anew keeps its place.** Lines that only grow (an aid's
  strip) are kept by the scroller's owner (auto-scroll). Other line breaks (a
  new width, note size or hidden track) are for `anchor.ts`: the line played if
  it was on screen, else the bar being read. `heights` and `firstBars` keep
  their identity otherwise, so a switch or a song setting scrolls nothing.

## Learning aids (`SonataSheet.Aid`)

An aid is a switch in the Sheet display section plus what it does to the sheet.
The section and the sheet name none; they read the contribution's fields:

| Field | Does |
|---|---|
| `under` / `over` | SVG in the line's sheet units, behind or in front of the ink |
| `below` | a strip of fixed height under every line (it counts in page breaks) |
| `wideGutter` | room before the lines, from x = `-line.gutter` to 0 |
| `lightsNotes` | sounding notes take their track's colour |
| `follows` | the sheet stays on the line being played |
| `controls` | settings of its own, under its switch while it is on |
| `read` | answers what the pointer is on (below) |
| `needs` | the aid it makes no sense without: switched on with it, off with it |
| `about` | why one would want it, behind an info button |

- A layer gets `{ line: SheetLine }`. `useLineMoment(line)` is what is being
  played there, `null` when that is on another line. Without `strikes` it is a
  rest: there is nothing to play.
- Switches are one config field (`aids`, by aid id) under one master (`aidsOn`).
  An aid's own settings live in its own config.
- Order, in the section and of the layers: `config/apps/sonata/notation/aid.jsonc`.
- This plugin's own two: `band` and `follow`. The others are its sub-plugins:
  `keyboard` (falling notes too), `side-piano`, `eyes-ahead`, `key-marks`,
  `hover`, `symbols`.
- **A printed note's colour has one writer**, `<PaintedNotes line rank notes>`:
  a mark gives way to a sounding note, that to the one pointed at. Never style
  the engraved markup from elsewhere.
- **A keyboard asks `useLineKeys(line)`** which keys to light, and whether it is
  the bright one. It is told neither playback nor the pointer.
- Colours on the paper come from `SHEET_COLORS`, `mixed` and the line's
  `noteColor` / `trackColor` / `staffColor`. A note's is its track's (the hand),
  which a cross-staff note does not share with its staff.

Layout and note size are also in the View popover (`Sonata.ViewOption`): the
same config fields, so the two are always in step.

### Pointing at the sheet (`sheet-reading.ts`)

**An aid answers with data and draws nothing.** On every move `SheetLineView`
turns the pointer into sheet units and asks each aid's `read(at)`, in the slot's
order (`read-aids.tsx`); the first `SheetReading` is the one. The sheet then draws it: `paint`
(notes), `under` (SVG behind the ink), `tip` (words, kept on the paper and on
the stage), and its `keys` go to every keyboard through `useLineKeys`.

- `read` is pure and fast: it runs on each move. `at.isOn(id)` says which of its
  own aids are on.
- `id` tells two readings apart: with the same one nothing is drawn anew.
- **A reading about a sign by the notes is `beside` them**: the next aid that
  answers is heard too, so the notes stay lit and named under the sign's words.
  That aid is told `at.explained`, and leaves out the line or space.
- A new thing to explain on hover is an aid with a `read`, placed before the
  `hover` ones in the slot's order where it must win over them.
- A layer over the ink lets the pointer through, unless it is under
  `data-takes-pointer`: nothing is read there (what Eyes ahead hides).
- A reading goes when the sheet scrolls, a page turns or comes down, the sheet
  is laid out anew, or playing starts or stops.

## Checking

`e2e/sheet-follow.ts` and `e2e/sheet-availability.ts` import songs written for
them and drive both layouts; each aid's plugin has its own script, over the
helpers of the `e2e` barrel (`openSheet`, `setAids`, `noteBoxes`).

- **Speed**: `e2e/sheet-speed.ts <file.musicxml> …` opens, resizes and plays a
  piece with no aid and with every aid. It fails when one task holds the page for
  more than 200 ms. Judge playing by the processor time per thread it prints,
  not by frames a second: the headless browser draws in software, and its own
  empty page varies between runs.
- **Against the prototype**: `compare-diff.ts --name proto-1798804415-u92s0x
  --metrics plugins/apps/plugins/sonata/plugins/notation/e2e/proto-1798804415-u92s0x.parts.json
  --color-scheme dark`. Its seed (`compare-songs-seed.ts`) puts the prototype's
  own pieces in this build's library: they state no licence, so they are never
  committed. A switch is found by `data-display-switch`. The prototype draws one
  scheme only, and so does Sonata.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Sonata Display: the song's printed sheet music, engraved from its MusicXML (notation/engraver) — one long sheet or pages that turn, following playback through repeats and loops, a click seeks. Offered only for a song with printed notation. Owns the Sheet display section of the song panel and the SonataSheet.Aid slot, which learning aids plug into: a switch, a picture, and the layers they draw on each line (useLineMoment gives what is being played there). Its own aids: the band on the notes to play, and following. Server registration of the sheet music's config: layout, note size, and which learning aids are on.
- Web:
  - Slots: `SonataSheet.Aid`
  - Slot contributors:
    - `SonataSheet.Aid` ← `apps.sonata.notation`
    - `SonataSheet.Aid` ← `apps.sonata.notation.eyes-ahead`
    - `SonataSheet.Aid` ← `apps.sonata.notation.hover`
    - `SonataSheet.Aid` ← `apps.sonata.notation.key-marks`
    - `SonataSheet.Aid` ← `apps.sonata.notation.keyboard`
    - `SonataSheet.Aid` ← `apps.sonata.notation.side-piano`
    - `SonataSheet.Aid` ← `apps.sonata.notation.symbols`
  - Contributes:
    - `SonataPlayer.Display` "Notation" → `LazyBoundary`
    - `ConfigV2.WebRegister` "config"
    - `DynamicFlags.Options` "Learning aids shown"
    - `Sonata.ViewOption` "notation"
    - `Sonata.Section` "Sheet display" → `SheetDisplaySection`
    - `SonataSheet.Aid` "Band on the notes to play"
    - `SonataSheet.Aid` "Scroll to the next line"
  - Uses: 52 symbols — full list in [REFERENCE.md](./REFERENCE.md)
    - `apps/sonata/notation/engraver` ×4
    - `apps/sonata/player` ×3
    - `apps/sonata/session` ×3
    - `config_v2` ×3
    - `network/live/live-state` ×3
    - `primitives/dom/auto-scroll` ×3
    - `apps/sonata/primitives/display-switches` ×2
    - `apps/sonata/track-mixer` ×2
    - `primitives/hover-reveal` ×2
    - `primitives/slot-render` ×2
    - `primitives/virtual-rows` ×2
    - `apps/sonata/document.useSongDocument`
    - `apps/sonata/primitives/glass.Glass`
    - `apps/sonata/shell.Sonata`
    - `fields/dynamic-flags/config.DynamicFlags`
    - `primitives/css/center.Center`
    - `primitives/css/coords.Placed`
    - `primitives/css/fill.Fill`
    - `primitives/css/motion.prefersReducedMotion`
    - `primitives/css/number-stepper.NumberStepper`
    - `primitives/css/pin.Pin`
    - `primitives/css/placeholder.Placeholder`
    - `primitives/css/scroll.Scroll`
    - `primitives/css/spacing.Stack`
    - `primitives/css/surface.Surface`
    - `primitives/css/text.Text`
    - `primitives/css/toggle-chip.SegmentedControl`
    - `primitives/css/ui-kit.cn`
    - `primitives/dom/element-size.useElementSize`
    - `primitives/icon-button.IconButton`
    - `primitives/latest-ref.useLatestRef`
    - `primitives/lazy-component.lazyComponent`
    - `primitives/loading.Loading`
    - `primitives/scope/scoped-store.defineScopedStore`
  - Exports (types):
    - `KeyLight`
    - `LineKeys`
    - `NotePaint`
    - `SheetAidContribution`
    - `SheetAidGroup`
    - `SheetLayerProps`
    - `SheetLayout`
    - `SheetLine`
    - `SheetMoment`
    - `SheetPointer`
    - `SheetReading`
  - Exports (values):
    - `keyLightOf`
    - `mixed`
    - `PaintedNotes`
    - `PICTURE_HANDS`
    - `PictureNote`
    - `PictureStaff`
    - `SHEET_COLORS`
    - `SonataSheet`
    - `useLineBright`
    - `useLineKeys`
    - `useLineMoment`
    - `useMomentSelector`
- Server:
  - Contributes: `ConfigV2.Register` "config"
  - Uses: `config_v2.ConfigV2`
- Cross-plugin:
  - Uses tokens: `ui/tokens/color-palette --background`
  - Imported by:
    - `apps/sonata/notation/eyes-ahead`
    - `apps/sonata/notation/hover`
    - `apps/sonata/notation/key-marks`
    - `apps/sonata/notation/keyboard`
    - `apps/sonata/notation/side-piano`
    - `apps/sonata/notation/symbols`
    - `apps/sonata/piano-roll/marks`
- Sub-plugins:
  - **`engraver`** [exempt] — Sheet music engraving for Sonata: useSheet(printed, request) engraves a song's PrintedScore (MusicXML) with Verovio in a web worker, at the request's line width and without its hidden staves, and…
  - **`eyes-ahead`** — Learning aid of the printed sheet, Eyes ahead: hides the notes already played and the next few, by note or whole bar, leaving the empty staff, a ghost or a card. Pointing at it while paused shows…
  - **`hover`** — Hover aids of the printed sheet, one reading of the pointer behind three switches: name the note, line or space at its height, show every note struck together in both hands, and show what the key…
  - **`key-marks`** — Learning aids of the printed sheet, both in one quiet neutral: the heads of the notes played on black keys, and the lines and spaces the key signature alters.
  - **`keyboard`** — Learning aids of the printed sheet: a keyboard under each line, lit by the notes sounding or pointed at (the keys of the piece or all 88, laid out by pitch-layout, Jankó included), and the notes…
  - **`side-piano`** — Learning aid of the printed sheet: a piano standing beside each line, its white keys level with the staff's lines and spaces, lit by the notes sounding or pointed at. It reads the clef and the…
  - **`symbols`** — Hover aid of the printed sheet: what the sign, word or line at the pointer is called and what to do at the piano (clefs, accidentals, rests, articulations, ornaments, dynamics, pedal, octave and…

<!-- AUTOGENERATED:END -->
