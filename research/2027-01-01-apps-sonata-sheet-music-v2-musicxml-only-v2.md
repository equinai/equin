# Sonata sheet music v2, MusicXML songs only

Replaces the first plan (`2027-01-01-apps-sonata-sheet-music-v2.md`), which
also wrote notation for MIDI and chord songs.

## Context

The user asked for a new sheet music view that replaces the current one (its
code is discarded, not evolved). The look and behaviour were settled on the
prototype `proto-1798804415-u92s0x`, reviewed over several rounds.

- Engraving like MuseScore: Verovio 6.5 with the Leland and Edwin fonts.
- A **Sheet display** section in the Song panel: layout, note size, and the
  learning aids, each with its own switch.
- Decided by the user: Scroll is the default layout; hover shows only notes
  struck together; no dashed guide line; black-key and key-signature marks
  share one quiet neutral colour.

**Scope, decided by the user:** only songs with a MusicXML file get sheet music.
On main that is 3 of 72 songs today: the library import and the transcription
flow both produce them. MIDI, chord grid and Ultimate Guitar songs hold no
written notation (hands, voices, rests, tuplets); writing it is a future task,
whose design stays in the first plan.

## Design

```
MusicXML song ─► PrintedScore (document + passes) ─► engraver (worker) ─► sheet ─► aids
```

### One input for the engraver: `PrintedScore`

Type in `score/core`: `{ xml, transpose, passes }`. `xml` is MusicXML.
`passes` is the played order, `{ measure, startBeat }[]`, `measure` being the
printed bar's index. It is the only link between what plays (Score beats) and
what is printed.

`SonataDocument.Source` gains an optional `printed(raw) => { xml, passes }`.
`musicxml/shared/parse.ts` already computes `order` and `instanceStart` in
`parseMusicXmlDocument`; it returns them. The document exposes the result, with
the transpose setting, when that source is the only one giving notes. Otherwise
the song has no printed score, and says so as a state of its own, distinct from
"still loading". A future notation writer would fill the same type.

Verovio runs with `expandNever`, so each note has one id and one printed beat,
and a repeat is two passes over the same bar. Transposing is Verovio's
`transpose` option. Both checked in Node on 6.5.0: the minuet gives 32 printed
bars instead of 64 played; `transpose: 2` turns G major into A major.

### Songs without a printed score

The sheet is not offered: its button is absent from the lens picker.
`SonataPlayer.Display` gains an optional `useAvailable`, and the player reads
the available displays in one place, used by the picker, the lens resolution and
`PlayerDisplay`. A kept pick or a `;lens=notation` link on such a song shows the
default lens, as an unknown lens already does (`resolveDisplayId` in
`player/web/view.tsx`), and the sheet again on the next song that has one. While
the song loads, the pick is kept, so the lens does not jump.

### Plugins (under `sonata/plugins/notation/`)

| Plugin | Holds |
|---|---|
| `notation` | The Display (id stays `notation`, so `;lens=notation` links work), sheet layout, following, click to seek, the Sheet display section, the `SheetAid` slot |
| `notation/engraver` | Verovio in a web worker, fonts, the typed model (systems, staves, notes, clefs, keys) |
| `notation/keyboard` | Keyboard under each line, falling notes |
| `notation/side-piano` | Piano beside the staff |
| `notation/eyes-ahead` | Covers, with its own options |
| `notation/key-marks` | Black-key marks, tinted lines and spaces |
| `notation/hover` | The three hover aids |

The band and the follow switch belong to `notation` itself.

**`SheetAid`** is a render slot. An aid declares its id, label, group, picture,
config and optional controls, plus components for the layers it draws in:
`under` the ink, `over` it, `beside` the staff, `below` the line. The section
and the sheet loop over the slot and name no aid.

### Engraver

- `verovio` from npm (`/wasm` and `/esm`), in this plugin's `package.json`. It
  loads only when the sheet first opens. Worker pattern: `isle/renderer`'s
  `bake.worker.ts`.
- LGPL-3.0: used unmodified as a separate file, with its licence beside it.
  Leland and Edwin: OFL, shipped through `framework/font-import`.
- The worker loads the score, applies the prototype's MEI clean-ups (labels,
  joined barlines, wordless tempo marks, misplaced clefs), and returns the SVG
  per system plus each note's pitch, staff and printed beat. A worker has no
  DOM, so the MEI is read with `fast-xml-parser`, as `musicxml` does.
- The page measures each system's box and reads positions from its SVG.
- A newer request supersedes the running one. While a size change is engraved,
  the old sheet stays up.

### What the app already has

- Kept from the app, not copied from the mock: player header, transport, tempo,
  sound, song title field, panel chrome.
- **Layout and note size** are fields of one `notation` config, shown in the
  Sheet display section and in the lens's existing View popover
  (`Sonata.ViewOption`). That popover takes the place of the mock's top-bar
  controls.
- The Sheet display section is a `Sonata.Section`, shown only when the sheet is
  the lens on screen.
- **Hand colours** are the track mixer's (`useTrackColorMap`), so sheet, roll
  and mixer agree. Hidden tracks leave the sheet, as today.
- Keys under the line use `pitch-layout` for their geometry, Jankó included.
- Paper is white and the font Leland. The mock's cream, night and other
  engraving options are not shipped.

### Removed

The whole of today's `notation` code and VexFlow, with its four options (staff
layout, separate voices, treble/bass split, chord symbols): the file decides all
of them. **MIDI, chord grid and Ultimate Guitar songs lose the sheet view they
have today**, until the future task.

## Parts

More than one context holds, so on approval I call `become_supervisor` and run
each part as a child task, one after the other. The current view stays on main
until part 2 lands.

1. **Engraver and `PrintedScore`.** `score/core`, `document/web`,
   `musicxml/shared/parse.ts`, `notation/engraver`.
2. **The sheet.** The new Display, Scroll and Pages with the page turn,
   following, loop, seek, band, Sheet display section, the `SheetAid` slot, lens
   availability. Deletes the old code and VexFlow.
3. **Aids.** Keyboard, falling notes, side piano, Eyes ahead, key marks, hover.
4. **Match and finish.** Compare against the prototype, speed, docs.

On approval I also add "Sheet music for songs without MusicXML" to the Parking
page, pointing at the first plan.

## Verification

- **Engraver:** every printed note of a MusicXML song is found in the Score, on
  every pass, with the same pitch, and the reverse. Grace and cue notes are the
  exception: the importer leaves them out of the Score, so they are printed but
  neither sound nor light up, as today. Cases: repeats, voltas, a pickup,
  transposition, an octave sign.
- **Real songs:** the 3 library songs, and the prototype's 8 pieces. Those
  state no licence, so they stay out of the repo; committed fixtures are ones we
  wrote.
- **Availability:** a MIDI, a chord grid and an Ultimate Guitar song offer no
  sheet; a `;lens=notation` link to one opens the default lens; switching from a
  MusicXML song to a MIDI song and back restores the sheet.
- **App, in Chromium:** new e2e scripts for following, page turn, repeats, seek,
  loop, hover sweep and each aid; the existing `display-url.ts`.
- **Prototype:** `compare-diff.ts` over all scenes, light and dark, with the
  parts left out above recorded as decisions.
- **Speed:** opening and resizing must not block the page, which the prototype
  did for up to 4.6 s on La Campanella on a loaded machine. Frame times measured
  while playing it with every aid on.

## Risks

- **Playback painting:** the prototype reached about 24 fps on La Campanella with
  all aids on, on a loaded machine. Only nearby systems should be drawn.
- **Download size:** the Verovio script is about 8 MB before compression. It is
  fetched once, on first use of the sheet.

## As built

All four parts have landed, and the symbol explanations the user asked for on
the way (`notation/symbols`, "Explain signs and words").

**Against the prototype.** All 16 states are measured by `compare-diff.ts` with
`notation/e2e/proto-1798804415-u92s0x.parts.json`. Header, transport and the
look of the panel are Sonata's, as planned. Left on the sheet itself: the paper
is 24 px narrower beside Sonata's panel, so lines break elsewhere; a page is
shorter by the height of the player bar; the title is what the song's own file
says, with no subtitle; the scroll bar is the app's own. The user chose to keep
these (dec-1798838102-6a4ovv). Over the sheet the player bar casts only a short
shadow, which leaves the paper white.

**Speed**, La Campanella, 1440 px wide, headless Chromium on a loaded machine
(the prototype blocked its page for up to 4.6 s on opening):

| | Scroll | Pages |
|---|---|---|
| Opening from the piano roll | 1.4 s, no task over 50 ms | 1.3 s, no task over 50 ms |
| Opening from a link | longest task 136 ms | longest task 131 ms |
| Resizing | 0.64 s, no task over 50 ms | 0.62 s, no task over 50 ms |
| Page thread while playing, no aid | 138 ms per second | 95 ms per second |
| Page thread while playing, every aid | 174 ms per second | 138 ms per second |

Runs differ with the machine's load: the slowest opening seen took 2.9 s, and
the longest task in any run was 166 ms, on opening.

The remaining cost of playing is the browser's own layering, there with no aid
too. That browser draws in software, so frames a second on a real screen are not
known.

**Songs.** The library's three MusicXML songs and seven of the prototype's
pieces, in Scroll and Pages, at 1440 and 390 px: no line wider than its paper,
no page overfull. On a phone a line holds about one bar, and a long tempo word
over it is cut at the edge of the paper.

**Differs from the plan above.** A song with no title in its file has none on
the paper. Notes are linked wrong for ties written without their printed tie,
for voices without a number, and for a transposing instrument that changes on
the way; tablature is printed but not linked.
