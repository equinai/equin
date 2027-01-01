import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useCursorSelector,
  useSession,
} from "@plugins/apps/plugins/sonata/plugins/session/web";
import { Glass } from "@plugins/apps/plugins/sonata/plugins/primitives/plugins/glass/web";
import { Placed } from "@plugins/primitives/plugins/css/plugins/coords/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  hoverRevealGroup,
  hoverRevealTarget,
} from "@plugins/primitives/plugins/hover-reveal/web";
import {
  scrollChildIntoView,
  scrollToTop,
} from "@plugins/primitives/plugins/dom/plugins/auto-scroll/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { momentAt } from "../internal/moments";
import {
  openPage,
  sameTurn,
  turnTo,
  type PageTurn,
} from "../internal/page-turn";
import { breakIntoPages, type SheetPage } from "../internal/pages";
import type { LaidSheet } from "./laid-sheet";
import { headHeight, SheetHead } from "./sheet-head";
import { sheetReading } from "../sheet-reading";
import { SheetLineView } from "./sheet-line-view";

/** Px of the stage kept around the page. */
const AROUND = 16;
const MIN_HEIGHT = 320;
/** The fold lies this far above the line being played. */
const ABOVE_LINE = 4;
/** A line of the coming page that the fold cuts by more than this is left out. */
const CUT = 30;
/** As long as the turn's transition (sheet.css), and a little more. */
const TURN_MS = 580;

/** Pages that turn: over the last line, the next one already comes down. */
export function PagedSheet({
  laid,
  stageHeight,
}: {
  laid: LaidSheet;
  stageHeight: number;
}) {
  const { lines, heights, firstBars, paper, follow } = laid;
  const { loopCycle } = useSession();
  const { moments, printed } = lines[0]!;
  const head = headHeight(printed);
  const pages = useMemo(
    () =>
      breakIntoPages(heights, {
        height: Math.max(MIN_HEIGHT, stageHeight - AROUND),
        head,
      }),
    [heights, stageHeight, head],
  );
  const current = useCursorSelector(
    (beat) => momentAt(moments, beat),
    [moments],
  );

  const [was, setTurn] = useState<PageTurn | null>(null);
  const turn = turnTo(was, {
    pages,
    firstBars,
    moments,
    current,
    loop: loopCycle,
    follow,
  });
  if (was === null || !sameTurn(was, turn)) setTurn(turn);
  const { page, peek, leaving, line } = turn;
  useEffect(() => {
    if (leaving === null) return;
    const done = setTimeout(
      () => setTurn((t) => t && { ...t, leaving: null }),
      TURN_MS,
    );
    return () => clearTimeout(done);
  }, [leaving]);

  // Another page is under a pointer that has not moved.
  const pointed = sheetReading.useStoreApi();
  useEffect(() => pointed.setState(null), [pointed, page, peek]);

  const open = pages.pages[page]!;
  // A page taller than the stage scrolls to the line being played.
  const scroller = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    scrollToTop(scroller.current);
  }, [page]);
  useLayoutEffect(() => {
    if (follow)
      scrollChildIntoView(scroller.current, mark.current, {
        block: (heights[line] ?? 0) > stageHeight ? "start" : "nearest",
      });
  }, [follow, page, line, pages, heights, stageHeight]);
  const at = line - open.first;
  const markAt = at >= 0 && at < open.tops.length ? open.tops[at]! : null;
  const fold = open.tops.at(-1)! - ABOVE_LINE;
  const turning = peek || leaving !== null ? "" : undefined;
  const count = pages.pages.length;
  const pageProps = (index: number) => ({
    laid,
    index,
    page: pages.pages[index]!,
    height: pages.height,
  });
  return (
    <div className={cn("relative h-full", hoverRevealGroup)}>
      <Scroll
        axis="y"
        ref={scroller}
        className="sonata-sheet-stage h-full"
        data-sheet-layout="pages"
      >
        <div
          className="sonata-sheet-pages"
          style={{ width: paper.width, height: pages.height }}
        >
          {markAt !== null && (
            <Placed
              ref={mark}
              x={{ start: 0 }}
              y={{ start: markAt }}
              decorative
              style={{ height: heights[line] }}
            />
          )}
          {leaving !== null && (
            <Page key={leaving} {...pageProps(leaving)} state="leaving" />
          )}
          <Page
            key={page}
            {...pageProps(page)}
            state="open"
            shown={pages.height}
            turning={leaving !== null}
          />
          {/* Drawn ahead, under no eye: the turn must start on time. */}
          {page + 1 < count && (
            <Page
              key={page + 1}
              {...pageProps(page + 1)}
              state="next"
              shown={peek ? fold : 0}
              turning={peek}
            />
          )}
          <div
            className="sonata-sheet-fold"
            data-turning={turning}
            style={{ top: peek ? fold : leaving !== null ? pages.height : 0 }}
          />
        </div>
      </Scroll>
      {count > 1 && (
        <Pin to="bottom" offset="sm" layer="float">
          <Glass className={hoverRevealTarget}>
            <Stack direction="row" gap="xs" align="center">
              <IconButton
                icon={symbol("chevron-left")}
                label="Previous page"
                disabled={page === 0}
                onClick={() => setTurn(openPage(turn, page - 1))}
              />
              <Text variant="count">
                {page + 1} / {count}
              </Text>
              <IconButton
                icon={symbol("chevron-right")}
                label="Next page"
                disabled={page === count - 1}
                onClick={() => setTurn(openPage(turn, page + 1))}
              />
            </Stack>
          </Glass>
        </Pin>
      )}
    </div>
  );
}

function Page({
  laid,
  index,
  page,
  height,
  state,
  shown = height,
  turning = false,
}: {
  laid: LaidSheet;
  index: number;
  page: SheetPage;
  height: number;
  state: "leaving" | "open" | "next";
  /** Px of it that are down, from its top. */
  shown?: number;
  turning?: boolean;
}) {
  const { lines, heights, paper, aids } = laid;
  return (
    <div
      className="sonata-sheet-paper sonata-sheet-page"
      data-page={state}
      data-page-number={index + 1}
      data-turning={turning ? "" : undefined}
      // `inert` while it waits: nothing under the open page takes a click.
      inert={state === "leaving" || shown === 0}
      style={{
        // Whole, it is not clipped at all but for its shadow.
        clipPath:
          shown === height && !turning
            ? undefined
            : `inset(0 0 ${height - shown}px 0)`,
      }}
    >
      {index === 0 && (
        <Placed x={{ start: 0, end: 0 }} y={{ start: 22 }}>
          <SheetHead printed={lines[0]!.printed} width={paper.width} />
        </Placed>
      )}
      {page.tops.map((top, i) => {
        const at = page.first + i;
        const cut =
          state === "next" && i > 0 && top + heights[at]! > shown + CUT;
        return (
          <Placed
            key={at}
            x={{ start: 0, end: 0 }}
            y={{ start: top }}
            style={cut && shown > 0 ? { visibility: "hidden" } : undefined}
          >
            <SheetLineView line={lines[at]!} aids={aids} />
          </Placed>
        );
      })}
      <div className="sonata-sheet-folio">{index + 1}</div>
    </div>
  );
}
