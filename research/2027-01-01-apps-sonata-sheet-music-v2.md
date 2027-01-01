# Sonata sheet music v2

> Superseded by `2027-01-01-apps-sonata-sheet-music-v2-musicxml-only-v2.md`
> (MusicXML songs only). The **Score writer** section stays the starting point
> for the future task.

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

**What the prototype did not cover.** It only drew MusicXML files. In the
user's library (72 songs on main) 3 have MusicXML, 43 are MIDI, 14 chord grids
and 12 Ultimate Guitar. Those 69 hold pitches and times but no written
notation: no voices, tuplets, rests or hands. Writing it is the largest and
least certain part of the work (part 2).

## Design

```
MusicXML song ── its own document + passes ──┐
                                             ├─► PrintedScore ─► engraver (worker) ─► sheet ─► aids
MIDI / chords ── score writer ───────────────┘
```

### One input for the engraver: `PrintedScore`

Type in `score/core`: `{ xml, transpose, passes }`. `xml` is MusicXML.
`passes` is the played order, `{ measure, startBeat }[]`, `measure` being the
printed bar's index. It is the only link between what plays (Score beats) and
what is printed.

- **MusicXML song:** `SonataDocument.Source` gains an optional
  `printed(raw) => { xml, passes }`. `musicxml/shared/parse.ts` already
  computes `order` and `instanceStart` in `parseMusicXmlDocument`; it returns
  them. The document exposes it, with the transpose setting, only when that
  source is the only one giving notes.
- **Every other song:** `writeScore(score)` produces the MusicXML; its passes
  are the bars in order.

Verovio runs with `expandNever`, so each note has one id and one printed beat,
and a repeat is two passes over the same bar. Transposing is Verovio's
`transpose` option. Both checked in Node on 6.5.0: the minuet gives 32 printed
bars instead of 64 played; `transpose: 2` turns G major into A major.

### Plugins (under `sonata/plugins/notation/`)

| Plugin | Holds |
|---|---|
| `notation` | The Display (id stays `notation`, so `;lens=notation` links work), sheet layout, following, click to seek, the Sheet display section, the `SheetAid` slot |
| `notation/engraver` | Verovio in a web worker, fonts, the typed model (systems, staves, notes, clefs, keys) |
| `notation/writer` | `writeScore`: pure, `core` only |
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

### Score writer

Per bar: choose the grid and tuplets, split hands and voices, spell ties, rests
and beams, write MusicXML. Two tracks of one instrument are the two hands;
one track is split by hand position, not at a fixed pitch. Chord symbols and key
changes come from the score's annotations. Grace notes are kept.

Written from scratch, as asked. The old tests' musical cases (tuplets, graces,
held notes under a moving line) are carried over as cases for the new one.

**Free-time recordings** ("performance" MIDI, with notes off the beat) have no
exact notation. The writer returns how far the notes sit from the grid; past a
threshold, set on the library's own files, the sheet says that its rhythm is
approximate.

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

The whole of today's `notation` code and VexFlow. Its four options (staff
layout, separate voices, treble/bass split, chord symbols) go too: the first
three become automatic, chord symbols are always printed.

## Parts

Too much for one context, so on approval I call `become_supervisor` and run each
part as a child task. 1 and 2 run side by side; 3 needs both; 4 needs 3.
Nothing reaches main before part 3, so the current view stays until the new one
draws every song.

1. **Engraver and `PrintedScore`.** `score/core`, `document/web`,
   `musicxml/shared/parse.ts`, `notation/engraver`.
2. **Score writer.** `notation/writer`.
3. **The sheet.** The new Display, Scroll and Pages with the page turn,
   following, loop, seek, band, Sheet display section, the slot. Deletes the
   old code and VexFlow.
4. **Aids.** Keyboard, falling notes, side piano, Eyes ahead, key marks, hover.
5. **Match and finish.** Compare against the prototype, speed, docs.

## Verification

- **Engraver:** every printed note of a MusicXML song is found in the Score, on
  every pass, with the same pitch, and the reverse. Cases: repeats, voltas, a
  pickup, transposition, an octave sign.
- **Writer, round trip:** `parseMusicXml(writeScore(score))` gives back the same
  notes, starts and lengths for scores on the grid.
- **Writer, against real notation:** parse a MusicXML piece, drop everything but
  pitches and times, write it again, and compare hands, voices and tuplets with
  the original. Committed fixtures are ones we wrote; the prototype's downloaded
  pieces state no licence and stay out of the repo.
- **Library pass:** all 72 songs engraved. Reported per song: failures, time,
  distance from the grid. I look at a sample from each source.
- **App, in Chromium:** new e2e scripts for following, page turn, repeats, seek,
  loop, hover sweep and each aid; the existing `display-url.ts`.
- **Prototype:** `compare-diff.ts` over all scenes, light and dark, with the
  parts left out above recorded as decisions.
- **Speed:** opening and resizing must not block the page, which the prototype
  did for up to 4.6 s on La Campanella on a loaded machine. Frame times measured
  while playing it with every aid on.

## Risks

- **Written notation from MIDI may read poorly** on dense pieces. Part 2 is
  judged on real songs before part 3 removes the old view.
- **Playback painting:** the prototype reached about 24 fps on La Campanella with
  all aids on, on a loaded machine. Only nearby systems should be drawn.
- **Download size:** the Verovio script is about 8 MB before compression. It is
  fetched once, on first use of the sheet.
