import {
  PICTURE_HANDS,
  PictureNote,
  PictureStaff,
  SHEET_COLORS,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";

const { right } = PICTURE_HANDS;
const { neutral } = SHEET_COLORS;

/** The arrow of the pointer, its tip at (x, y). */
function Arrow({ x, y }: { x: number; y: number }) {
  return <path d={`M${x} ${y}l2 9 2.4-3 4 0z`} fill="currentColor" />;
}

export const namePicture = (
  <>
    <PictureStaff />
    <PictureNote x={21} y={13} color={right} />
    <Arrow x={25} y={18} />
  </>
);

export const togetherPicture = (
  <>
    <PictureStaff />
    <path d="M21 5v16" stroke="currentColor" />
    {[21, 17, 13].map((y) => (
      <PictureNote key={y} x={18} y={y} color={right} />
    ))}
    <Arrow x={27} y={18} />
  </>
);

export const signatureNotesPicture = (
  <>
    <PictureStaff />
    <text x={4} y={14} fontSize={14} fill={neutral}>
      ♭
    </text>
    <text x={10} y={19} fontSize={14} fill={neutral}>
      ♭
    </text>
    <PictureNote x={25} y={13} color={neutral} />
    <PictureNote x={35} y={17} />
    <Arrow x={14} y={20} />
  </>
);
