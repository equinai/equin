import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { useMarksInForce } from "../use-roll-marks";
import { useRollMarksHere } from "./roll-marks";

/** Px to the lane's edge, and to what covers its top. */
const EDGE = 12;

/** What the marks keep standing at the top right of the lane, `top` px down. */
export function RollCorner({ top }: { top: number }) {
  const roll = useRollMarksHere();
  const marks = useMarksInForce();
  if (roll === null) return null;
  const { ink, ground } = roll;
  return (
    <Placed
      x={{ end: EDGE }}
      y={{ start: top + EDGE }}
      layer="float"
      decorative
    >
      <Stack gap="xs" align="end">
        {marks.map(
          ({ id, corner: Corner }) =>
            Corner && <Corner key={id} ink={ink} ground={ground} />,
        )}
      </Stack>
    </Placed>
  );
}
