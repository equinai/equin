import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import {
  useCursorSelector,
  useSession,
} from "@plugins/apps/plugins/sonata/plugins/session/web";
import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { prefersReducedMotion } from "@plugins/primitives/plugins/css/plugins/motion/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import {
  scrollChildIntoView,
  scrollOwnerOf,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import {
  useVirtualRows,
  virtualKeyProps,
} from "@plugins/primitives/plugins/virtual-rows/web";
import { heldLine, lineOfBar } from "../internal/anchor";
import { momentAt } from "../internal/moments";
import type { LaidSheet } from "./laid-sheet";
import { SheetHead } from "./sheet-head";
import { SheetLineView } from "./sheet-line-view";

/** Where the line being played comes to rest, from the top of the stage. */
const READING = { px: 70, share: 0.08 };

/** Where each of `heights` begins when they stand on each other. */
function stackedTops(heights: readonly number[]): number[] {
  const tops: number[] = [];
  let y = 0;
  for (const h of heights) {
    tops.push(y);
    y += h;
  }
  return tops;
}

/** One long sheet. Only the lines near the screen are drawn. */
export function ScrollSheet({
  laid,
  stageHeight,
}: {
  laid: LaidSheet;
  stageHeight: number;
}) {
  const { lines, heights, firstBars, paper, aids, follow } = laid;
  const { isPlaying } = useSession();
  const moments = lines[0]!.moments;
  const current = useCursorSelector(
    (beat) => moments[momentAt(moments, beat)]?.line ?? 0,
    [moments],
  );

  const tops = useMemo(() => stackedTops(heights), [heights]);
  const total = tops.at(-1)! + heights.at(-1)!;
  // The window measures its rows again when `getKey` changes, never for a new
  // `estimateSize`: both are of these heights.
  const estimateSize = useCallback((i: number) => heights[i] ?? 0, [heights]);
  const getKey = useCallback(
    (_: unknown, i: number) => (i < heights.length ? String(i) : ""),
    [heights],
  );
  const { measureRef, virtualItems } = useVirtualRows({
    items: lines,
    estimateSize,
    getKey,
    overscan: 2,
  });

  const scroller = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  /** What is on screen: how the lines stood, which one was played, how far down
   *  the sheet was. */
  const shown = useRef<{
    tops: readonly number[];
    heights: readonly number[];
    firstBars: readonly number[];
    line: number;
  } | null>(null);
  const scrolled = useRef(0);
  const playing = useLatestRef(isPlaying);
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = { tops, heights, firstBars, line: current };
    const el = scroller.current!;
    const toPlayed = (behavior: ScrollBehavior) =>
      scrollChildIntoView(el, mark.current, { block: "start", behavior });

    if (was === null) {
      if (current > 0) toPlayed("auto");
      return;
    }
    if (was.tops === tops) {
      if (follow && was.line !== current)
        toPlayed(
          playing.current && !prefersReducedMotion() ? "smooth" : "auto",
        );
      return;
    }
    // The lines stand elsewhere.
    if (follow && playing.current) {
      toPlayed("auto");
      return;
    }
    // Only taller or shorter, they are the same rows: the scroller's owner keeps
    // the ones on screen in place.
    if (was.firstBars === firstBars) return;
    // Other lines: what was being read is found again by its bar, and put where
    // it was; scrolled past in part, as large a part of it.
    const head = measureRef.current!.offsetTop;
    const top = scrolled.current - head;
    const held = heldLine(
      was,
      { top, bottom: top + el.clientHeight },
      was.line,
    );
    const now =
      held === was.line ? current : lineOfBar(firstBars, was.firstBars[held]!);
    const past = top - was.tops[held]!;
    const grown = past > 0 ? heights[now]! / was.heights[held]! : 1;
    scrollOwnerOf(el).revealOffset(
      Math.max(0, head + tops[now]! + past * grown),
    );
  }, [tops, heights, firstBars, current, follow, playing, measureRef]);

  return (
    <Scroll
      axis="y"
      ref={scroller}
      className="sonata-sheet-stage h-full"
      onScroll={(e) => {
        scrolled.current = e.currentTarget.scrollTop;
      }}
      data-sheet-layout="scroll"
    >
      <div
        className="sonata-sheet-paper sonata-sheet-scroll"
        style={{ width: paper.width }}
      >
        <SheetHead printed={lines[0]!.printed} width={paper.width} />
        <div ref={measureRef} className="relative" style={{ height: total }}>
          <Placed
            ref={mark}
            x={{ start: 0 }}
            y={{ start: tops[current] ?? 0 }}
            decorative
            style={{
              scrollMarginTop: Math.min(
                READING.px,
                stageHeight * READING.share,
              ),
            }}
          />
          {virtualItems.map(({ index, key }) => {
            const line = lines[index];
            return line === undefined ? null : (
              <Placed
                key={key}
                // What the scroller's owner knows a line by.
                {...virtualKeyProps(String(key))}
                x={{ start: 0, end: 0 }}
                y={{ start: tops[index]! }}
              >
                <SheetLineView line={line} aids={aids} />
              </Placed>
            );
          })}
        </div>
      </div>
      {/* Room after the end, so that the last line can come up too. */}
      <div style={{ height: stageHeight / 2 }} />
    </Scroll>
  );
}
