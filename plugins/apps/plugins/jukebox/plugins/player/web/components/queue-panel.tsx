import { useState, type ReactNode } from "react";
import { useRevealOnActive } from "@plugins/primitives/plugins/dom/plugins/scroll-reveal/web";
import { youtubeThumbnailUrl } from "@plugins/integrations/plugins/youtube/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { Row } from "@plugins/primitives/plugins/css/plugins/row/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { useConfig } from "@plugins/config_v2/web";
import {
  jukeboxSongs,
  jukeboxVideoNames,
  VIDEO_NAMES_MAX,
  type VideoName,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { jukeboxPlayerConfig } from "../../shared/config";
import { matchResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { usePlayerState } from "../internal/pick-state";
import { usePlayback } from "../internal/playback";
import { usePlayerController } from "../internal/store";
import type { JukeboxTransport } from "../internal/transport";

/** How many of the queue's next entries (and of the Mix's picks) are listed. */
const SHOWN = 60;

/**
 * The queue panel, opened at the song playing: what already played above it
 * (the served window's entries before it — a refused one marked "Not
 * playable", skipped), then up next from it; a click plays an entry, and the
 * tail says the Mix follows with Autoplay on. In the Mix: the queue's played
 * songs and the Mix's picks before the one playing, then its picks from it,
 * each named as YouTube names it (its library title when it is a song), a
 * click plays it.
 */
export function QueuePanel({
  transport,
}: {
  transport: JukeboxTransport;
}): ReactNode {
  const read = usePlayback();
  const { autoplay } = useConfig(jukeboxPlayerConfig);
  return matchResource(read, {
    loading: () => null,
    ready: ({ queue }) => {
      // The served window starts at `offset`; `at` is the entry playing in it.
      const at = Math.max(queue.index - queue.offset, 0);
      const entries = queue.entries.map((entry, i) => ({
        entry,
        index: queue.offset + i,
      }));
      const entryRow = ({ entry, index }: (typeof entries)[number]) => (
        <QueueRow
          key={entry.key}
          youtubeId={entry.song.youtubeId}
          title={entry.song.title}
          sub={entry.refused ? "Not playable — skipped" : entry.song.artist}
          current={queue.mix === null && index === queue.index}
          dimmed={entry.refused}
          onPlay={() => void transport.jump(entry.key)}
        />
      );
      if (queue.mix !== null) {
        // The queue rests on the Mix's seed: it played, with all before it.
        return (
          <MixPicks
            seedTitle={queue.mix.seed.title}
            played={entries.slice(0, at + 1).map(entryRow)}
            transport={transport}
          />
        );
      }
      const source = queue.source;
      return (
        <Stack gap="none">
          <Played>{entries.slice(0, at).map(entryRow)}</Played>
          <OpenedHere past={at > 0}>
            <PanelHeading>
              Up next{source !== null ? ` · ${source.name}` : ""}
            </PanelHeading>
          </OpenedHere>
          {entries.length === 0 ? (
            <Row>
              <Text variant="body" tone="faint">
                Queue is empty.
              </Text>
            </Row>
          ) : null}
          {entries.slice(at, at + SHOWN).map(entryRow)}
          {autoplay && entries.length > 0 ? (
            <PanelHeading>∞ Then YouTube's Mix keeps playing</PanelHeading>
          ) : null}
        </Stack>
      );
    },
  });
}

/** What already played, under its heading; nothing when nothing did. */
function Played({ children }: { children: ReactNode[] }): ReactNode {
  if (children.length === 0) return null;
  return (
    <>
      <PanelHeading>Played</PanelHeading>
      {children}
    </>
  );
}

/** Where the panel opens: scrolled to the top, past what already played (at
 *  the panel's own top when nothing did). */
function OpenedHere({
  past,
  children,
}: {
  /** Something already played above it. */
  past: boolean;
  children: ReactNode;
}): ReactNode {
  // As it was when the panel opened: the next song moves nothing the user
  // scrolled to.
  const [openedPast] = useState(past);
  const ref = useRevealOnActive(openedPast, {
    revealOnMount: true,
    block: "start",
    scope: "nearest",
  });
  return <div ref={ref}>{children}</div>;
}

function MixPicks({
  seedTitle,
  played,
  transport,
}: {
  seedTitle: string;
  /** The queue's rows that played before the Mix, its seed last. */
  played: ReactNode[];
  transport: JukeboxTransport;
}): ReactNode {
  const controller = usePlayerController();
  const pick = usePlayerState(controller);
  const playlist = pick.kind === "loading" ? null : pick.playlist;
  // The Mix's picks are known only on the page playing it.
  if (controller === null || playlist === null) {
    return (
      <Stack gap="none">
        <Played>{played}</Played>
        <OpenedHere past={played.length > 0}>
          <PanelHeading>
            {controller === null
              ? `YouTube's Mix after “${seedTitle}” plays on the page playing it`
              : `Finding what YouTube plays after “${seedTitle}”…`}
          </PanelHeading>
        </OpenedHere>
      </Stack>
    );
  }
  // The Mix's 0 is the seed itself, already listed as the queue's last.
  const picks = playlist.ids
    .map((id, index) => ({ id, index }))
    .slice(1, playlist.index + SHOWN);
  const before = picks.filter((p) => p.index < playlist.index);
  const from = picks.filter((p) => p.index >= playlist.index);
  return (
    <PickNames ids={picks.map((p) => p.id)}>
      {(names) => {
        const pickRow = ({ id, index }: (typeof picks)[number]) => {
          const current = index === playlist.index;
          const name = names.of(id);
          return (
            <QueueRow
              key={`${index}-${id}`}
              youtubeId={id}
              title={
                name?.title ??
                (current && pick.kind === "ready" && pick.title !== null
                  ? pick.title
                  : names.loading
                    ? "…"
                    : "A YouTube video")
              }
              sub={
                name === undefined
                  ? "From YouTube"
                  : name.inLibrary
                    ? "In your library"
                    : name.channel
              }
              current={current}
              dimmed={false}
              onPlay={() => transport.playMixAt(index)}
            />
          );
        };
        return (
          <Stack gap="none">
            <Played>{[...played, ...before.map(pickRow)]}</Played>
            <OpenedHere past={played.length > 0}>
              <PanelHeading>
                Up next · YouTube Mix after “{seedTitle}”
              </PanelHeading>
            </OpenedHere>
            {from.map(pickRow)}
          </Stack>
        );
      }}
    </PickNames>
  );
}

/** What a Mix pick is called: its library title when it is a song, else YouTube's. */
interface PickName {
  readonly title: string;
  readonly channel: string;
  readonly inLibrary: boolean;
}

interface PickNamesRead {
  /** Its name, or undefined: not known (yet, while `loading`). */
  of(id: string): PickName | undefined;
  readonly loading: boolean;
}

/**
 * The Mix's picks named, by YouTube id (both read live): a library song by
 * its own title, any other video as YouTube names it (`jukebox.video-names`).
 */
function PickNames({
  ids,
  children,
}: {
  ids: readonly string[];
  children: (names: PickNamesRead) => ReactNode;
}): ReactNode {
  const asked = [...new Set(ids)].slice(0, VIDEO_NAMES_MAX);
  const songs = useLive(jukeboxSongs, {
    where: { youtubeId: { in: asked } },
    limit: VIDEO_NAMES_MAX,
  });
  const youtube = useLive(jukeboxVideoNames, { ids: asked });
  const library = new Map<string, string>();
  if (songs.status === "ready") {
    for (const s of songs.data) {
      if (s.youtubeId !== null) library.set(s.youtubeId, s.title);
    }
  }
  const named = new Map<string, VideoName>();
  if (youtube.status === "ready") {
    for (const n of youtube.data.names) named.set(n.videoId, n);
  }
  return children({
    loading: songs.status === "loading" || youtube.status === "loading",
    of: (id) => {
      const yt = named.get(id);
      const title = library.get(id);
      if (title !== undefined) {
        return { title, channel: yt?.channel ?? "", inLibrary: true };
      }
      return yt === undefined
        ? undefined
        : { title: yt.title, channel: yt.channel, inLibrary: false };
    },
  });
}

function PanelHeading({ children }: { children: ReactNode }): ReactNode {
  return (
    <Row>
      <Text variant="eyebrow" tone="faint">
        {children}
      </Text>
    </Row>
  );
}

function QueueRow({
  youtubeId,
  title,
  sub,
  current,
  dimmed,
  onPlay,
}: {
  youtubeId: string;
  title: string;
  /** The line under the title; null: none (no artist known). */
  sub: string | null;
  current: boolean;
  dimmed: boolean;
  onPlay: () => void;
}): ReactNode {
  return (
    <Row onClick={onPlay} selected={current}>
      <Fill>
        <Line className={`gap-lg ${dimmed ? "opacity-50" : ""}`}>
          <img
            src={youtubeThumbnailUrl(youtubeId, "default")}
            alt=""
            className={`${rigidClass()} aspect-video w-14 rounded-sm object-cover`}
          />
          <Fill>
            <Stack gap="none">
              <Line>
                <Text variant="label" tone={current ? "primary" : "default"}>
                  {title}
                </Text>
              </Line>
              {sub === null ? null : (
                <Line>
                  <Text variant="caption" tone="faint">
                    {sub}
                  </Text>
                </Line>
              )}
            </Stack>
          </Fill>
        </Line>
      </Fill>
    </Row>
  );
}
