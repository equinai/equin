import { STAFF_STEP } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import {
  keyLightOf,
  mixed,
  SHEET_COLORS,
  type NotePaint,
  type SheetLine,
  type SheetPointer,
  type SheetReading,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { pointedAt, type Pointed, type PointedSpot } from "../internal/read";
import { NotesTip, SignatureTip, SpotTip } from "./tips";
import "./hover.css";

type PointedNotes = Extract<Pointed, { kind: "notes" }>;
type PointedSignature = Extract<Pointed, { kind: "signature" }>;

/** What the three aids answer the sheet: each is on or off in `at.isOn`. */
export function readPointer(at: SheetPointer): SheetReading | null {
  const pointed = pointedAt(at);
  if (pointed === null) return null;
  switch (pointed.kind) {
    case "signature":
      return signatureReading(at.line, pointed);
    case "notes":
      return notesReading(at.line, pointed);
    case "spot":
      return spotReading(at.line, pointed.x, pointed.spot);
  }
}

function notesReading(
  line: SheetLine,
  { notes, focus, spot }: PointedNotes,
): SheetReading {
  const left = Math.min(...notes.map((n) => n.x));
  const right = Math.max(...notes.map((n) => n.x + n.w));
  const lights = notes.map((n) =>
    keyLightOf(line, n, focus === null || n === focus ? "full" : "soft"),
  );
  return {
    id: JSON.stringify([
      notes.map((n) => n.note.id),
      focus?.note.id,
      spot && spotId(spot),
    ]),
    keys: {
      kind: "notes",
      x: left,
      lights:
        spot === null || lights.some((l) => l.midi === spot.midi)
          ? lights
          : [...lights, spotLight(line, spot)],
    },
    paint: () =>
      new Map(
        notes.map((n): [string, NotePaint] => {
          const color = line.noteColor(n.note);
          const quiet = focus !== null && n !== focus;
          return [
            n.note.id,
            { color: quiet ? mixed(color, 55, SHEET_COLORS.paper) : color },
          ];
        }),
      ),
    under: spot === null ? undefined : () => spotRow(line, spot),
    tip: {
      content: <NotesTip notes={notes} focus={focus} spot={spot} />,
      x: (left + right) / 2,
      align: "center",
      above: "line",
    },
  };
}

function spotReading(
  line: SheetLine,
  x: number,
  spot: PointedSpot,
): SheetReading {
  return {
    // The box moves along with the pointer, in steps.
    id: JSON.stringify([spotId(spot), Math.round(x / 400)]),
    keys: { kind: "notes", x, lights: [spotLight(line, spot)] },
    under: () => spotRow(line, spot),
    tip: {
      content: <SpotTip spot={spot} />,
      x: x + 14 / line.scale,
      align: "start",
      above: spot.y - 12 / line.scale,
    },
  };
}

function signatureReading(
  line: SheetLine,
  { key }: PointedSignature,
): SheetReading {
  const { fifths, x } = key;
  return {
    id: JSON.stringify(["signature", fifths, x]),
    everyLine: true,
    keys: { kind: "signature", x, fifths },
    paint: ({ system }) =>
      new Map(
        system.notes.map((n): [string, NotePaint] => [
          n.note.id,
          n.keyed === fifths
            ? { color: SHEET_COLORS.neutral }
            : { faint: true },
        ]),
      ),
    under: () => <g className="sonata-sheet-signature-read" />,
    tip: {
      content: <SignatureTip fifths={fifths} />,
      x,
      align: "start",
      // Whichever staff is pointed at: over music it would hide the first notes.
      above: line.system.staves[0]!.top - 250,
    },
  };
}

const spotId = ({ staff, row, midi }: PointedSpot) => [staff, row, midi];

/** The key a line or a space is: no note is there, so it is only outlined. */
function spotLight(line: SheetLine, spot: PointedSpot) {
  const { midi, diatonic, alter, staff, octaveShift } = spot;
  return {
    midi,
    diatonic,
    alter,
    staff,
    octaveShift,
    color: line.staffColor(staff),
    look: "ring",
  } as const;
}

/** The line or the space itself, from end to end. */
function spotRow(line: SheetLine, { y, staff }: PointedSpot) {
  return (
    <rect
      x={0}
      y={y - STAFF_STEP / 2}
      width={line.system.width}
      height={STAFF_STEP}
      fill={line.staffColor(staff)}
      fillOpacity={0.13}
      data-sheet-spot=""
    />
  );
}
