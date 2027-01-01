import {
  mixed,
  PictureNote,
  PictureStaff,
  SHEET_COLORS,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";

const { neutral, ink } = SHEET_COLORS;

export const blackKeysPicture = (
  <>
    <PictureStaff />
    <PictureNote x={14} y={17} color={mixed(neutral, 58, ink)} />
    <PictureNote x={29} y={13} />
  </>
);

export const signaturePicture = (
  <>
    <rect y={7} width={42} height={4} fill={neutral} opacity={0.16} />
    <rect y={17.2} width={42} height={4} fill={neutral} opacity={0.16} />
    <PictureStaff />
    <text x={3} y={13} fontSize={12} fill={neutral}>
      ♯
    </text>
    <PictureNote x={28} y={9} />
  </>
);
