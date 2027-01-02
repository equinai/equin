# Playing what a MusicXML score prints

## Context

The user heard two bars of Chopin's Ballade 1 played wrong (bars 7 and 27: fixed
in this branch, unpushed), then a third: the **tr** of bar 25 is not played. They
asked for an audit of every standard symbol. The importer
(`sources/plugins/musicxml/shared/parse.ts`) reads pitches, lengths and the
basics, and ignores nearly every sign that says *how* to play them.

Sources: the W3C MusicXML 4.0 element reference, and the 9 documents stored in the
library (some are the same piece twice). The spec mostly describes the *sign* and
says nothing about its sound (staccato, fermata, tenuto, arpeggiate, wedge: no
timing or loudness). Values marked † are therefore ours, from common practice.

## Audit

"Uses" = occurrences in the stored documents.

| Sign | Uses | Now | Should play as |
|---|---|---|---|
| `trill-mark`, `wavy-line` | 6 / 4 | nothing | main and upper neighbour alternating, from the main note (spec default), 80 ms a strike†, until the note ends or its printed closing notes begin |
| `inverted-mordent` (no line), `shake` | 2 / 0 | only if hidden notes spell it out | main, upper, main |
| `mordent` (vertical line) | 0 | nothing | main, lower, main (the spec names the sign, not the direction†) |
| `turn`, `inverted-turn`, `delayed-*`, `vertical-*` | 0 | nothing | upper, main, lower, main; inverted from below; delayed: at the note's end |
| `schleifer`, `haydn` | 0 | nothing | slide up from two steps below†; as a turn† |
| `accidental-mark` | 0 | nothing | alters the ornament's neighbour† |
| `tremolo` single / start-stop | 0 | nothing | note repeated / two notes alternating, at the marks' note value |
| `grace` | 28 in the Ballade | **fixed in this branch** | on the beat; `steal-time-previous` = before it |
| `arpeggiate` | 66 | **fixed in this branch** | rolled, lowest to highest |
| `glissando`, `slide` | 0 | nothing | the notes in between, over the end of the first note |
| `staccato` | 549 | nothing | half length† |
| `staccatissimo`, `spiccato` | 0 | nothing | quarter length† |
| `detached-legato` | 0 | nothing | three quarters† |
| `tenuto` | 0 | nothing | full length (already so) |
| `accent` / `strong-accent` / `soft-accent` | 192 / 33 / 0 | nothing | louder: +15 / +25 / +8 velocity† |
| `breath-mark`, `caesura` | 0 | nothing | the note ends early; caesura also pauses† |
| `fermata` | 22 | nothing | the tempo drops so the held note lasts 1.75x†, both hands |
| `sf`, `sfz`, `fz`, `rfz`, … | 13 `sf`, 9 `fz` | **wrong**: everything after stays loud | that beat only, then the former level |
| `fp`, `sfp` | 0 | **wrong**: stays at one level | loud on that beat, then soft |
| `p` … `f`, `sound dynamics` | 117 marks, 61 sounds | right | |
| `wedge` (hairpins) | 105 | nothing | level ramps to the next mark, or one step when none follows† |
| `cresc.`, `dim.` words + `dashes` | ~60 / 44 | nothing | as a hairpin, over their dashes or to the next mark† |
| `pedal` (start, stop, change, …), `sound damper-pedal` | 603 starts | nothing | the damper pedal, for every staff of the part |
| `sound tempo`, `metronome` | 22 / 6 | right | |
| `rall.`, `accel.`, `a tempo` words | ~45 | nothing | gradual tempo change; the amount is pure taste |
| `octave-shift` | 76 | right | `<pitch>` is already the sounding one |
| repeats, endings, `tie`, `tuplet`, `transpose`, `swing` | | right | |
| `dacapo`, `dalsegno`, `tocoda` | 0 | import refused, saying why | jumps in the played order |
| `note@attack`, `release`, `time-only` | 0 | nothing | honoured as the spec says |
| `slur`, `fingering`, bowing and other `technical`, clefs, beams, `play`/`mute` | 1273 slurs | no effect | no effect on a piano |

Correction to what was reported for bar 25: its hidden notes are only the lead-in
and the closing turn. Nothing in the file writes the trill out.

## Design

**One performance field.** `Note.roll` (this branch) becomes
`Note.strikes?: readonly { after, duration, pitch, velocity }[]`: how the written
note is sounded when that is not one strike on its beat for its length.
`performScore` (`score/core/perform.ts`, already used by the audio engine and by
the falling notes) expands it. Written start, length and pitch stay as printed, so
the sheet, chord analysis and cursor do not move.

**A new `shared/perform/` beside `parse.ts`**, pure, over the merged notes:

1. `ornaments.ts`: sign to strikes. The neighbour is, first match: the
   `accidental-mark`; a hidden note one step away during the note (bar 119 gives
   its G♯ only there); an accidental in force in the bar; the key.
2. Hidden notes: for a trill the sign wins and they are dropped; for a short
   ornament they fully spell out, they win (as today).
3. Bar 25 then plays D♯ E F, the E–F trill, and the printed D♯ E to close.
4. `articulation.ts`: length and loudness of a note.
5. `dynamics.ts`: the level at a beat (marks, one-beat accents, ramps). Replaces
   the running velocity of `parse.ts`.

**Pedal** goes in `Score.pedalEvents`, which the audio, the roll's pedal lane and
the MIDI importer already use. A lift and a press on one beat are 30 ms apart,
or the former chord would ring into the new one.

**Fermata** is a tempo event, so every display and the cursor follow it with no
change. It changes a song's length: `duration_sec` of already imported songs is
recomputed on next import only, unless backfilled by a job (to do in this work).

## Order of work

One conversation, each step tested and listened to before the next:

1. Strikes and ornaments (bar 25). Tremolo and glissando use the same field.
2. `sf` fix, hairpins, accents, staccato.
3. Pedal.
4. Fermata, breath, caesura, `attack` / `release` / `time-only`, duration backfill.

Left out: `rall.` / `accel.` words (taste, not notation) and D.C./D.S. jumps (no
stored score has one, and the import says so).

## Verification

- Unit tests per sign in `parse.test.ts` and `perform.test.ts`.
- Each stored document parsed before and after: printed starts, pitches and
  lengths must be identical; only strikes, velocity, pedal and tempo may differ.
- In the browser, log the sampler's strikes for bars 7, 25, 27, 119 and 179.
- The user listens: trill speed, staccato length and pedal are judged by ear.
