import {
  MUSIC_FONT,
  WORDS_FONT,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";

/** A crescendo that opens upwards, from p to f. */
export const loudnessPicture = (
  <>
    <rect x={6} y={6} width={9} height={20} rx={2.5} fill="#a2e55b" />
    <path
      d="M23 11L28 19L33 11"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinejoin="round"
      strokeLinecap="round"
    />
    <g
      fontFamily={MUSIC_FONT}
      fontSize={17}
      fill="currentColor"
      textAnchor="middle"
    >
      <text x={28} y={28}>
        {"\uE520"}
      </text>
      <text x={28} y={9}>
        {"\uE522"}
      </text>
    </g>
  </>
);

/** A word at the left of the notes. */
export const tempoPicture = (
  <>
    <rect x={31} y={5} width={7} height={22} rx={2.5} fill="#a2e55b" />
    <text
      x={4}
      y={21}
      fontFamily={WORDS_FONT}
      fontStyle="italic"
      fontSize={15}
      fill="currentColor"
    >
      rit.
    </text>
  </>
);
