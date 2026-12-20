import { useState, type ReactNode } from "react";
import {
  useAppLinkProps,
  useSurfaceShown,
} from "@plugins/apps-core/plugins/tabs/web";
import { useConfig, useSetConfig } from "@plugins/config_v2/web";
import { youtubeWatchUrl } from "@plugins/integrations/plugins/youtube/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { matchResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Bar } from "@plugins/primitives/plugins/bar/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Button } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { InlinePopover } from "@plugins/primitives/plugins/overlay/plugins/popover/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { jukeboxSongs } from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { useAddSong } from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import { currentOfWindow, playableOf, type QueueSong } from "../../core";
import { jukeboxPlayerConfig } from "../../shared/config";
import { usePlayerState } from "../internal/pick-state";
import { usePlayback } from "../internal/playback";
import { usePlayerController } from "../internal/store";
import {
  useJukeboxTransport,
  type JukeboxTransport,
} from "../internal/transport";
import { QueuePanel } from "./queue-panel";
import { SeekLine, SongClock, SongPositionOf } from "./seek-line";
import { VideoSlot } from "./video-slot";
import { LiveSong, SongLink } from "./song-link";

const previousIcon = symbol("skip-previous");
const nextIcon = symbol("skip-next");
const playIcon = symbol("play-arrow");
const pauseIcon = symbol("pause");
const queueIcon = symbol("queue-music");
const autoplayIcon = symbol("all-inclusive");
const saveIcon = symbol("add");
const playHereIcon = symbol("devices");

/** What the bar shows as playing: the queue's song, or the Mix's pick. */
interface NowShown {
  readonly title: string;
  readonly artist: string | null;
  readonly youtubeId: string | null;
  /** The library song (null for a Mix pick): its folder and artist links. */
  readonly songId: string | null;
  /** A Mix pick: its id, for ＋ Save (null for a queue song). */
  readonly pickId: string | null;
}

/**
 * The player bar, under every Jukebox view (`JukeboxShell.BottomBar`): what
 * plays — the shared queue's song, whichever tab or device plays it —
 * (thumbnail — on the page playing it, a click grows it, and the bar, into
 * the video —, title, artist), ⏮ ▶ ⏭ (driving the music wherever it plays)
 * (where the song is: the band's top line, seekable on the page playing it,
 * and its time in the caption), where it plays from ("Playing
 * from Electro · 3 / 40", or "∞ YouTube autoplay · after <song>"), where it
 * plays when another page plays it ("Playing on Chrome on macOS", with Play
 * here), ＋ Save on a Mix pick not in the library, the Autoplay switch and the
 * queue. Reports the app on screen to the music service.
 */
export function PlayerBar(): ReactNode {
  const transport = useJukeboxTransport({ shown: useSurfaceShown() });
  const read = usePlayback();
  const controller = usePlayerController();
  const pick = usePlayerState(controller);
  const [videoAsked, setVideo] = useState(false);
  const appLinkProps = useAppLinkProps();
  return matchResource(read, {
    loading: () => null,
    ready: ({ queue }) => {
      const entry = currentOfWindow(queue);
      if (entry === null) return <IdleBar transport={transport} />;
      // The video is this page's player's: shown only where it plays.
      const video = videoAsked && controller !== null;
      const mix = queue.mix;
      // The Mix's pick is known only on the page playing it.
      const now: NowShown =
        mix !== null
          ? controller !== null
            ? {
                title:
                  pick.kind === "ready" && pick.title !== null
                    ? pick.title
                    : "Finding what YouTube plays next…",
                artist: pick.kind === "ready" ? pick.channel : null,
                youtubeId: pick.kind === "loading" ? null : pick.videoId,
                songId: null,
                pickId: pick.kind === "loading" ? null : pick.videoId,
              }
            : {
                title: "YouTube autoplay",
                artist: null,
                youtubeId: mix.seed.youtubeId,
                songId: null,
                pickId: null,
              }
          : {
              title: entry.song.title,
              artist: entry.song.artist,
              youtubeId: entry.song.youtubeId,
              songId: entry.song.id,
              pickId: null,
            };
      const elsewhere = transport.elsewhere;
      const sourceHref = queue.source?.href ?? null;
      return (
        // The seek line's host: the line sits on the band's top edge, outside
        // the Bar's own clip.
        <div className="relative">
          <SongPositionOf controller={controller} elsewhere={elsewhere}>
            {(position) => <SeekLine position={position} />}
          </SongPositionOf>
          <Bar tier="subpane">
            <Line className="w-full gap-md">
              <VideoSlot
                youtubeId={now.youtubeId}
                expanded={video}
                onToggle={
                  controller === null ? null : () => setVideo((v) => !v)
                }
              />
              <Fill>
                <Stack gap="none">
                  <LiveSong songId={now.songId}>
                    {(song) => (
                      <>
                        <Line>
                          {/* The title opens the song's folder: its tag, or the inbox. */}
                          <SongLink song={song} slot="place">
                            <Text variant="label">{now.title}</Text>
                          </SongLink>
                        </Line>
                        <Line>
                          <SongLink song={song} slot="artist">
                            <Text variant="caption" tone="muted">
                              {now.artist ?? "Unknown artist"}
                            </Text>
                          </SongLink>
                        </Line>
                      </>
                    )}
                  </LiveSong>
                </Stack>
              </Fill>
              <IconButton
                icon={previousIcon}
                label="Previous"
                onClick={transport.previous}
              />
              <IconButton
                icon={transport.playingAnywhere ? pauseIcon : playIcon}
                label={transport.playingAnywhere ? "Pause" : "Play"}
                onClick={transport.toggle}
              />
              <IconButton
                icon={nextIcon}
                label="Next"
                onClick={transport.next}
              />
              <Fill>
                <Stack gap="none">
                  <Line>
                    <Text variant="caption" tone="muted">
                      {queue.mix !== null ? (
                        `∞ YouTube autoplay · after ${queue.mix.seed.title}`
                      ) : (
                        <>
                          Playing from{" "}
                          {sourceHref !== null ? (
                            // Back to the view the queue was started from.
                            <button
                              type="button"
                              className="hover:underline"
                              title={`Open ${queue.source?.name ?? "it"}`}
                              {...appLinkProps(sourceHref)}
                            >
                              {queue.source?.name ?? "Queue"}
                            </button>
                          ) : (
                            (queue.source?.name ?? "Queue")
                          )}
                          {` · ${queue.index + 1} / ${queue.total}`}
                        </>
                      )}
                      <SongPositionOf
                        controller={controller}
                        elsewhere={elsewhere}
                      >
                        {(position) => <SongClock position={position} />}
                      </SongPositionOf>
                    </Text>
                  </Line>
                  {elsewhere !== null && elsewhere.playing ? (
                    <Line>
                      <Text variant="caption" tone="muted">
                        Playing on {elsewhere.device}
                      </Text>
                    </Line>
                  ) : null}
                </Stack>
              </Fill>
              {elsewhere !== null && elsewhere.playing ? (
                <Button variant="ghost" onClick={transport.play}>
                  <Icon icon={playHereIcon} /> Play here
                </Button>
              ) : null}
              {now.pickId !== null ? (
                <SaveButton videoId={now.pickId} title={now.title} />
              ) : null}
              <AutoplaySwitch />
              <InlinePopover
                side="top"
                align="end"
                width="lg"
                layout="fill"
                trigger={<IconButton icon={queueIcon} label="Queue" />}
              >
                <QueuePanel transport={transport} />
              </InlinePopover>
            </Line>
          </Bar>
        </div>
      );
    },
  });
}

/** ∞ Autoplay: when the queue ends, YouTube's Mix keeps playing. */
function AutoplaySwitch(): ReactNode {
  const { autoplay } = useConfig(jukeboxPlayerConfig);
  const setConfig = useSetConfig(jukeboxPlayerConfig);
  return (
    <IconButton
      icon={autoplayIcon}
      pressed={autoplay}
      pressedLook="marked"
      label={
        autoplay
          ? "Autoplay on: when the queue ends, YouTube's Mix keeps playing"
          : "Autoplay off: playback stops when the queue ends"
      }
      onClick={() => setConfig("autoplay", !autoplay)}
    />
  );
}

/**
 * ＋ Save on a Mix pick: adds it to the library's inbox. Shown only while the
 * pick is not a song already (looked up live by its YouTube id).
 */
function SaveButton({
  videoId,
  title,
}: {
  videoId: string;
  title: string;
}): ReactNode {
  const known = useLive(jukeboxSongs, {
    where: { youtubeId: videoId },
    count: true,
  });
  const addSong = useAddSong();
  const toast = useToast();
  // Only a pick known NOT to be a song offers Save: while the lookup loads
  // or failed, nothing.
  return matchResource(known, {
    loading: () => null,
    error: () => null,
    ready: (count) =>
      count > 0 ? null : (
        <Button
          variant="ghost"
          onClick={async () => {
            await addSong.mutateAsync({
              body: { url: youtubeWatchUrl(videoId), title },
            });
            toast({
              type: "jukebox-pick-saved",
              title: `Saved to the inbox · ${title}`,
              description: "",
              category: "confirmations",
            });
          }}
        >
          <Icon icon={saveIcon} /> Save
        </Button>
      ),
  });
}

/**
 * The bar before anything has played: a way to start — the library's most
 * recently saved songs (the library views start playback too).
 */
function IdleBar({ transport }: { transport: JukeboxTransport }): ReactNode {
  const recent = useLive(jukeboxSongs, {
    orderBy: [["addedAt", "desc"]],
    limit: 100,
  });
  return (
    <Bar tier="subpane">
      <Line className="w-full gap-md">
        <Fill>
          <Text variant="caption" tone="muted">
            Nothing playing
          </Text>
        </Fill>
        {matchResource(recent, {
          loading: () => null,
          ready: (rows) => {
            const songs: QueueSong[] = rows.flatMap((s) => {
              const p = playableOf(s);
              return p.kind === "playable" ? [p.song] : [];
            });
            return songs.length === 0 ? null : (
              <Button
                variant="ghost"
                onClick={() =>
                  transport.playList(songs, 0, {
                    name: "Recently saved",
                    href: null,
                  })
                }
              >
                <Icon icon={playIcon} /> Play recently saved
              </Button>
            );
          },
        })}
      </Line>
    </Bar>
  );
}
