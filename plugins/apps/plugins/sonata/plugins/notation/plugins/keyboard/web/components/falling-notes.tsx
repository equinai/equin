import { useLayoutEffect, useMemo, useRef } from "react";
import {
  useLineMoment,
  useLineBright,
  type SheetLayerProps,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";
import {
  buildTempoIndex,
  songAxis,
  unrollLoop,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import {
  useCursorApi,
  useCursorSelector,
  useSession,
} from "@plugins/apps/plugins/sonata/plugins/session/web";
import { useSheetPlane } from "../internal/use-sheet-plane";
import "./sheet-keyboard.css";

export const FALLING_STRIP = 120;
/** Seconds of music above the keys. */
const AHEAD = 2.6;
const PX = FALLING_STRIP / AHEAD;
const LANE = { fill: "#f6f5f2", rule: "#e7e4de" };

/**
 * The notes about to be played, falling onto the keys below: those of the line
 * being played move with the music, another line shows how it begins.
 */
export function FallingNotes({ line }: SheetLayerProps) {
  const { sheet, printed, colorOf, moments, index } = line;
  const { plane, width } = useSheetPlane(line);
  const bright = useLineBright(line);
  const { score, loopCycle, loopOptions } = useSession();
  const cursor = useCursorApi();
  const current = useLineMoment(line) !== null;
  const starts = useMemo(
    () => moments.find((m) => m.line === index)?.beat ?? 0,
    [moments, index],
  );

  // A loop's repeats fall after its end, as on the piano roll.
  const loop = current && loopOptions.ahead ? loopCycle : null;
  const { notes, timeline, seconds } = useMemo(() => {
    const axis = loop === null ? songAxis(score) : unrollLoop(score, loop);
    const tempo = buildTempoIndex(axis.score);
    const shown = new Set(
      sheet.systems.flatMap((s) => s.staves.map((v) => v.staff)),
    );
    return {
      timeline: axis.timeline,
      seconds: tempo.beatToSeconds,
      notes: axis.score.notes.flatMap((n) => {
        const staff = printed.staffTracks.indexOf(n.track) + 1;
        if (!shown.has(staff)) return [];
        return {
          id: n.id,
          pitch: n.pitch,
          color: colorOf(staff),
          start: tempo.beatToSeconds(n.start),
          end: tempo.beatToSeconds(n.start + n.duration),
        };
      }),
    };
  }, [score, loop, sheet, printed, colorOf]);

  // The notes drawn change once per window; between, they only move.
  const window = useCursorSelector(
    (_, position) =>
      current
        ? Math.floor(seconds(timeline.axisBeat(position)) / AHEAD)
        : seconds(starts) / AHEAD,
    [current, seconds, timeline, starts],
  );
  const columns = useMemo(
    () => new Map(plane.columns.map((c) => [c.pitch, c])),
    [plane],
  );
  const near = useMemo(
    () =>
      notes.filter(
        (n) => n.end > window * AHEAD && n.start < (window + 2) * AHEAD,
      ),
    [notes, window],
  );

  const falling = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const now = current
        ? seconds(timeline.axisBeat(cursor.getPosition()))
        : seconds(starts);
      falling.current!.setAttribute(
        "transform",
        `translate(0 ${FALLING_STRIP + now * PX})`,
      );
    };
    place();
    return current ? cursor.subscribe(place) : undefined;
  }, [current, cursor, seconds, timeline, starts]);

  return (
    <svg
      className="sonata-sheet-keys"
      data-bright={bright ? "" : undefined}
      data-sheet-falling=""
      width={width}
      height={FALLING_STRIP}
      overflow="hidden"
      aria-hidden
    >
      <rect width={width} height={FALLING_STRIP + 6} rx={6} fill={LANE.fill} />
      {plane.guides
        .filter((g) => g.strong)
        .map((g) => (
          <rect
            key={g.frac}
            x={g.frac * width}
            width={1}
            height={FALLING_STRIP}
            fill={LANE.rule}
          />
        ))}
      <g ref={falling} fillOpacity={0.85}>
        {near.map((n) => {
          const column = columns.get(n.pitch);
          return column === undefined ? null : (
            <rect
              key={n.id}
              x={(column.center - column.width / 2) * width + 1}
              width={Math.max(1, column.width * width - 2)}
              y={2 - n.end * PX}
              height={Math.max(4, (n.end - n.start) * PX - 2)}
              rx={3}
              fill={n.color}
            />
          );
        })}
      </g>
    </svg>
  );
}
