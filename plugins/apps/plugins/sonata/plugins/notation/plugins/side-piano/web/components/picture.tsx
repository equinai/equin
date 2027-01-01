import {
  PICTURE_HANDS,
  PictureNote,
  PictureStaff,
  SHEET_COLORS,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";

export const sidePianoPicture = (
  <>
    {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
      <rect
        key={i}
        x={2}
        y={3 + i * 3.3}
        width={14}
        height={3.3}
        fill={i === 3 ? PICTURE_HANDS.right : SHEET_COLORS.whiteKey}
        stroke="#9995"
        strokeWidth={0.5}
      />
    ))}
    {[1, 2, 4, 5, 6].map((i) => (
      <rect
        key={i}
        x={2}
        y={2 + i * 3.3}
        width={8}
        height={2}
        fill={SHEET_COLORS.blackKey}
      />
    ))}
    <g transform="translate(19 0)">
      <PictureStaff />
    </g>
    <PictureNote x={33} y={14.6} />
  </>
);
