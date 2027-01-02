import { MUSIC_FONT } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";

/** A short note and its dot, and an accented one. */
export const articulationPicture = (
  <>
    <g fill="#a2e55b">
      <rect x={8} y={9} width={9} height={9} rx={2.5} />
      <rect x={25} y={3} width={9} height={15} rx={2.5} />
    </g>
    <circle cx={12.5} cy={24} r={2.6} fill="currentColor" />
    <path
      d="M24 22L29.5 27.5L35 22"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      strokeLinecap="round"
    />
  </>
);

/** A trill beside its note. */
export const ornamentsPicture = (
  <>
    <rect x={25} y={4} width={9} height={24} rx={2.5} fill="#a2e55b" />
    <text
      x={7}
      y={21}
      fontFamily={MUSIC_FONT}
      fontSize={32}
      fill="currentColor"
    >
      {"\uE566"}
    </text>
  </>
);

/** Two melodies of a hand, each in its colour. */
export const secondVoicePicture = (
  <>
    <g fill="#4fcfa4">
      <rect x={6} y={4} width={8} height={24} rx={2.5} />
    </g>
    <g fill="#a2e55b">
      <rect x={18} y={17} width={8} height={11} rx={2.5} />
      <rect x={28} y={4} width={8} height={11} rx={2.5} />
    </g>
  </>
);
