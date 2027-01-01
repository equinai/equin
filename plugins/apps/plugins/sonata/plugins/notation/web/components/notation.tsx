import { useEffect, useMemo, type ReactNode } from "react";
import { useConfig } from "@plugins/config_v2/web";
import {
  linkScore,
  type SheetNote,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/core";
import {
  SheetGlyphs,
  useSheet,
  type SheetRequest,
} from "@plugins/apps/plugins/sonata/plugins/notation/plugins/engraver/web";
import { useSongDocument } from "@plugins/apps/plugins/sonata/plugins/document/web";
import { useMarkDisplayDrawn } from "@plugins/apps/plugins/sonata/plugins/player/web";
import type {
  PrintedScore,
  Score,
} from "@plugins/apps/plugins/sonata/plugins/score/core";
import { Sonata } from "@plugins/apps/plugins/sonata/plugins/shell/web";
import { useSession } from "@plugins/apps/plugins/sonata/plugins/session/web";
import {
  useHiddenTrackIds,
  useTrackColorMap,
} from "@plugins/apps/plugins/sonata/plugins/track-mixer/web";
import { ResourceErrorInline } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { useElementSize } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { notationConfig } from "../../shared/config";
import { sheetMoments } from "../internal/moments";
import { paperFor, type Paper } from "../internal/paper";
import { soundingIndex } from "../internal/sounding";
import { SHEET_COLORS } from "../sheet-colors";
import { sheetReading } from "../sheet-reading";
import { useSettledSize } from "../use-settled-size";
import { useSheetAids, type SheetAid } from "../use-sheet-aids";
import type { LaidSheet } from "./laid-sheet";
import { PagedSheet } from "./paged-sheet";
import { ScrollSheet } from "./scroll-sheet";
import "./sheet.css";

const NO_AIDS: readonly SheetAid[] = [];

/**
 * The song as printed sheet music, for a song that has it written (a MusicXML
 * document): the player offers this display to no other.
 */
export function Notation({ score }: { score: Score }) {
  const { notation } = useSongDocument();
  const hidden = useHiddenTrackIds();
  const colors = useTrackColorMap();
  const aids = useSheetAids();
  const failure =
    notation.kind === "failed"
      ? notation.failure
      : hidden.kind === "failed"
        ? hidden
        : colors.kind === "failed"
          ? colors
          : null;
  useMarkDisplayDrawn(failure !== null || notation.kind === "none");

  if (failure !== null)
    return (
      <Message>
        <ResourceErrorInline
          variant="block"
          subject="the song's settings"
          error={failure.error}
          refetch={failure.refetch}
        />
      </Message>
    );
  if (notation.kind === "none")
    return (
      <Message>
        <Placeholder>This song has no printed sheet music.</Placeholder>
      </Message>
    );
  // A hidden track must never flash in, nor an aid that is off.
  if (
    notation.kind !== "printed" ||
    hidden.kind !== "settled" ||
    colors.kind !== "settled" ||
    aids.status === "loading"
  )
    return (
      <Message>
        <Loading />
      </Message>
    );
  return (
    <sheetReading.Provider>
      <SheetStage
        printed={notation.printed}
        score={score}
        hiddenTracks={hidden.value}
        trackColors={colors.value}
        aids={aids.status === "ready" ? aids.data : (aids.stale ?? NO_AIDS)}
      />
    </sheetReading.Provider>
  );
}

/** What is asked of the engraver, with the paper it is for. */
interface StageRequest extends SheetRequest {
  paper: Paper;
}

function SheetStage({
  printed,
  score: { notes, tracks },
  hiddenTracks,
  trackColors,
  aids: allAids,
}: {
  printed: PrintedScore;
  score: Score;
  hiddenTracks: ReadonlySet<string>;
  trackColors: ReadonlyMap<string, string>;
  aids: readonly SheetAid[];
}) {
  const { layout, noteSize, aidsOn } = useConfig(notationConfig);
  const aids = useMemo(
    () => (aidsOn ? allAids.filter((a) => a.on) : NO_AIDS),
    [allAids, aidsOn],
  );
  const [stageRef, measured] = useElementSize((s) => s);
  const stage = useSettledSize(measured);

  const wideGutter = aids.some((a) => a.wideGutter);
  const stageWidth = stage?.width ?? null;
  // As text: the same staves, not the same set, are what asks for a new sheet.
  const hiddenStaves = printed.staffTracks
    .flatMap((track, i) => (hiddenTracks.has(track) ? [i + 1] : []))
    .join(" ");
  // A staff without a note has no track to hide, and is nothing to show alone.
  const printedTracks = tracks.filter((t) =>
    printed.staffTracks.includes(t.id),
  );
  const allHidden =
    printedTracks.length > 0 &&
    printedTracks.every((t) => hiddenTracks.has(t.id));
  const request = useMemo((): StageRequest | null => {
    if (stageWidth === null || allHidden) return null;
    const paper = paperFor(stageWidth, { noteSize, wideGutter });
    return {
      paper,
      width: paper.lineWidth,
      hiddenStaves:
        hiddenStaves === "" ? [] : hiddenStaves.split(" ").map(Number),
    };
  }, [stageWidth, noteSize, wideGutter, hiddenStaves, allHidden]);
  const state = useSheet(printed, request);

  const sheet = state.kind === "ready" ? state.sheet : null;
  const paper = state.kind === "ready" ? state.request.paper : null;
  const played = useMemo(() => {
    if (sheet === null) return null;
    const link = linkScore(sheet.content, printed, { notes });
    const moments = sheetMoments(sheet, link, printed.passes);
    /** The track playing each printed note, by its id. */
    const trackOf = new Map(
      notes.flatMap((n) =>
        (link.strikes.get(n.id) ?? []).map((s) => [s.note.id, n.track]),
      ),
    );
    return { moments, soundingAt: soundingIndex(moments), trackOf };
  }, [sheet, printed, notes]);
  const lines = useMemo((): LaidSheet["lines"] => {
    if (sheet === null || paper === null || played === null) return [];
    const { moments, soundingAt, trackOf } = played;
    const trackColor = (track: string) =>
      trackColors.get(track) ?? SHEET_COLORS.ink;
    const staffColor = (staff: number) =>
      trackColor(printed.staffTracks[staff - 1] ?? "");
    // A grace note is not played: it goes by the staff of its voice.
    const noteColor = (note: SheetNote) => {
      const track = trackOf.get(note.id);
      return track === undefined
        ? staffColor(note.homeStaff)
        : trackColor(track);
    };
    return sheet.systems.map((system, index) => ({
      index,
      system,
      sheet,
      printed,
      moments,
      soundingAt,
      trackColor,
      noteColor,
      staffColor,
      scale: paper.scale,
      gutter: paper.gutter / paper.scale,
      paperWidth: paper.width,
    }));
  }, [sheet, paper, printed, played, trackColors]);
  const below = aids.reduce((sum, a) => sum + (a.below?.height ?? 0), 0);
  const heights = useMemo(
    () =>
      sheet === null || paper === null
        ? []
        : sheet.systems.map((s) => s.height * paper.scale + below),
    [sheet, paper, below],
  );
  const firstBars = useMemo(
    () => sheet?.systems.map((s) => s.bars[0]?.bar ?? 0) ?? [],
    [sheet],
  );
  const laid = useMemo(
    (): LaidSheet | null =>
      paper === null || lines.length === 0
        ? null
        : {
            paper,
            lines,
            heights,
            firstBars,
            aids,
            follow: aids.some((a) => a.follows),
          },
    [paper, lines, heights, firstBars, aids],
  );
  // What was pointed at is no longer under the pointer once the music plays or
  // the sheet moves.
  const pointed = sheetReading.useStoreApi();
  const { isPlaying } = useSession();
  useEffect(() => pointed.setState(null), [pointed, isPlaying, laid]);
  useMarkDisplayDrawn(allHidden || state.kind !== "engraving");

  return (
    <div
      ref={stageRef}
      className="relative h-full w-full bg-background"
      onScrollCapture={() => pointed.setState(null)}
      data-sheet={
        state.kind === "ready" && !state.current ? "engraving" : state.kind
      }
    >
      {allHidden ? (
        <Message>
          <Placeholder>Every track is hidden.</Placeholder>
        </Message>
      ) : state.kind === "failed" ? (
        <Message>
          <Placeholder
            tone="error"
            action={{ label: "Try again", run: state.retry }}
          >
            The sheet music could not be drawn: {state.error.message}
          </Placeholder>
        </Message>
      ) : sheet === null || laid === null || stage === null ? (
        <Message>
          <Loading />
        </Message>
      ) : (
        <>
          <SheetGlyphs sheet={sheet} />
          {layout === "pages" ? (
            <PagedSheet laid={laid} stageHeight={stage.height} />
          ) : (
            <ScrollSheet laid={laid} stageHeight={stage.height} />
          )}
        </>
      )}
      <Pin to="top-right" offset="sm" layer="float" decorative>
        <Stack gap="xs" align="end">
          <Sonata.Hud.Render>
            {(h) => <h.component key={h.id} />}
          </Sonata.Hud.Render>
        </Stack>
      </Pin>
    </div>
  );
}

function Message({ children }: { children: ReactNode }) {
  return <Center className="h-full w-full bg-background">{children}</Center>;
}
