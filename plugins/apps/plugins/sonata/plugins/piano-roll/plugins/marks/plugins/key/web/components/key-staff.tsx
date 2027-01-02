import { useMemo } from "react";
import { MUSIC_FONT } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import { keySignatureSign } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import {
  StandingSign,
  type RollCornerProps,
} from "@plugins/apps/plugins/sonata/plugins/piano-roll/plugins/marks/web";
import {
  fifthsToTonic,
  keyFifths,
  signatureSteps,
  tonicFifths,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { useCurrentKey } from "@plugins/apps/plugins/sonata/plugins/session/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { ACCIDENTALS } from "../internal/accidentals";
import { signaturePlaces } from "../internal/signature-places";

/** Px between two lines of the staff; the music font's em is a staff, 4 of them. */
const SPACE = 5;
const TOP = 11;
const HEIGHT = 42;
const CLEF = "\uE050";
/** Where the signature starts, after the clef, and from one sign to the next. */
const SIGNS_X = 20;
const SIGN_STEP = 6;

/** The key signature at the playhead as the sheet writes it, and its key. */
export function KeyStaff({ ink, ground }: RollCornerProps) {
  const key = useCurrentKey();
  const fifths = key === undefined ? 0 : keyFifths(key);
  const says = useMemo(() => keySignatureSign(fifths), [fifths]);
  if (key === undefined) return null;
  const width = SIGNS_X + signatureSteps(fifths).length * SIGN_STEP + 6;
  /** y of a place on the staff, in steps up from its bottom line. */
  const yAt = (place: number) => TOP + 4 * SPACE - (place * SPACE) / 2;
  return (
    <StandingSign says={says}>
      <Stack
        direction="row"
        gap="xs"
        align="center"
        data-key-staff={fifths}
        style={{
          color: ink,
          textShadow: `0 0 4px ${ground}, 0 0 2px ${ground}`,
        }}
      >
        <svg width={width} height={HEIGHT} aria-hidden>
          {[0, 2, 4, 6, 8].map((place) => (
            <path
              key={place}
              d={`M0 ${yAt(place)}H${width}`}
              stroke="currentColor"
              opacity={0.45}
            />
          ))}
          <g fontFamily={MUSIC_FONT} fontSize={4 * SPACE} fill="currentColor">
            <text x={3} y={yAt(2)}>
              {CLEF}
            </text>
            {signaturePlaces(fifths).map((place, i) => (
              <text key={place} x={SIGNS_X + i * SIGN_STEP} y={yAt(place)}>
                {ACCIDENTALS[fifths > 0 ? 1 : -1].char}
              </text>
            ))}
          </g>
        </svg>
        <Text variant="caption">
          {fifthsToTonic(tonicFifths(key.tonic))} {key.mode}
        </Text>
      </Stack>
    </StandingSign>
  );
}
