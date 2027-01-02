import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { declareScoreFonts } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/music-font/web";
import type { SignExplanation } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/sign-glossary/core";
import type {
  Projection,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { useCursorSelector } from "@plugins/apps/plugins/sonata/plugins/session/web";
import { useHiddenTrackIds } from "@plugins/apps/plugins/sonata/plugins/track-mixer/web";
import { chunkOf, nearby, signsNear } from "../internal/near";
import { rollSpace } from "../internal/roll-space";
import {
  createStandingSigns,
  type StandingSigns,
} from "../internal/standing-signs";
import type { LaidSign, RollSign } from "../roll-sign";
import { useMarksInForce } from "../use-roll-marks";

/** A sign near the screen, laid. */
export interface DrawnSign extends LaidSign {
  /** Its own on the whole roll. */
  readonly key: string;
  readonly layer: RollSign["layer"];
}

interface RollMarksValue {
  readonly projection: Projection;
  readonly ink: string;
  readonly ground: string;
  /** The signs near the screen, in the order drawn. */
  readonly drawn: readonly DrawnSign[];
  readonly standing: StandingSigns;
}

const RollMarksContext = createContext<RollMarksValue | null>(null);

/** The roll's marks, `null` where no roll is around. */
export function useRollMarksHere(): RollMarksValue | null {
  return useContext(RollMarksContext);
}

const NONE: readonly DrawnSign[] = [];
/** From the one at the back. */
const LAYERS = ["under", "column", "over"] as const;

/**
 * The marks of a roll: wraps its lane, whose layers (`RollSignLayer`), corner
 * (`RollCorner`) and hover (`SignExplainer`) all read the same signs, laid once.
 */
export function RollMarks({
  score,
  projection,
  ink,
  ground,
  children,
}: {
  /** The score drawn: the song, or its loop unrolled. */
  score: Score;
  projection: Projection;
  /** The look's ink, and the lane's ground. */
  ink: string;
  ground: string;
  children: ReactNode;
}) {
  useEffect(declareScoreFonts, []);
  const { beatToY, yToBeat, timeline } = projection;
  if (!beatToY || !yToBeat || !timeline)
    throw new Error("Sheet marks need a display with time");
  const marks = useMarksInForce();
  const hidden = useHiddenTrackIds();
  // Until the hidden tracks are known there is no note to mark.
  const shown = useMemo(
    () =>
      hidden.kind !== "settled"
        ? null
        : hidden.value.size === 0
          ? score
          : {
              ...score,
              notes: score.notes.filter((n) => !hidden.value.has(n.track)),
            },
    [score, hidden],
  );
  const signs = useMemo(
    () =>
      shown === null
        ? []
        : marks.flatMap((m) =>
            (m.signs?.(shown, { score, timeline }) ?? []).map((s) => ({
              ...s,
              key: `${m.id}:${s.id}`,
            })),
          ),
    [marks, shown, score, timeline],
  );

  const { height } = projection.viewport;
  const chunk = useCursorSelector(
    (_, position) => chunkOf(beatToY(timeline.axisBeat(position)), height),
    [beatToY, timeline, height],
  );
  const drawn = useMemo(() => {
    if (signs.length === 0 || height <= 0 || projection.viewport.width <= 0)
      return NONE;
    const space = rollSpace(projection, { ink, ground });
    const laid = signsNear(signs, nearby(chunk, height), yToBeat).flatMap(
      (s) => {
        const sign = s.lay(space);
        return sign === null ? [] : [{ ...sign, key: s.key, layer: s.layer }];
      },
    );
    // In the order painted: the last of two at one place is the one on top.
    return LAYERS.flatMap((layer) => laid.filter((s) => s.layer === layer));
  }, [signs, chunk, height, projection, yToBeat, ink, ground]);

  const [standing] = useState(createStandingSigns);
  const value = useMemo(
    () => ({ projection, ink, ground, drawn, standing }),
    [projection, ink, ground, drawn, standing],
  );
  return <RollMarksContext value={value}>{children}</RollMarksContext>;
}

/** Something in the roll's corner that is explained when pointed at. */
export function StandingSign({
  says,
  children,
}: {
  says: SignExplanation;
  children: ReactNode;
}) {
  const standing = useRollMarksHere()?.standing;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    return el && standing ? standing.add(el, says) : undefined;
  }, [standing, says]);
  return <div ref={ref}>{children}</div>;
}
