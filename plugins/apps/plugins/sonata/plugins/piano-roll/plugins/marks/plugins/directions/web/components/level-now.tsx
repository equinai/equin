import { useMemo } from "react";
import { MUSIC_FONT } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import {
  dynamicSign,
  sign,
} from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import {
  rimmedInk,
  StandingSign,
  type RollCornerProps,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import {
  useCursorSelector,
  useSession,
} from "@plugins/apps/plugins/sonata/plugins/session/web";
import { levelFinder } from "../internal/level";
import { dynamicChars } from "../internal/loudness";

const SIZE = 38;
const WIDTH = 76;
const HEIGHT = 36;

/** The loudness in force at the playhead, beside the keyboard. */
export function LevelNow(look: RollCornerProps) {
  const { score } = useSession();
  const levelAt = useMemo(() => levelFinder(score), [score]);
  const level = useCursorSelector((beat) => levelAt(beat), [levelAt]);
  const says = useMemo(() => {
    const found = level === null ? null : dynamicSign(level);
    return found && sign([`Loudness now: ${found.name}`, found.says]);
  }, [level]);
  if (level === null || says === null) return null;
  return (
    <StandingSign says={says}>
      <svg
        width={WIDTH}
        height={HEIGHT}
        overflow="visible"
        aria-hidden
        data-level-now={level}
      >
        <text
          x={WIDTH / 2}
          y={HEIGHT - 11}
          fontFamily={MUSIC_FONT}
          fontSize={SIZE}
          textAnchor="middle"
          {...rimmedInk(look)}
        >
          {dynamicChars(level)}
        </text>
      </svg>
    </StandingSign>
  );
}
