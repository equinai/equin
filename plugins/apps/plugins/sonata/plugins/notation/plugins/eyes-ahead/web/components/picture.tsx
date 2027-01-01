import {
  PictureNote,
  PictureStaff,
  SHEET_COLORS,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";

export const eyesAheadPicture = (
  <>
    <PictureStaff />
    <PictureNote x={28} y={17} />
    <PictureNote x={36} y={13} />
    <rect y={4} width={21} height={22} fill={SHEET_COLORS.paper} />
    <path
      d="M0 9h21M0 13h21M0 17h21M0 21h21"
      stroke="currentColor"
      strokeWidth={0.6}
      opacity={0.45}
    />
    <rect
      x={5}
      y={4}
      width={6}
      height={22}
      rx={2}
      fill={SHEET_COLORS.now}
      opacity={0.6}
    />
  </>
);
