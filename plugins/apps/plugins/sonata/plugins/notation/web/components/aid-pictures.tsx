import { SHEET_COLORS } from "../sheet-colors";

// What the aids' pictures are drawn with, from proto-1798804415-u92s0x: a 42 by
// 32 box of white paper.

/** A hand's colour in the pictures: the tracks' own are the song's. */
export const PICTURE_HANDS = { right: "#2f7df6", left: "#12a150" } as const;

/** A few staff lines. */
export function PictureStaff() {
  return [9, 13, 17, 21].map((y) => (
    <path
      key={y}
      d={`M0 ${y}h42`}
      stroke="currentColor"
      strokeWidth={0.6}
      opacity={0.55}
    />
  ));
}

export function PictureNote({
  x,
  y,
  color = "currentColor",
}: {
  x: number;
  y: number;
  color?: string;
}) {
  return (
    <ellipse
      cx={x}
      cy={y}
      rx={3}
      ry={2.2}
      fill={color}
      transform={`rotate(-20 ${x} ${y})`}
    />
  );
}

export const bandPicture = (
  <>
    <rect
      x={15}
      y={3}
      width={11}
      height={25}
      rx={2.5}
      fill={SHEET_COLORS.now}
      opacity={0.6}
    />
    <PictureStaff />
    <PictureNote x={8} y={17} />
    <PictureNote x={20.5} y={13} />
    <PictureNote x={20.5} y={21} />
    <PictureNote x={34} y={11} />
  </>
);

export const followPicture = (
  <>
    <g transform="translate(0 -4) scale(1 .6)">
      <PictureStaff />
    </g>
    <g transform="translate(0 13) scale(1 .6)">
      <PictureStaff />
    </g>
    <path
      d="M36 9v13m-4-4l4 4 4-4"
      stroke={SHEET_COLORS.now}
      strokeWidth={2}
      fill="none"
    />
  </>
);
