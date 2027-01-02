# Sonata: sheet-music marks on the piano roll

Task: `task-1798841566-499oaw`. Look and wording: prototype `proto-1798842074-52ozdh`, default options.
Paths below are under `plugins/apps/plugins/sonata/plugins/` unless they start with `research/`.

## Context

The piano roll shows which key and when. A printed score also says how loud, what is joined, how each note is
touched, which notes belong to which melody, and what key you are in. The user reviewed a prototype that adds these
to the roll and cut it down to the essential marks. This plan brings that version to the real roll, and adds a side
panel section where each kind of mark has its own switch.

The marks come from MusicXML. MIDI, chord-grid and Ultimate Guitar songs do not carry them, except what follows from
the key alone.

## What the user gets

A new section, **Piano roll display**, in the player's side panel while the piano roll is shown, built like today's
Sheet display section: a master switch in its header (choices are kept), then one row per mark with a small picture,
a name, an (i) and a switch.

| Group | Switch | What it draws | Needs |
|---|---|---|---|
| How to play | Loudness | *p*, *mf*, *f*, *sf*, hairpins and *cresc.* / *dolce* words in a column on the right; the level in force beside the keyboard | MusicXML |
| | Slurs | A thin white arc from the first note to the last, behind the notes | MusicXML |
| | Articulation | Staccato dot and shorter bar, tenuto line, accent chevron | MusicXML |
| | Ornaments | Trill, mordent, turn, grace note, rolled chord, fermata | MusicXML |
| | Tempo words | Andante, rit., a tempo, con moto | MusicXML |
| Reading | Second voice | Its own colour for a second melody in the same hand | MusicXML |
| | Key signature | Small staff beside the key chip; its sharps or flats named on the black keys | a known key |
| | Notes outside the key | Small white ♮ ♯ ♭ beside the note | a known key |
| On hover | Explain the signs | Name in bold, then what to do at the piano | any mark |

- All are on by default. A row whose mark the open song does not have stays usable and says "Not in this song".
- The two key switches also act on MIDI songs, so **those songs change a little by default**.
- Bar numbers, the pedal line, note names and the visual effects stay where they are today.
- Left out, as decided in the prototype: fingerings, triplet brackets, rests, counting, repeat marks, overview map.

## Design

### 1. The marks travel on what already exists

No new lane on `Score`. Every step between the parser and the roll already copies notes whole (`{...n}`:
`mergeScores`, `swingScore`, `transposeScore`, `unrollLoop`) and carries annotations, so these steps need no edit.

**On the note** (`score/core/types.ts`), one optional field:

```ts
interface Note { …; signs?: NoteSigns }
interface NoteSigns {
  articulations?: readonly ("staccato" | "staccatissimo" | "tenuto" | "accent" | "marcato")[];
  ornament?: "trill" | "mordent" | "inverted-mordent" | "turn";
  grace?: readonly { interval: number; slashed: boolean }[]; // semitones from this note
  rolled?: string;        // the chord it is rolled with
  fermata?: true;
  slurs?: readonly { id: string; end: "start" | "stop" }[];
  secondVoice?: true;
}
```

Grace notes are stored as a distance from their note, so a transposed song cannot show a wrong one.

**As annotations**, for what belongs to a moment: `dynamic`, `hairpin` (start, end, direction) and `direction`
(`{ text, about: "tempo" | "expression" }`).

**Slurs** are paired when drawn, by a pure `slurSpans(score)` in `score/core`: a stop closes the latest open start
with its id on that part. Loop copies therefore pair up by themselves. An end cut off by a loop runs to the loop's edge.

Accepted limit: `swingScore` does not move annotations, so a dynamic written off the beat in a swung song sits slightly off.

### 2. Reading MusicXML (`sources/plugins/musicxml/shared/parse.ts`)

Extend `RawNote` and `MeasureContent`; the existing repeat unrolling then repeats the marks.

- `<notations>`: slur, articulations, ornaments, arpeggiate, fermata.
- `<grace>`: kept as a sign on the next main note of its voice instead of being dropped. A slur starting on a grace
  note starts on that main note. **Grace notes are drawn, not played**, as today.
- `<direction>`: dynamics, wedge, words. *cresc.* / *dim.* go to loudness, tempo terms to tempo words, others to expression.
- A merged tie keeps the signs of all its pieces; its slur end is the end of the tied note.
- `secondVoice`: within one bar of one staff, when two voices have notes, every voice but the lowest-numbered one.
  A bar with a single voice keeps the standard colour, whatever its number.
- An unpaired slur or hairpin is skipped and logged by the import, never guessed.

Scores are compiled from the stored file on load, so songs already imported get their marks without re-importing.

### 3. The section and its switches

New plugin `piano-roll/plugins/marks`, modelled on `notation/`:

- Slot `SonataRoll.Mark`: `{ id, label, group, picture, defaultOn, about, useInSong, under?, over?, column?, read? }`.
  The section and the roll name no mark. Order comes from the slot's layout file.
- Config `marksOn: boolField` and `marks: dynamicFlagsField`, options from the slot, as in `notation/shared/config.ts`.
- `Sonata.Section({ id: "roll-display", area: "player", useAvailable: roll is shown, actions: master switch })`.
- The row (picture, name, (i), switch) is moved out of `sheet-display-section.tsx` into a shared
  `primitives/plugins/display-switches`, used by both sections, rather than copied.

### 4. Drawing

- **Behind the notes** (arcs): the note canvas is transparent, so a second scrolling layer is placed under it, moved by
  the same scroll write as today's `ScrollLayer`.
- **Over the notes** (dots, chevrons, trills, accidentals, words): today's `ScrollLayer`, anchored with `Projection`.
- **Loudness column**: at the right of the notes' area, inside `notesWidth`, with no background. The HUD sits above it.
- **Only what is near the screen is mounted.** The roll's layers hold the whole song; Ballade I has 566 slurs and 459
  staccatos, and a loop repeats them. Marks are grouped by bar and mounted in a window around the cursor.
- **Bars**: staccato shortening and the second-voice colour go through `buildNoteVisuals`. The shortening lives in one
  function that `noteToRect` uses too, so the glow on a sounding note matches its bar. Sound is unchanged.
- **Colours** (`track-mixer/web/palette.ts`): add a second-voice partner next to the existing black-key partner. Exact
  values for the two default hands, derived for a colour the user picked. Black keys keep their darker shade.

  | | Standard | Black key | Second voice | Black key |
  |---|---|---|---|---|
  | Right hand | `#a2e55b` | `#7fbd3e` | `#4fcfa4` | `#339c79` |
  | Left hand | `#87aacf` | `#6489b1` | `#5f7cf0` | `#4259c0` |

- **Music font**: Leland, already shipped for the sheet, moved from `notation/plugins/engraver/web/internal/fonts` to a
  small shared plugin. The prototype used Bravura, so symbols will differ slightly in shape and match the app's sheet.
- **Narrow lanes** (mini player): below a width set while building, the loudness column and words are not drawn.

### 5. Slurs that overlap

Measured in Ballade I: 344 pairs nested, 48 partly overlapping, 63 overlapping between two voices of one hand, 25 slurs
changing voice, 8 changing staff.

- Nested: the longer arc runs outside the shorter one, as in the prototype.
- Partly overlapping: the later arc takes the next distance out, so the two stay apart and may cross once.
- Two voices in one hand: the first voice's arcs bow right, the second's bow left.
- Changing voice or staff: the arc joins its two end notes. Notes between are never claimed to be in it.

### 6. Hover

One pure lookup from pointer position to the nearest sign within 6 px, asked on pointer move, as the sheet does. The
signs take no pointer events, so dragging the roll still scrubs. Nothing is shown during a drag. On touch there is no hover.

The texts already exist in `notation/plugins/symbols/web/internal/explain.ts` and `words.ts`. They move to a shared
`sign-glossary/core` that both displays read; entries are added only for signs it lacks.

## Work split

Approved on 2027-01-02. Too much for one context, so it runs in supervisor mode:

1. **Data**: types, MusicXML parser, `slurSpans`, tests. First, since 3 needs it.
2. **Section and host**: shared switch rows, slot, config, section, the two scrolling layers with windowing, hover
   lookup, shared font and glossary. Ships with the two key marks, which need no new data. Can run beside 1.
3. **Marks**: slurs, loudness, articulation, ornaments, tempo words, second voice. After 1 and 2.
4. **Pedal from MusicXML** (approved by the user on 2027-01-02): `<pedal>` fills the existing `pedalEvents`. The pedal line then appears,
   and **songs with written pedalling will sound different**, as their notes are sustained. Ballade I has 500 pedal marks.

## Verification

- Unit tests: parser (each sign, ties, grace notes, repeats, unpaired ends), `slurSpans` with a loop, transpose and
  merge, arc distances for the nested, partly overlapping and two-voice cases, colour partners, the hover lookup.
- Existing score, MusicXML, notation, piano-roll and track-mixer suites; `./equin build` and checks.
- In a browser on the worktree build: Ballade I and Funk Piano Groove compared with the sheet view of the same bars;
  each switch off and on, the master switch, reload; a MIDI song; transpose, an A–B loop, swing, mini player, phone width.
- Frame times while playing Ballade I with all marks on, against all marks off.
- A before/after capture for review. Nothing is pushed without approval.
