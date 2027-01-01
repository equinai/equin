import { memo, useMemo } from "react";
import {
  mixed,
  SHEET_COLORS,
  useLineKeys,
  type SheetLayerProps,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";
import {
  isAccidental,
  type PitchKey,
  type PitchPlane,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { litKeys, type LitKey } from "../internal/keys";
import { useSheetPlane } from "../internal/use-sheet-plane";
import "./sheet-keyboard.css";

/** The keys' height, and the whole strip's: air above and below them. */
const KEYS = 64;
export const KEYBOARD_STRIP = 102;
/** A key narrower than this has no room for a name. */
const NAMED = 10;

const { whiteKey, whiteKeyEdge, blackKey, dim } = SHEET_COLORS;

interface Drawn {
  plane: PitchPlane;
  width: number;
}

/** A key's outline: square where the notes land, round at the front. */
function outline(key: PitchKey, width: number): string {
  const w = key.width * width;
  const h = key.height * KEYS;
  const r = isAccidental(key.pitch) ? 3 : 4;
  const x = (key.center - key.width / 2) * width;
  return `M${x} ${key.top * KEYS}h${w}v${h - r}q0 ${r} ${-r} ${r}h${2 * r - w}q${-r} 0 ${-r} ${-r}z`;
}

/** The keys at rest of one tier: two paths, whatever their number. */
const Keys = memo(function Keys({
  plane,
  width,
  tier,
}: Drawn & { tier: number }) {
  const keys = plane.keys.filter((k) => k.tier === tier);
  const path = (black: boolean) =>
    keys
      .filter((k) => isAccidental(k.pitch) === black)
      .map((k) => outline(k, width))
      .join("");
  return (
    <>
      <path d={path(false)} fill={whiteKey} stroke={whiteKeyEdge} />
      <path d={path(true)} fill={blackKey} />
    </>
  );
});

/** Each C's octave, on the front-most of its keys. */
const Octaves = memo(function Octaves({
  plane,
  width,
  lit,
}: Drawn & { lit: ReadonlyMap<number, LitKey> }) {
  return plane.keys
    .filter(
      (k) => k.pitch % 12 === 0 && k.top + k.height > 0.99 && !lit.has(k.pitch),
    )
    .map((k) => (
      <text key={k.pitch} x={k.center * width} y={KEYS - 7} fill={dim}>
        C{k.pitch / 12 - 1}
      </text>
    ));
});

function LitKeys({
  plane,
  width,
  tier,
  lit,
}: Drawn & { tier: number; lit: ReadonlyMap<number, LitKey> }) {
  return plane.keys.flatMap((k) => {
    const light = k.tier === tier ? lit.get(k.pitch) : undefined;
    if (light === undefined) return [];
    const { color, look, name } = light;
    return [
      <g key={`${k.pitch} ${k.top}`} data-key-lit={name} data-look={look}>
        <path
          d={outline(k, width)}
          fill={
            look === "full"
              ? color
              : mixed(color, look === "soft" ? 50 : 14, whiteKey)
          }
          stroke={look === "ring" ? color : "none"}
          strokeWidth={2}
        />
        {k.width * width >= NAMED && (
          <text
            data-lit=""
            // A sharp's two signs on a narrow black key.
            style={{
              fontSize: Math.min(10, (k.width * width * 1.3) / name.length),
            }}
            x={k.center * width}
            y={(k.top + k.height) * KEYS - 7}
            fill={look === "full" ? whiteKey : blackKey}
          >
            {name}
          </text>
        )}
      </g>,
    ];
  });
}

/** The keyboard under a line: lit by the notes sounding, or those pointed at. */
export function SheetKeyboard({ line }: SheetLayerProps) {
  const { plane, width } = useSheetPlane(line);
  const { keys, bright } = useLineKeys(line);
  const lit = useMemo(
    () => litKeys(keys, plane, SHEET_COLORS.neutral),
    [keys, plane],
  );
  const tiers = useMemo(
    () => [...new Set(plane.keys.map((k) => k.tier))],
    [plane],
  );
  return (
    <svg
      className="sonata-sheet-keys"
      data-bright={bright ? "" : undefined}
      data-sheet-keyboard={plane.layout}
      width={width}
      height={KEYS}
      overflow="visible"
      aria-hidden
    >
      {tiers.map((tier, i) => (
        <g key={tier}>
          <Keys plane={plane} width={width} tier={tier} />
          {i === 0 && <Octaves plane={plane} width={width} lit={lit} />}
          <LitKeys plane={plane} width={width} tier={tier} lit={lit} />
        </g>
      ))}
    </svg>
  );
}
