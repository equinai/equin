import { MUSIC_FONT } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";

/** A staff with two flats. */
export const signaturePicture = (
  <>
    {[8, 12, 16, 20, 24].map((y) => (
      <path
        key={y}
        d={`M3 ${y}h36`}
        stroke="currentColor"
        strokeWidth={0.7}
        opacity={0.55}
      />
    ))}
    <g fontFamily={MUSIC_FONT} fontSize={16} fill="currentColor">
      <text x={6} y={20}>
        {"\uE050"}
      </text>
      <text x={20} y={16}>
        {"\uE260"}
      </text>
      <text x={27} y={10}>
        {"\uE260"}
      </text>
    </g>
  </>
);

/** A natural beside a falling note. */
export const outsidePicture = (
  <>
    <rect x={23} y={5} width={9} height={22} rx={2.5} fill="#6cb8f0" />
    <text
      x={12}
      y={20}
      fontFamily={MUSIC_FONT}
      fontSize={24}
      fill="currentColor"
    >
      {"\uE261"}
    </text>
  </>
);
