import type { ReactNode } from "react";
import type {
  PlacedNote,
  Sheet,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import { useCursorSelector } from "@plugins/apps/plugins/sonata/plugins/session/web";
import { defineScopedStore } from "@plugins/primitives/plugins/scope/plugins/scoped-store/web";
import type { NotePaint } from "./internal/note-paint";
import { momentAt } from "./internal/moments";
import { useLineMoment, type SheetLine } from "./sheet-line";

/** Where the pointer is on a line, in its sheet units. */
export interface SheetPointer {
  readonly line: SheetLine;
  readonly x: number;
  readonly y: number;
  /** Whether a learning aid is on, by its id. */
  readonly isOn: (aid: string) => boolean;
  /**
   * An aid ahead has explained the sign pointed at: what is left to say is which
   * notes are there, not what line or space that height is.
   */
  readonly explained: boolean;
}

/** One key a keyboard on the sheet lights. */
export interface KeyLight {
  readonly midi: number;
  /** As the sheet spells it (`SheetNote.diatonic`, `.alter`). */
  readonly diatonic: number;
  readonly alter: number;
  readonly staff: number;
  /** Steps an octave sign moves it from the place it is printed at. */
  readonly octaveShift: number;
  readonly color: string;
  /** `soft` beside the one meant, `ring` for a pitch no note is printed on. */
  readonly look: "full" | "soft" | "ring";
}

/** What a line's keyboards show. */
export type LineKeys =
  | {
      readonly kind: "notes";
      /** Where the clef and the key are read. */
      readonly x: number;
      /** `useLineKeys` gives the brightest first: two may be on one key. */
      readonly lights: readonly KeyLight[];
    }
  /** What a key signature alters, in every octave, on every line. */
  | { readonly kind: "signature"; readonly x: number; readonly fifths: number };

/**
 * What an aid makes of the place pointed at. The sheet draws it: an aid that
 * reads the pointer answers with data and draws nothing of its own.
 */
export interface SheetReading {
  /** Two readings with the same id are one: nothing is drawn anew. */
  readonly id: string;
  /**
   * It is about a sign by the notes, not about the notes: the next aid that
   * answers is heard too. Its words go under these, its drawing with this one's,
   * and the keys and notes it lights are lit.
   */
  readonly beside?: true;
  /** The keys lit instead of those of the notes sounding. */
  readonly keys?: LineKeys;
  /** `paint` and `under` are asked of every line on screen, not this one only. */
  readonly everyLine?: true;
  /** Notes drawn otherwise, by id. */
  readonly paint?: (line: SheetLine) => ReadonlyMap<string, NotePaint>;
  /** SVG behind the ink, in sheet units. */
  readonly under?: (line: SheetLine) => ReactNode;
  /** A box of words. */
  readonly tip?: {
    readonly content: ReactNode;
    /** In sheet units; its middle, or its left edge. */
    readonly x: number;
    readonly align: "center" | "start";
    /**
     * Its bottom edge: over the whole line (under it when the stage has no
     * room there but on the notes), or at a height of it.
     */
    readonly above: "line" | number;
  };
}

/** What is pointed at on one sheet: at most one reading at a time. */
export const sheetReading = defineScopedStore<{
  line: number;
  sheet: Sheet;
  reading: SheetReading;
} | null>(null);

/** The reading `line` has a part in, `null` when none. */
export function useLineReading(
  line: SheetLine,
): { reading: SheetReading; own: boolean } | null {
  const { index, sheet } = line;
  return sheetReading.useSelector(
    (s) =>
      s === null ||
      s.sheet !== sheet ||
      (s.line !== index && !s.reading.everyLine)
        ? null
        : { reading: s.reading, own: s.line === index },
    [index, sheet],
    (a, b) => a?.reading === b?.reading && a?.own === b?.own,
  );
}

const placesBySheet = new WeakMap<Sheet, ReadonlyMap<string, PlacedNote>>();
/** Where each note of a sheet stands, whatever its line. */
function placesOf(sheet: Sheet): ReadonlyMap<string, PlacedNote> {
  let places = placesBySheet.get(sheet);
  if (places === undefined) {
    places = new Map(
      sheet.systems.flatMap((s) => s.notes.map((n) => [n.note.id, n])),
    );
    placesBySheet.set(sheet, places);
  }
  return places;
}

/** The key of a printed note, in its track's colour. */
export function keyLightOf(
  line: SheetLine,
  { note, written }: PlacedNote,
  look: KeyLight["look"] = "full",
): KeyLight {
  return {
    midi: note.midi,
    diatonic: note.diatonic,
    alter: note.alter,
    staff: note.staff,
    octaveShift: note.diatonic - written,
    color: line.colorOf(note.staff),
    look,
  };
}

const LOOKS: readonly KeyLight["look"][] = ["full", "soft", "ring"];

/** Whether `line` is played or pointed at: the others' strips stand back. */
export function useLineBright(line: SheetLine): boolean {
  const played = useLineMoment(line) !== null;
  return useLineReading(line)?.reading.keys !== undefined || played;
}

/**
 * The keys a keyboard drawn for `line` lights: those pointed at, else those of
 * the notes sounding. `bright` as `useLineBright`.
 */
export function useLineKeys(line: SheetLine): {
  keys: LineKeys;
  bright: boolean;
} {
  const { moments, index, soundingAt, sheet, system } = line;
  const reading = useLineReading(line);
  const pointed = reading?.reading.keys;
  const moment = useLineMoment(line);
  const sounding = useCursorSelector(
    (beat, position) =>
      position.rest > 0 || moments[momentAt(moments, beat)]?.line !== index
        ? []
        : soundingAt(beat),
    [moments, index, soundingAt],
    (a, b) => a.length === b.length && a.every((s, i) => s === b[i]),
  );
  if (pointed !== undefined)
    return {
      bright: true,
      keys: {
        ...pointed,
        // Another line's place says nothing of the clefs of this one.
        x: reading!.own ? pointed.x : system.musicX,
        ...(pointed.kind === "notes" && {
          lights: pointed.lights.toSorted(
            (a, b) => LOOKS.indexOf(a.look) - LOOKS.indexOf(b.look),
          ),
        }),
      } as LineKeys,
    };
  const places = placesOf(sheet);
  return {
    keys: {
      kind: "notes",
      x: moment?.x0 ?? system.musicX,
      lights: sounding.flatMap((s) => {
        const placed = places.get(s.note.id);
        return placed === undefined ? [] : [keyLightOf(line, placed)];
      }),
    },
    bright: moment !== null,
  };
}
