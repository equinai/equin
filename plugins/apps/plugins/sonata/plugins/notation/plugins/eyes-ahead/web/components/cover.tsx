import { useId } from "react";
import { STAFF_SPACE } from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import {
  mixed,
  SHEET_COLORS,
  useMomentSelector,
  type SheetLayerProps,
} from "@plugins/apps/plugins/sonata/plugins/notation/web";
import { useSession } from "@plugins/apps/plugins/sonata/plugins/session/web";
import { useConfig } from "@plugins/config_v2/web";
import { eyesAheadConfig } from "../../shared/config";
import { coverEnd, coverOn } from "../internal/cover";
import "./eyes-ahead.css";

/** Over this length the ink comes back after the cover. */
const FADE = 260;
const { paper, ink } = SHEET_COLORS;

/** Hides the music played and the next few notes of one line. */
export function Cover({ line }: SheetLayerProps) {
  const { moments, sheet, system, index, gutter } = line;
  const { ahead, by: byValue, leave } = useConfig(eyesAheadConfig);
  const by = byValue === "bar" ? "bar" : "note";
  const { isPlaying } = useSession();
  const gradient = `cover${useId().replace(/[^a-z0-9]/gi, "")}`;
  // Nothing is hidden before the song is begun.
  const width = useMomentSelector(
    line,
    (current, begun) => {
      const end =
        isPlaying || begun
          ? coverEnd(moments, sheet.systems, current, { ahead, by })
          : null;
      return end === null ? 0 : coverOn(end, index, system);
    },
    [isPlaying, moments, sheet, system, index, ahead, by],
  );

  const { musicX: x, top, height } = system;
  const card = leave === "card";
  const staff = leave === "staff";
  const room = system.width - x;
  const inset = card ? 20 : 0;
  return (
    <g
      className="sonata-sheet-cover"
      data-playing={isPlaying ? "" : undefined}
      data-sheet-cover={Math.round(width)}
      data-leave={leave}
    >
      <defs>
        <linearGradient id={gradient}>
          <stop offset={0} stopColor={paper} />
          <stop offset={1} stopColor={paper} stopOpacity={0} />
        </linearGradient>
      </defs>
      <rect
        data-takes-pointer=""
        x={x}
        y={top + inset}
        height={height - 2 * inset}
        rx={card ? 90 : 0}
        fill={card ? mixed(paper, 86, ink) : paper}
        stroke={card && width > 0 ? mixed(paper, 70, ink) : undefined}
        strokeWidth={14}
        // As CSS, for it to slide.
        style={{ width: `${width}px` }}
        fillOpacity={leave === "ghost" ? 0.86 : 1}
      />
      {staff && (
        <>
          <rect
            x={x}
            y={top}
            width={FADE}
            height={height}
            fill={`url(#${gradient})`}
            opacity={width > 0 && width < room ? 1 : 0}
            style={{ transform: `translateX(${width}px)` }}
          />
          {system.staves.flatMap((s) =>
            [0, 1, 2, 3, 4]
              .map((i) => s.top + i * STAFF_SPACE)
              .filter((y) => y <= s.bottom + 1)
              .map((y) => (
                <rect
                  key={`${s.staff} ${y}`}
                  x={x}
                  y={y - 7}
                  height={13}
                  fill={ink}
                  style={{
                    width: `${width > 0 ? Math.min(width + FADE, room) : 0}px`,
                  }}
                />
              )),
          )}
        </>
      )}
      {/* While playing, a look at any note of the line would give it away. */}
      {isPlaying && (
        <rect
          data-takes-pointer=""
          x={-gutter}
          y={top}
          width={gutter + system.width}
          height={height}
          fill="none"
        />
      )}
    </g>
  );
}
