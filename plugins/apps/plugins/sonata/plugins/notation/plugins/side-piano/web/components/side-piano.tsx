import { Fragment, memo, useMemo } from "react";
import { STAFF_STEP } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import {
  mixed,
  SHEET_COLORS,
  useLineKeys,
  type SheetLayerProps,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";
import {
  sideKeys,
  type SideLight,
  type SideStaff,
} from "../internal/side-keys";
import "./side-piano.css";

/** In the gutter before the line, in sheet units. */
const KEY = { x: -1230, length: 720, black: 440 };
/** Right edge of the names. */
const NAME_X = KEY.x - 50;

/** The keys at rest. Compared by what they are: the lights change more often. */
const Keys = memo(
  function Keys({ top, rows, black }: KeysProps) {
    const y = (row: number) => top + (row - 0.5) * STAFF_STEP;
    return black ? (
      <path
        fill={SHEET_COLORS.blackKey}
        d={rows
          .map((r) => `M${KEY.x} ${y(r) - 29}h${KEY.black}v58h${-KEY.black}z`)
          .join("")}
      />
    ) : (
      <path
        stroke={SHEET_COLORS.whiteKeyEdge}
        strokeWidth={9}
        fill={SHEET_COLORS.whiteKey}
        d={rows
          .map((r) => `M${KEY.x} ${y(r)}h${KEY.length}v90h${-KEY.length}z`)
          .join("")}
      />
    );
  },
  (a, b) =>
    a.top === b.top && a.black === b.black && a.rows.join() === b.rows.join(),
);

interface KeysProps {
  top: number;
  rows: readonly number[];
  black: boolean;
}

/** Every row of a staff's keys: one white key each. */
const whites = ({ first, last }: SideStaff): number[] =>
  Array.from({ length: last - first + 1 }, (_, i) => first + i);

function Lit({ top, light }: { top: number; light: SideLight }) {
  const { row, off, black, color, look } = light;
  const y = top + (row + off) * STAFF_STEP;
  const ring = look === "ring";
  const height = black ? 72 : 84;
  return (
    <rect
      data-key-lit={light.name ?? ""}
      data-look={look}
      x={KEY.x}
      y={y - height / 2}
      width={black ? KEY.black + 20 : KEY.length}
      height={height}
      rx={black ? 12 : 0}
      stroke={ring ? color : undefined}
      strokeWidth={24}
      fill={
        look === "full"
          ? color
          : mixed(color, ring ? 14 : 50, SHEET_COLORS.whiteKey)
      }
    />
  );
}

/**
 * A piano standing beside the staff: each line and space has its white key
 * level with it, so where a note is printed is where it is played.
 */
export function SidePiano({ line }: SheetLayerProps) {
  const { system } = line;
  const { keys, bright } = useLineKeys(line);
  const staves = useMemo(
    () => sideKeys(system, keys, SHEET_COLORS.neutral),
    [system, keys],
  );
  return (
    <g
      className="sonata-sheet-side-piano"
      data-bright={bright ? "" : undefined}
      aria-hidden
    >
      {staves.map((staff) => {
        const { top, lights, octaves } = staff;
        const text = (row: number) => top + row * STAFF_STEP;
        return (
          <g key={staff.staff}>
            {[false, true].map((black) => (
              <Fragment key={String(black)}>
                <Keys
                  top={top}
                  rows={black ? staff.blacks : whites(staff)}
                  black={black}
                />
                {lights
                  .filter((l) => l.black === black)
                  .map((l) => (
                    <Lit key={l.row + l.off} top={top} light={l} />
                  ))}
              </Fragment>
            ))}
            {octaves.map(({ row, octave }) => (
              <text
                key={row}
                x={NAME_X}
                y={text(row) + 58}
                fill={SHEET_COLORS.dim}
              >
                C{octave}
              </text>
            ))}
            {lights.map(
              ({ row, off, name, color }) =>
                name !== null && (
                  <text
                    key={row + off}
                    data-lit=""
                    x={NAME_X}
                    y={text(row) + 66}
                    fill={color}
                  >
                    {name}
                  </text>
                ),
            )}
          </g>
        );
      })}
    </g>
  );
}
