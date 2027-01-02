import type { ReactNode } from "react";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { Layer } from "@plugins/primitives/plugins/css/plugins/layer/web";
import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";
import { rollColumn } from "../internal/roll-space";
import { useMarksInForce } from "../use-roll-marks";
import { useRollMarksHere } from "./roll-marks";
import "./roll-marks.css";

/** Px what stands at the foot takes, and from it to the landing line. */
const FOOT = 42;
const EDGE = 4;
/** Px of the lane's top that the player's bars cover. */
const rollTop = defineScriptVar({ name: "--roll-top", reach: "self" });

/**
 * Around the column's scroll layer: its signs fade out above the foot, and under
 * what stands in the corner, `top` px down.
 */
export function RollColumn({
  top,
  children,
}: {
  top: number;
  children: ReactNode;
}) {
  return (
    <Layer
      decorative
      className="sonata-roll-column"
      style={rollTop.style(`${top}px`)}
    >
      {children}
    </Layer>
  );
}

/** What the marks keep standing at the foot of the loudness column. */
export function RollFoot() {
  const roll = useRollMarksHere();
  const marks = useMarksInForce();
  const column = roll && rollColumn(roll.projection.viewport.width);
  if (!roll || !column) return null;
  const { ink, ground } = roll;
  return (
    <Placed
      x={{ start: column.x, size: column.width }}
      y={{ end: EDGE, size: FOOT }}
      layer="float"
      decorative
    >
      <Center className="h-full">
        {marks.map(
          ({ id, foot: Foot }) =>
            Foot && <Foot key={id} ink={ink} ground={ground} />,
        )}
      </Center>
    </Placed>
  );
}
