// The two aids' pictures, from proto-1798804415-u92s0x.

const NOW = "#ffb020";

const LINES = [9, 13, 17, 21].map((y) => (
  <path
    key={y}
    d={`M0 ${y}h42`}
    stroke="currentColor"
    strokeWidth={0.6}
    opacity={0.55}
  />
));

function Head({ x, y }: { x: number; y: number }) {
  return (
    <ellipse
      cx={x}
      cy={y}
      rx={3}
      ry={2.2}
      fill="currentColor"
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
      fill={NOW}
      opacity={0.6}
    />
    {LINES}
    <Head x={8} y={17} />
    <Head x={20.5} y={13} />
    <Head x={20.5} y={21} />
    <Head x={34} y={11} />
  </>
);

export const followPicture = (
  <>
    <g transform="translate(0 -4) scale(1 .6)">{LINES}</g>
    <g transform="translate(0 13) scale(1 .6)">{LINES}</g>
    <path d="M36 9v13m-4-4l4 4 4-4" stroke={NOW} strokeWidth={2} fill="none" />
  </>
);
