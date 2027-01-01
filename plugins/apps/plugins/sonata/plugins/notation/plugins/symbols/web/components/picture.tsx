import {
  PictureStaff,
  SHEET_COLORS,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";

/** A dynamic under the staff, and the pointer asking about it. */
export const symbolsPicture = (
  <>
    <g transform="translate(0 -6)">
      <PictureStaff />
    </g>
    <rect
      x={7}
      y={17}
      width={15}
      height={13}
      rx={2.5}
      fill={SHEET_COLORS.neutral}
      opacity={0.3}
    />
    <text
      x={10}
      y={27}
      fontSize={13}
      fontStyle="italic"
      fontWeight="bold"
      fontFamily="Edwin, serif"
      fill="currentColor"
    >
      p
    </text>
    <text x={27} y={28} fontSize={13} fontWeight="bold" fill="currentColor">
      ?
    </text>
  </>
);
