import { useState, type ReactElement, type ReactNode } from "react";
import {
  useAppLinkProps,
  useSurfaceShown,
} from "@plugins/apps-core/plugins/tabs/web";
import { useConfig, useSetConfig } from "@plugins/config_v2/web";
import { youtubeWatchUrl } from "@plugins/integrations/plugins/youtube/core";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  foldResource,
  matchResource,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { Bar } from "@plugins/primitives/plugins/bar/web";
import { useElementSize } from "@plugins/primitives/plugins/dom/plugins/element-size/web";
import {
  Fill,
  fillClasses,
} from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { yieldClass } from "@plugins/primitives/plugins/css/plugins/yield/web";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import {
  Button,
  ControlSizeProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  IconButton,
  PrimaryActionLook,
} from "@plugins/primitives/plugins/icon-button/web";
import { InlinePopover } from "@plugins/primitives/plugins/overlay/plugins/popover/web";
import { useToast } from "@plugins/shell/plugins/notifications/web";
import { symbol, type IconRef } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { jukeboxSongs } from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { useAddSong } from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import { currentOfWindow, playableOf, type QueueSong } from "../../core";
import { jukeboxPlayerConfig } from "../../shared/config";
import { bandFit } from "../internal/band-fit";
import { usePlayerState } from "../internal/pick-state";
import { usePlayback } from "../internal/playback";
import { usePlayerController } from "../internal/store";
import {
  useJukeboxTransport,
  type JukeboxTransport,
} from "../internal/transport";
import { jukeboxTransportTheme } from "../internal/transport-theme";
import { QueuePanel } from "./queue-panel";
import { SongNames } from "./song-names";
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
        <PlayerBand
          seek={
            <SongPositionOf controller={controller} elsewhere={elsewhere}>
              {(position) => <SeekLine position={position} />}
            </SongPositionOf>
          }
          picture={
            <VideoSlot
              youtubeId={now.youtubeId}
              expanded={video}
              onToggle={controller === null ? null : () => setVideo((v) => !v)}
            />
          }
          video={video}
          song={
            <LiveSong songId={now.songId}>
              {(song) => (
                <>
                  <Line>
                    {/* The title opens the song's folder: its tag, or the inbox. */}
                    <SongLink song={song} slot="place">
                      <Text variant="label" strong>
                        {now.title}
                      </Text>
                    </SongLink>
                  </Line>
                  <Line>
                    <SongLink song={song} slot="artist">
                      <Text variant="caption" tone="faint">
                        {now.artist ?? "Unknown artist"}
                      </Text>
                    </SongLink>
                  </Line>
                </>
              )}
            </LiveSong>
          }
          transport={
            <TransportButtons
              playing={transport.playingAnywhere}
              playLabel={transport.playingAnywhere ? "Pause" : "Play"}
              onPlay={transport.toggle}
              transport={transport}
            />
          }
          caption={
            <>
              <PlaysFrom
                lead={
                  mix !== null ? "∞ YouTube autoplay · after" : "Playing from"
                }
                name={
                  mix === null && sourceHref !== null ? (
                    // Back to the view the queue was started from.
                    <button
                      type="button"
                      className={`hover:underline ${yieldClass("x")}`}
                      title={`Open ${queue.source?.name ?? "it"}`}
                      {...appLinkProps(sourceHref)}
                    >
                      <Text variant="tag" tone="primary" strong>
                        {queue.source?.name ?? "Queue"}
                      </Text>
                    </button>
                  ) : (
                    <Text variant="tag" tone="primary" strong>
                      {mix !== null
                        ? mix.seed.title
                        : (queue.source?.name ?? "Queue")}
                    </Text>
                  )
                }
              >
                {mix === null ? `· ${queue.index + 1} / ${queue.total}` : null}
                <SongPositionOf controller={controller} elsewhere={elsewhere}>
                  {(position) => <SongClock position={position} />}
                </SongPositionOf>
              </PlaysFrom>
              {elsewhere !== null && elsewhere.playing ? (
                <Line className="max-w-80">
                  <Text variant="tag" tone="faint">
                    Playing on {elsewhere.device}
                  </Text>
                </Line>
              ) : null}
            </>
          }
          end={(form) => (
            <>
              {elsewhere !== null && elsewhere.playing
                ? barButton(form, {
                    icon: playHereIcon,
                    label: "Play here",
                    onClick: transport.play,
                  })
                : null}
              {now.pickId !== null ? (
                <SaveButton
                  form={form}
                  videoId={now.pickId}
                  title={now.title}
                />
              ) : null}
              <AutoplaySwitch form={form} />
              <QueueButton form={form} transport={transport} />
            </>
          )}
        />
      );
    },
  });
}

/** How a switch at the band's end is drawn: its icon and words, or its icon. */
type BarButtonForm = "words" | "icon";

/**
 * The band: the seek line on its top edge, then what plays at the start, the
 * transport over its caption in the middle — centred in the window, whatever
 * stands either side — and the switches at the end. While the picture is the
 * video, the song's side takes all the slack: its title keeps its room.
 */
function PlayerBand({
  seek,
  picture,
  video = false,
  song,
  transport,
  caption,
  end,
}: {
  seek: ReactNode;
  picture: ReactNode;
  /** The picture is the video, grown. */
  video?: boolean;
  /** Two lines: the title, then who made it. */
  song: ReactNode;
  transport: ReactNode;
  /** Under the transport: where the music plays from. */
  caption: ReactNode;
  end: (form: BarButtonForm) => ReactNode;
}): ReactNode {
  const [measure, fit] = useElementSize((s) => bandFit(s.width));
  const now = (
    <Line className="gap-md">
      {picture}
      <Fill>
        <Stack gap="2xs">{song}</Stack>
      </Fill>
    </Line>
  );
  const middle = (
    <Theme
      name={subThemeScope(jukeboxTransportTheme)}
      surface="none"
      className={rigidClass()}
    >
      <Stack gap="xsm" align="center">
        {transport}
        {caption}
      </Stack>
    </Theme>
  );
  const switches = (
    <ControlSizeProvider size="xs">
      <Stack direction="row" gap="sm" align="center" justify="end">
        {end(fit === "row" ? "words" : "icon")}
      </Stack>
    </ControlSizeProvider>
  );
  return (
    // The seek line's host: it sits on the band's top edge, outside the Bar's
    // own clip.
    <div ref={measure} className="relative">
      {seek}
      <Bar tier="subpane">
        {fit === "stacked" ? (
          <Fill>
            <Stack gap="sm">
              <Line className="gap-lg">
                <Fill>{now}</Fill>
                {switches}
              </Line>
              {middle}
            </Stack>
          </Fill>
        ) : (
          <Line className="w-full gap-lg">
            <Fill>{now}</Fill>
            {middle}
            <div className={video ? rigidClass() : fillClasses("x")}>
              {switches}
            </div>
          </Line>
        )}
      </Bar>
    </div>
  );
}

/** The caption's line — "Playing from Electro · 3 / 40 · 0:21 / 2:44": where
 *  the music plays from, whose name gives way when the line is short, then
 *  where in it the song is. */
function PlaysFrom({
  lead,
  name,
  children,
}: {
  lead: string;
  name: ReactNode;
  children: ReactNode;
}): ReactNode {
  return (
    <Line className="max-w-80 gap-xs">
      <Text variant="tag" tone="faint" className={rigidClass()}>
        {lead}
      </Text>
      {name}
      <Text variant="tag" tone="faint" className={rigidClass()}>
        {children}
      </Text>
    </Line>
  );
}

/** ⏮ and ⏭ stay quiet beside Play until pointed at. */
const skipInk = "text-muted-foreground hover:text-foreground";

/** ⏮ ▶ ⏭. */
function TransportButtons({
  playing,
  playLabel,
  onPlay,
  transport,
}: {
  playing: boolean;
  playLabel: string;
  /** Null: what Play starts is not known yet. */
  onPlay: (() => void) | null;
  transport: JukeboxTransport;
}): ReactNode {
  return (
    <Line className="gap-md">
      <IconButton
        icon={previousIcon}
        label="Previous"
        className={skipInk}
        onClick={transport.previous}
      />
      <PrimaryActionLook>
        <IconButton
          icon={playing ? pauseIcon : playIcon}
          label={playLabel}
          disabled={onPlay === null}
          onClick={onPlay ?? undefined}
        />
      </PrimaryActionLook>
      <IconButton
        icon={nextIcon}
        label="Next"
        className={skipInk}
        onClick={transport.next}
      />
    </Line>
  );
}

/** One switch at the band's end, in the form its width leaves it. An element,
 *  not a component: a popover's trigger is handed its props directly. */
function barButton(
  form: BarButtonForm,
  {
    icon,
    label,
    tooltip,
    pressed,
    onClick,
  }: {
    icon: IconRef;
    label: string;
    tooltip?: string;
    pressed?: boolean;
    onClick?: () => void | Promise<void>;
  },
): ReactElement {
  return form === "icon" ? (
    <IconButton
      variant="outline"
      icon={icon}
      label={label}
      tooltip={tooltip}
      pressed={pressed}
      pressedLook="marked"
      onClick={onClick}
    />
  ) : (
    <Button
      variant="outline"
      tooltip={tooltip}
      pressed={pressed}
      pressedLook="marked"
      onClick={onClick}
    >
      <Icon icon={icon} /> {label}
    </Button>
  );
}

/** ≡ Queue: opens what plays next over the band. */
function QueueButton({
  form,
  transport,
}: {
  form: BarButtonForm;
  transport: JukeboxTransport;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <InlinePopover
      side="top"
      align="end"
      width="described"
      maxHeight="tall"
      layout="flow"
      open={open}
      onOpenChange={setOpen}
      trigger={barButton(form, {
        icon: queueIcon,
        label: "Queue",
        pressed: open,
      })}
    >
      <SongNames>
        <QueuePanel transport={transport} />
      </SongNames>
    </InlinePopover>
  );
}

/** ∞ Autoplay: when the queue ends, YouTube's Mix keeps playing. */
function AutoplaySwitch({ form }: { form: BarButtonForm }): ReactNode {
  const { autoplay } = useConfig(jukeboxPlayerConfig);
  const setConfig = useSetConfig(jukeboxPlayerConfig);
  const toast = useToast();
  return barButton(form, {
    icon: autoplayIcon,
    label: "Autoplay",
    pressed: autoplay,
    tooltip: autoplay
      ? "Autoplay on: when the queue ends, YouTube's Mix keeps playing"
      : "Autoplay off: playback stops when the queue ends",
    onClick: () => {
      // Refused (and said so by the config itself): nothing changed.
      if (!setConfig("autoplay", !autoplay)) return;
      toast({
        type: "jukebox-autoplay",
        title: autoplay
          ? "Autoplay off — stops when the queue ends"
          : "Autoplay on — continues with YouTube's Mix",
        description: "",
        category: "confirmations",
      });
    },
  });
}

/**
 * ＋ Save on a Mix pick: adds it to the library's inbox. Shown only while the
 * pick is not a song already (looked up live by its YouTube id).
 */
function SaveButton({
  form,
  videoId,
  title,
}: {
  form: BarButtonForm;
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
      count > 0
        ? null
        : barButton(form, {
            icon: saveIcon,
            label: "Save",
            onClick: async () => {
              await addSong.mutateAsync({
                body: { url: youtubeWatchUrl(videoId), title },
              });
              toast({
                type: "jukebox-pick-saved",
                title: `Saved to the inbox · ${title}`,
                description: "",
                category: "confirmations",
              });
            },
          }),
  });
}

/**
 * The band before anything has played: the round Play starts the library's
 * most recently saved songs (the library views start playback too).
 */
function IdleBar({ transport }: { transport: JukeboxTransport }): ReactNode {
  const recent = useLive(jukeboxSongs, {
    orderBy: [["addedAt", "desc"]],
    limit: 100,
  });
  // Null while they load, or when none of them plays: nothing to start.
  const playRecent = foldResource(recent, {
    loading: () => null,
    error: () => null,
    ready: (rows) => {
      const songs: QueueSong[] = rows.flatMap((s) => {
        const p = playableOf(s);
        return p.kind === "playable" ? [p.song] : [];
      });
      return songs.length === 0
        ? null
        : () =>
            transport.playList(songs, 0, {
              name: "Recently saved",
              href: null,
            });
    },
  });
  return (
    <PlayerBand
      seek={<SeekLine position={null} />}
      picture={<VideoSlot youtubeId={null} expanded={false} onToggle={null} />}
      song={
        <>
          <Line>
            <Text variant="label" strong>
              Nothing playing
            </Text>
          </Line>
          <Line>
            <Text variant="caption" tone="faint">
              Pick a tag, an artist, or shuffle everything
            </Text>
          </Line>
        </>
      }
      transport={
        <TransportButtons
          playing={false}
          playLabel="Play recently saved"
          onPlay={playRecent}
          transport={transport}
        />
      }
      // Why Play has nothing to start, when the read failed.
      caption={matchResource(recent, {
        loading: () => null,
        ready: () => null,
      })}
      end={(form) => (
        <>
          <AutoplaySwitch form={form} />
          <QueueButton form={form} transport={transport} />
        </>
      )}
    />
  );
}
