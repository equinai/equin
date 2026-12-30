import type {
  HostedToolbar,
  HostedToolbarParts,
} from "@plugins/primitives/plugins/data-view/core";
import { transient } from "@plugins/primitives/plugins/kept-state/core";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Button,
  DialogBar,
  DialogDescription,
  DialogTitle,
  Input,
  cn,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Clip } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Column } from "@plugins/primitives/plugins/css/plugins/column/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Placeholder } from "@plugins/primitives/plugins/css/plugins/placeholder/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { SearchInput } from "@plugins/primitives/plugins/search/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import {
  DataView,
  defineDataView,
  fieldOverrides,
} from "@plugins/primitives/plugins/data-view/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  matchResource,
  type ResourceResult,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { useEndpointMutation } from "@plugins/infra/plugins/endpoints/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { useDateFormatter } from "@plugins/fields/plugins/date/plugins/format/web";
import {
  youtubeThumbnailUrl,
  youtubeVideoId,
} from "@plugins/integrations/plugins/youtube/core";
import {
  YouTubePlayer,
  useYouTubePlayer,
} from "@plugins/integrations/plugins/youtube/web";
import {
  songLengthClock,
  type JukeboxSong,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { useReplaceSongVideo } from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import {
  jukeboxVideoSearch,
  searchSongVideos,
  VIDEO_SEARCH_WORDS_MAX,
  videoMatchRow,
  type VideoMatch,
  type VideoMatchRow,
  type VideoSearchState,
} from "../../core";

/** What the dialog reads of a song: the row the library shows. */
export type FindVideoSong = Pick<
  JukeboxSong,
  | "id"
  | "title"
  | "artist"
  | "originalTitle"
  | "url"
  | "addedAt"
  | "youtubeId"
  | "videoStatus"
  | "length"
  | "lengthState"
>;

const MATCHES_VIEW = defineDataView("jukebox.video-matches");

/** The first match's mark, leading its reasons. */
const BEST_MATCH = "Best match";

/** Search results, not a library: the rows alone, no band of view controls. */
function MatchesFrame({ body }: HostedToolbarParts): ReactNode {
  return body;
}
const MATCHES_TOOLBAR: HostedToolbar = { kind: "hosted", frame: MatchesFrame };

const noteIcon = symbol("music-note");
const removedIcon = symbol("close");
const checkIcon = symbol("check");

/** A video the user picked: a match, or one pasted by its link (known by its id alone). */
type Picked = Pick<
  VideoMatch,
  "videoId" | "title" | "channel" | "durationSec" | "viewCount"
>;

/** A length in seconds as a clock: 3:07. */
const formatDuration = (sec: number) => songLengthClock(sec * 1000);

const compact = new Intl.NumberFormat("en", { notation: "compact" });
const formatViews = (n: number) => `${compact.format(n)} views`;

/** The facts line under a video's title: channel, length, views — what is known. */
function factsOf(v: Picked): string {
  return [
    v.channel,
    v.durationSec === null ? null : formatDuration(v.durationSec),
    v.viewCount === null ? null : formatViews(v.viewCount),
  ]
    .filter((x) => x !== null)
    .join(" · ");
}

/**
 * Where a match's fields draw: the title, then channel (✓ for the artist's
 * own) and views, Best match and the reasons on a line of their own; the
 * length at the far end.
 */
const MATCH_PLACE = {
  title: "title",
  channel: "line2",
  viewCount: "line2",
  labels: "line2",
  durationSec: "edge",
} as const;

const matchOverrides = fieldOverrides(videoMatchRow, {
  channel: {
    cell: (m: VideoMatchRow) => (
      <Text tone="muted">
        {m.channel ?? "Unknown channel"}
        {m.artistChannel && (
          <>
            {" "}
            <Icon
              icon={checkIcon}
              className="inline size-3"
              aria-label="The artist's channel"
            />
          </>
        )}
      </Text>
    ),
  },
  viewCount: {
    cell: (m: VideoMatchRow) =>
      m.viewCount === null ? null : (
        <Text tone="muted">{formatViews(m.viewCount)}</Text>
      ),
  },
  labels: {
    cell: (m: VideoMatchRow) =>
      m.labels.length === 0 ? null : (
        <Cluster gap="2xs">
          {m.labels.map((l) => (
            <Badge
              key={l}
              variant={m.best && l === BEST_MATCH ? "primary" : "muted"}
              shape="pill"
            >
              {l}
            </Badge>
          ))}
        </Cluster>
      ),
  },
  durationSec: {
    cell: (m: VideoMatchRow) =>
      m.durationSec === null ? null : (
        <Text tone="muted" className="tabular-nums">
          {formatDuration(m.durationSec)}
        </Text>
      ),
  },
});

const matchCover = (m: VideoMatchRow) => ({
  kind: "image" as const,
  src: youtubeThumbnailUrl(m.videoId, "mq"),
  alt: "",
});

function toRow(m: VideoMatch, i: number): VideoMatchRow {
  return {
    videoId: m.videoId,
    title: m.title ?? `youtu.be/${m.videoId}`,
    channel: m.channel,
    viewCount: m.viewCount,
    best: i === 0,
    labels: i === 0 ? [BEST_MATCH, ...m.labels] : m.labels,
    durationSec: m.durationSec === null ? null : Math.round(m.durationSec),
    artistChannel: m.artistChannel,
  };
}

/**
 * Find new videos for `songs`, one at a time: each removed song's YouTube
 * matches, previewed, and swapped in only once the user confirms. With more
 * than one song the header counts them ("2 of 5"), Skip goes to the next, and
 * using a video goes on to the next too; the last one closes the dialog
 * (after `onReviewed`: the caller says what was reviewed).
 */
export function FindVideoDialog({
  songs,
  onReviewed,
  onClose,
}: {
  songs: readonly FindVideoSong[];
  /** The list was walked to its end (its last song used or skipped) — not closed half-way. */
  onReviewed?: () => void;
  onClose: () => void;
}): ReactNode {
  const [at, setAt] = useState(0);
  const song = songs[at];
  if (song === undefined) {
    throw new Error(`FindVideoDialog: no song at ${at} of ${songs.length}`);
  }
  const next = () => {
    if (at + 1 < songs.length) {
      setAt(at + 1);
      return;
    }
    onReviewed?.();
    onClose();
  };
  return (
    <FindVideoStep
      key={song.id}
      song={song}
      step={songs.length > 1 ? { at, of: songs.length } : null}
      onClose={onClose}
      onDone={next}
    />
  );
}

/**
 * The words the search opens with: the artist and the title, the artist left
 * out when the title already names it ("The Witcher 3 OST …" by The Witcher).
 */
function searchWordsOf(song: FindVideoSong): string {
  const { artist, title } = song;
  const words =
    artist === null ||
    artist.trim() === "" ||
    title.toLowerCase().includes(artist.trim().toLowerCase())
      ? title
      : `${artist} ${title}`;
  return words.slice(0, VIDEO_SEARCH_WORDS_MAX).trim();
}

function FindVideoStep({
  song,
  step,
  onClose,
  onDone,
}: {
  song: FindVideoSong;
  step: { at: number; of: number } | null;
  onClose: () => void;
  /** This song is done (a video used, or skipped): the next one, or close. */
  onDone: () => void;
}): ReactNode {
  const initial = searchWordsOf(song);
  const [typed, setTyped] = useState(initial);
  // The search asked: its words, and whether to ask YouTube again even when a
  // recent answer stands (the box submitted) — not on opening.
  const [asked, setAsked] = useState({ search: initial, refresh: false });
  const artist = song.artist ?? "";
  // The song's own length (its video's, kept once read): matches are judged
  // against it. Null when it was never read (removed before).
  const lengthSec =
    song.length === null ? null : Math.round(song.length / 1000);
  const state = useLive(jukeboxVideoSearch, {
    search: asked.search,
    artist,
    title: song.title,
    lengthSec,
  });
  // A start that fails is drawn in the matches panel (with Try again), not
  // toasted: the panel would otherwise wait on a search that never began.
  const start = useEndpointMutation(searchSongVideos, {
    meta: { suppressError: true },
  });
  const startRef = useLatestRef(start);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [pasted, setPasted] = useState("");
  const [conflict, setConflict] = useState<string | null>(null);
  const replace = useReplaceSongVideo();
  const toast = useToast();
  const dates = useDateFormatter();

  // Each search asked starts once: on opening (a recent answer stands) and on
  // every submit of the box (asked again). Nothing to cancel: the answer is
  // the search's row, read live.
  useEffect(() => {
    const s = startRef.current;
    if (s.kind === "unavailable") return;
    s.mutate({ body: { ...asked, artist, title: song.title, lengthSec } });
  }, [asked, artist, song.title, lengthSec, startRef]);

  const pastedId = youtubeVideoId(pasted);
  const choosePasted = () => {
    if (pastedId === null) return;
    setConflict(
      pastedId === song.youtubeId ? "This is the removed video itself" : null,
    );
    setPicked({
      videoId: pastedId,
      title: null,
      channel: null,
      durationSec: null,
      viewCount: null,
    });
  };

  // The song's own (removed) video is no replacement for it.
  const usable = picked !== null && picked.videoId !== song.youtubeId;
  const use = async () => {
    if (picked === null || !usable) return;
    const result = await replace.mutateAsync({
      params: { id: song.id },
      body: { videoId: picked.videoId },
    });
    if (result.kind === "already-saved") {
      setConflict(`This video is already saved as “${result.song.title}”`);
      return;
    }
    toast({
      type: "jukebox-video-replaced",
      category: "confirmations",
      title: `New video for ${song.title}`,
      description: "Its old link is kept in its info.",
    });
    onDone();
  };

  return (
    <Column
      className="h-full"
      scrollBody={false}
      header={
        <DialogBar edge="top">
          <Stack direction="row" gap="md" align="center">
            <Center
              axis="both"
              className={cn(
                "aspect-video w-18 rounded-sm border bg-muted text-muted-foreground",
                rigidClass(),
              )}
            >
              <Icon icon={removedIcon} />
            </Center>
            <Fill>
              <Stack gap="2xs">
                <DialogTitle>
                  Find a new video
                  {step !== null && (
                    <Text
                      variant="caption"
                      tone="muted"
                      className="tabular-nums"
                    >
                      {`  ${step.at + 1} of ${step.of}`}
                    </Text>
                  )}
                </DialogTitle>
                <DialogDescription className="truncate">
                  {`${song.title}${song.artist !== null ? ` · ${song.artist}` : ""} — ${
                    song.videoStatus === "not-embeddable"
                      ? "can't play outside YouTube"
                      : "removed from YouTube"
                  }`}
                </DialogDescription>
              </Stack>
            </Fill>
          </Stack>
        </DialogBar>
      }
      body={
        // The column's body has a height of its own: the grid takes it, so
        // each panel's body scrolls instead of growing the dialog.
        <Grid cols={2} gap="none" className="h-full">
          <Part.Panel
            layout="fill"
            toolbar={
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const search = typed.trim();
                  if (search !== "") setAsked({ search, refresh: true });
                }}
              >
                <SearchInput
                  keep={transient("a search for one removed song")}
                  aria-label="Search YouTube"
                  maxLength={VIDEO_SEARCH_WORDS_MAX}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                />
              </form>
            }
            footer={
              <Stack direction="row" gap="sm" align="center">
                <Text variant="caption" tone="faint" className={rigidClass()}>
                  Or a link
                </Text>
                <Fill>
                  <Input
                    keep={transient("a link pasted for one removed song")}
                    aria-label="A YouTube link"
                    placeholder="youtube.com/watch?v=…"
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") choosePasted();
                    }}
                    aria-invalid={pasted.trim() !== "" && pastedId === null}
                  />
                </Fill>
                <Button
                  variant="outline"
                  disabled={pastedId === null}
                  onClick={choosePasted}
                >
                  Preview
                </Button>
              </Stack>
            }
          >
            {start.kind === "unavailable" ? (
              <Part.State>{start.message}</Part.State>
            ) : start.isError ? (
              <Part.State>
                <Placeholder
                  tone="error"
                  action={{
                    label: "Try again",
                    run: () => setAsked({ ...asked, refresh: true }),
                  }}
                  actionAt="stacked"
                >
                  {`The search could not start: ${start.error.message}`}
                </Placeholder>
              </Part.State>
            ) : (
              <Matches
                state={state}
                picked={picked}
                onPick={(m) => {
                  setConflict(null);
                  setPicked(m);
                }}
                onRetry={() => setAsked({ ...asked, refresh: true })}
              />
            )}
          </Part.Panel>
          <Part.Panel>
            <Stack gap="md">
              <Preview picked={picked} />
              <Compared
                label="Your bookmark"
                value={song.originalTitle ?? song.title}
                sub={`Saved ${dates.date(song.addedAt, { year: "always" })} · ${
                  lengthSec !== null
                    ? formatDuration(lengthSec)
                    : song.lengthState === "pending"
                      ? "length not read yet"
                      : "length unknown"
                }`}
              />
              {picked !== null && (
                <Compared
                  label="This video"
                  value={picked.title ?? `youtu.be/${picked.videoId}`}
                  sub={factsOf(picked) || "Pasted link"}
                />
              )}
            </Stack>
          </Part.Panel>
        </Grid>
      }
      footer={
        <DialogBar edge="bottom">
          <Stack direction="row" gap="sm" align="center">
            <Fill>
              <Text
                variant="caption"
                tone={conflict !== null ? "destructive" : "muted"}
                className="truncate"
              >
                {conflict ??
                  (picked !== null
                    ? "Title, tags and listens stay; the old link is kept in its info"
                    : "")}
              </Text>
            </Fill>
            {step !== null ? (
              <Button variant="outline" onClick={onDone}>
                Skip
              </Button>
            ) : (
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
            )}
            <Button disabled={!usable} onClick={use}>
              Use this video
            </Button>
          </Stack>
        </DialogBar>
      }
    />
  );
}

/** One line of the bookmark ↔ video comparison: its label beside the value. */
function Compared({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub: string;
}): ReactNode {
  return (
    <Stack direction="row" gap="md" align="start">
      <Text variant="caption" tone="faint" className={cn("w-24", rigidClass())}>
        {label}
      </Text>
      <Fill>
        <Stack gap="2xs">
          <Text variant="group" className="break-words">
            {value}
          </Text>
          <Text variant="caption" tone="faint">
            {sub}
          </Text>
        </Stack>
      </Fill>
    </Stack>
  );
}

/** The search's matches, best first; its loading, failed and empty states. */
function Matches({
  state,
  picked,
  onPick,
  onRetry,
}: {
  state: ResourceResult<VideoSearchState>;
  picked: Picked | null;
  onPick: (m: VideoMatch) => void;
  onRetry: () => void;
}): ReactNode {
  return matchResource(state, {
    loading: () => (
      <Part.State>
        <Loading label="Searching YouTube" />
      </Part.State>
    ),
    error: () => (
      <MatchList
        matches={[]}
        readiness={state}
        picked={picked}
        onPick={onPick}
      />
    ),
    ready: (s) => {
      switch (s.kind) {
        case "none":
          return (
            <Part.State>
              <Loading label="Searching YouTube" />
            </Part.State>
          );
        case "failed":
          return (
            <Part.State>
              <Placeholder
                tone="error"
                action={{ label: "Try again", run: onRetry }}
                actionAt="stacked"
              >
                {`YouTube's search failed: ${s.error}`}
              </Placeholder>
            </Part.State>
          );
        case "searching":
          return s.previous === null ? (
            <Part.State>
              <Loading label="Searching YouTube" />
            </Part.State>
          ) : (
            <Stack gap="none">
              <Part.State>
                <Loading label="Searching again" />
              </Part.State>
              <MatchList matches={s.previous} picked={picked} onPick={onPick} />
            </Stack>
          );
        case "found":
          return (
            <MatchList matches={s.matches} picked={picked} onPick={onPick} />
          );
      }
    },
  });
}

/** The matches as a list (search results held in memory, not records). */
function MatchList({
  matches,
  readiness,
  picked,
  onPick,
}: {
  matches: readonly VideoMatch[];
  /** The read behind them, when it failed: the list draws the failure. */
  readiness?: ResourceResult<unknown>;
  picked: Picked | null;
  onPick: (m: VideoMatch) => void;
}): ReactNode {
  const rows = useMemo(() => matches.map(toRow), [matches]);
  const byId = useMemo(
    () => new Map(matches.map((m) => [m.videoId, m])),
    [matches],
  );
  return (
    <DataView<VideoMatchRow>
      storageKey={MATCHES_VIEW}
      rows={rows}
      collection={videoMatchRow}
      rowKey={(m) => m.videoId}
      overrides={matchOverrides}
      place={MATCH_PLACE}
      cover={matchCover}
      toolbar={MATCHES_TOOLBAR}
      views={["list"]}
      defaultView="list"
      readiness={readiness}
      selectedRowId={picked?.videoId}
      // Asked once per row for its handler: picking happens on activation.
      rowActivation={(row) => {
        const m = byId.get(row.videoId);
        return m === undefined ? undefined : () => onPick(m);
      }}
      emptyState="Nothing on YouTube for this search."
    />
  );
}

/** The picked video, playing; before a pick, an empty frame. */
function Preview({ picked }: { picked: Picked | null }): ReactNode {
  const player = useYouTubePlayer();
  if (picked === null) {
    return (
      <Center
        axis="both"
        className="aspect-video w-full rounded-md border border-dashed text-muted-foreground"
      >
        <Icon icon={noteIcon} className="size-7" />
      </Center>
    );
  }
  return (
    <Clip className="aspect-video w-full rounded-md bg-black">
      <YouTubePlayer
        controller={player}
        videoId={picked.videoId}
        loop={null}
        autoplay
        controls
        className="size-full"
      />
    </Clip>
  );
}
