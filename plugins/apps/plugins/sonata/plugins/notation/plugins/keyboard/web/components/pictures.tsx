import {
  PICTURE_HANDS,
  PictureNote,
  PictureStaff,
  SHEET_COLORS,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";

function PictureKeys({
  y,
  height,
  lit,
}: {
  y: number;
  height: number;
  lit: number;
}) {
  return (
    <>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <rect
          key={i}
          x={i * 6}
          y={y}
          width={6}
          height={height}
          fill={i === lit ? PICTURE_HANDS.right : SHEET_COLORS.whiteKey}
          stroke="#9995"
          strokeWidth={0.5}
        />
      ))}
      {[1, 2, 4, 5, 6].map((i) => (
        <rect
          key={i}
          x={i * 6 - 1.8}
          y={y}
          width={3.6}
          height={height * 0.6}
          fill={SHEET_COLORS.blackKey}
        />
      ))}
    </>
  );
}

export const keyboardPicture = (
  <>
    <g transform="translate(0 -6)">
      <PictureStaff />
      <PictureNote x={12} y={17} />
      <PictureNote x={28} y={13} />
    </g>
    <PictureKeys y={19} height={13} lit={3} />
  </>
);

export const fallingPicture = (
  <>
    <rect
      x={12}
      y={2}
      width={6}
      height={9}
      rx={1.5}
      fill={PICTURE_HANDS.left}
    />
    <rect
      x={24}
      y={7}
      width={6}
      height={12}
      rx={1.5}
      fill={PICTURE_HANDS.right}
    />
    <PictureKeys y={20} height={12} lit={4} />
  </>
);
