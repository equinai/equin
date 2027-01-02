import { Fragment } from "react";
import type { RollSign } from "../roll-sign";
import { useRollMarksHere } from "./roll-marks";
import "./roll-marks.css";

/** The signs behind the notes, or over them: inside a layer that scrolls. */
export function RollSignLayer({ layer }: { layer: RollSign["layer"] }) {
  const signs = useRollMarksHere()?.drawn.filter((s) => s.layer === layer);
  if (signs === undefined || signs.length === 0) return null;
  return (
    <svg className="sonata-roll-signs" data-roll-signs={layer} aria-hidden>
      {signs.map((s) => (
        <Fragment key={s.key}>{s.drawing}</Fragment>
      ))}
    </svg>
  );
}
