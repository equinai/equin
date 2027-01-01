import { useEffect, useRef } from "react";
import { useCursorSelector } from "@plugins/apps/plugins/sonata/plugins/session/web";
import {
  paintNotes,
  type NotePaint,
  type PaintRank,
} from "../internal/note-paint";
import type { SheetLine } from "../sheet-line";

/**
 * Paints printed notes of `line`, by note id, for as long as it is mounted in
 * one of its layers. `notes` is compared by identity: keep it between renders.
 */
export function PaintedNotes({
  line: { system },
  rank,
  notes,
}: {
  line: SheetLine;
  rank: PaintRank;
  notes: ReadonlyMap<string, NotePaint>;
}) {
  const ref = useRef<SVGGElement>(null);
  useEffect(() => {
    const svg = ref.current?.ownerSVGElement;
    return svg ? paintNotes(svg, rank, notes) : undefined;
  }, [system, rank, notes]);
  return <g ref={ref} />;
}

/** The notes of `line` while they sound, each in its track's colour. */
export function SoundingNotes({ line }: { line: SheetLine }) {
  const { soundingAt, colorOf, system } = line;
  const notes = useCursorSelector(
    (beat, position): ReadonlyMap<string, NotePaint> =>
      new Map(
        position.rest > 0
          ? []
          : soundingAt(beat).map((s) => [
              s.note.id,
              { color: colorOf(s.note.staff) },
            ]),
      ),
    [soundingAt, colorOf, system],
    (a, b) => a.size === b.size && [...a.keys()].every((id) => b.has(id)),
  );
  return <PaintedNotes line={line} rank="sounding" notes={notes} />;
}
