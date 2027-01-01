import { useRef, type MouseEvent } from "react";
import {
  useCursorApi,
  useSession,
} from "@plugins/apps/plugins/sonata/plugins/session/web";
import { SheetInk } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/web";
import type { SheetLine } from "../sheet-line";
import type { SheetAid } from "../use-sheet-aids";
import { momentNear } from "../internal/moments";
import { NoteLights } from "./note-lights";

/** One line of music with the layers of the aids in force. A click seeks. */
export function SheetLineView({
  line,
  aids,
}: {
  line: SheetLine;
  aids: readonly SheetAid[];
}) {
  const host = useRef<HTMLDivElement>(null);
  const cursor = useCursorApi();
  const { seekTo } = useSession();
  const seek = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    // The box may be drawn scaled (the mini player).
    const px =
      (e.clientX - box.left) * (e.currentTarget.offsetWidth / box.width);
    const moment = momentNear(
      line.moments,
      line.index,
      px / line.scale - line.gutter,
      cursor.getBeat(),
    );
    if (moment !== null) seekTo(moment.beat);
  };
  return (
    <div data-sheet-line={line.index}>
      <div ref={host} className="sonata-sheet-line" onClick={seek}>
        <SheetInk
          system={line.system}
          scale={line.scale}
          gutter={line.gutter}
          under={aids.map(
            (a) => a.under !== undefined && <a.under key={a.id} line={line} />,
          )}
          over={aids.map(
            (a) => a.over !== undefined && <a.over key={a.id} line={line} />,
          )}
        />
        {aids.some((a) => a.lightsNotes) ? (
          <NoteLights line={line} host={host} />
        ) : null}
      </div>
      {aids.map(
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
