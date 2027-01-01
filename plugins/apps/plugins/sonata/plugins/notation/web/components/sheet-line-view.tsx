import type { MouseEvent, PointerEvent } from "react";
import {
  useCursorApi,
  useSession,
} from "@plugins/apps/plugins/sonata/plugins/session/web";
import { SheetInk } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/web";
import type { SheetLine } from "../sheet-line";
import type { SheetAid } from "../use-sheet-aids";
import { momentNear } from "../internal/moments";
import { readAids } from "../internal/read-aids";
import { sheetReading } from "../sheet-reading";
import { SoundingNotes } from "./painted-notes";
import { ReadingTip, ReadingUnder } from "./reading-layers";

/** One line of music with the layers of the aids in force. A click seeks. */
export function SheetLineView({
  line,
  aids,
}: {
  line: SheetLine;
  aids: readonly SheetAid[];
}) {
  const pointed = sheetReading.useStoreApi();
  const cursor = useCursorApi();
  const { seekTo } = useSession();
  /** The place under the pointer, in sheet units. */
  const placeOf = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0) return null;
    // The box may be drawn scaled (the mini player).
    const unit = e.currentTarget.offsetWidth / box.width / line.scale;
    return {
      x: (e.clientX - box.left) * unit - line.gutter,
      y: (e.clientY - box.top) * unit + line.system.top,
    };
  };
  const seek = (e: MouseEvent<HTMLDivElement>) => {
    const place = placeOf(e);
    if (place === null) return;
    const moment = momentNear(
      line.moments,
      line.index,
      place.x,
      cursor.getBeat(),
    );
    if (moment !== null) seekTo(moment.beat);
  };
  const read = (e: PointerEvent<HTMLDivElement>) => {
    const place = placeOf(e);
    const taken =
      e.target instanceof Element &&
      e.target.closest("[data-takes-pointer]") !== null;
    const reading =
      place === null || taken ? null : readAids(aids, { line, ...place });
    pointed.setState((was) =>
      reading === null
        ? null
        : was?.reading.id === reading.id &&
            was.line === line.index &&
            was.sheet === line.sheet
          ? was
          : { line: line.index, sheet: line.sheet, reading },
    );
  };
  // A strip falling onto another stands between it and the line.
  const strips = [
    ...aids.filter((a) => a.needs !== undefined),
    ...aids.filter((a) => a.needs === undefined),
  ];
  return (
    <div data-sheet-line={line.index}>
      <div
        className="sonata-sheet-line"
        onClick={seek}
        onPointerMove={read}
        onPointerLeave={() => pointed.setState(null)}
      >
        <SheetInk
          system={line.system}
          scale={line.scale}
          gutter={line.gutter}
          under={
            <>
              {aids.map(
                (a) =>
                  a.under !== undefined && <a.under key={a.id} line={line} />,
              )}
              <ReadingUnder line={line} />
              {aids.some((a) => a.lightsNotes) && <SoundingNotes line={line} />}
            </>
          }
          over={aids.map(
            (a) => a.over !== undefined && <a.over key={a.id} line={line} />,
          )}
        />
        <ReadingTip line={line} />
      </div>
      {strips.map(
        ({ id, below }) =>
          below !== undefined && (
            <div key={id} style={{ height: below.height }}>
              <below.component line={line} />
            </div>
          ),
      )}
    </div>
  );
}
