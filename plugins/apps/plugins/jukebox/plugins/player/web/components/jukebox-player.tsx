import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "@plugins/primitives/plugins/dom/plugins/focus-group/plugins/boundary/web";
import {
  YouTubePlayer,
  useYouTubePlayer,
  useYouTubePlayerState,
  type YouTubePlaybackState,
  type YouTubePlayerController,
} from "@plugins/integrations/plugins/youtube/web";
import {
  youtubeMixList,
  youtubeThumbnailUrl,
} from "@plugins/integrations/plugins/youtube/core";
import { useMediaSession } from "@plugins/media/plugins/media-session/web";
import {
  useEventCallback,
  useLatestRef,
} from "@plugins/primitives/plugins/latest-ref/web";
import { useTransport } from "@plugins/primitives/plugins/networking/web";
import {
  beaconEndpointOver,
  useEndpointMutation,
} from "@plugins/infra/plugins/endpoints/web";
import type { BackgroundMusicPlayerProps } from "@plugins/music/plugins/background/web";
import {
  useRecordListen,
  useReportVideoRefused,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import { jukeboxPlaylist } from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  currentOfWindow,
  ListenTracker,
  jukeboxPlayerOp,
  positionAt,
  type ActivePlayer,
} from "../../core";
import { deviceLabel, PAGE_ID } from "../internal/page";
import {
  useHoldPagePresence,
  usePlayback,
  usePlaybackWrites,
} from "../internal/playback";
import { usePagePlayer } from "../internal/store";
import { useJukeboxTransport } from "../internal/transport";

/**
 * The Jukebox's one YouTube player on this page — the `jukebox` background
 * music source's `Player`, rendered by the service at the page root while the
 * Jukebox is the music it plays (or warm, idle, while the music button's
 * panel is open), so playback outlives the app's views. It draws nothing in
 * place: the iframe is portalled into the stage, parked off screen until the
 * video card moves it on screen.
 *
 * It plays the SHARED queue (`jukebox.playback`, every tab and device):
 *
 * - The queue's song plays as one video; past the queue's end with Autoplay
 *   on, YouTube's Mix for its last song (`youtubeMixList`, from its pick 1).
 * - `playing` (the service's) plays and pauses it; a new song starts by
 *   itself only while playing. A queue move from any page is just a new song.
 * - It reports itself as the page making the sound when its video plays or
 *   pauses (the server's `active`), with where the song is — so another page
 *   shows "Playing on …" and starts there when the user plays it there.
 * - Another page taking the sound (it reports itself playing) pauses this
 *   one; another page's pause or resume of this page is followed.
 * - Starting a song another page was playing (Play here) starts it where
 *   that page is now; a page whose player comes back picks up where it was.
 * - Its music stopping here, or the page going away (`pagehide`, a beacon),
 *   releases its place. A page that goes without a word (crashed, offline,
 *   asleep) is released by the server: the player holds this page's presence
 *   subscribed, and its end past the live reconnect linger marks the page
 *   paused (a reconnect within it keeps the place). Coming back, the page
 *   follows that record: it pauses.
 * - A song that ends moves the queue on (the Mix moves by itself).
 * - A video YouTube refuses is reported (the dead-video ledger checks it
 *   with oEmbed too), marked in the queue and skipped; in the Mix, skipped.
 * - The browser's media session: title, artist, thumbnail, play / pause /
 *   next / previous / stop.
 * - The music button's volume (`gain`) is YouTube's level.
 * - Asked to play with nothing queued, it plays the whole library shuffled.
 * - Each queue entry heard here is a listen (`ListenTracker`): a play once
 *   heard for its threshold or to its end, a skip when left before. Only the
 *   page making the sound hears it; the Mix's picks are not library songs:
 *   not counted.
 */
export function JukeboxPlayer({
  playing,
  gain,
}: BackgroundMusicPlayerProps): ReactNode {
  // The music button's volume, as YouTube's 0–100 level.
  const audio = { volume: Math.round(gain * 100), muted: false };
  const controller = useYouTubePlayer();
  const pagePlayer = usePagePlayer();
  const playback = foldResource(usePlayback(), {
    loading: () => null,
    error: (error) => {
      throw error;
    },
    ready: (data) => data,
  });
  const transport = useJukeboxTransport();
  const writes = usePlaybackWrites();
  useHoldPagePresence();
  const report = useReportVideoRefused();
  const state = useYouTubePlayerState(controller);
  const latest = useLatestRef(playback);
  const playingRef = useLatestRef(playing);

  useEffect(() => {
    pagePlayer.setController(controller);
    return () => pagePlayer.setController(null);
  }, [pagePlayer, controller]);

  // The parking spot, on <body> while a player exists. Runs after a video
  // card's own layout effect (a parent's runs last), so a card mounted in the
  // same commit already holds the stage.
  useLayoutEffect(() => {
    const parking = pagePlayer.parking();
    document.body.appendChild(parking);
    if (!pagePlayer.stage().isConnected) pagePlayer.placeStage(parking);
    return () => parking.remove();
  }, [pagePlayer]);

  const queue = playback?.queue ?? null;
  const entry = queue === null ? null : currentOfWindow(queue);
  const mixSeed = queue?.mix?.seed ?? null;
  const entryKey = mixSeed === null ? (entry?.key ?? null) : null;

  /** Where this page's song is now, as the shared playback records it. */
  const here = () => ({
    key: entryKey,
    seconds: secondsOf(controller),
    duration: durationOf(controller),
  });

  // Play / pause as the service says, when it changes. A video loaded while
  // playing starts by itself (`autoplay`): a `play()` on top of that load
  // would re-cue the video not started yet, and a dead one is then never
  // reported. A change while the player is not ready (a Mix loading) is
  // applied once it is: `applied` moves only when the player was driven.
  // Starting here what another page was playing starts where it is now.
  const applied = useRef(playing);
  const ready = state.kind === "ready";
  useEffect(() => {
    if (applied.current === playing || !ready) return;
    applied.current = playing;
    if (playing) {
      const active = latest.current?.active ?? null;
      if (active !== null && active.pageId !== PAGE_ID) {
        seekToShared(controller, active, entryKey);
      }
      if (!controller.isPlaying) controller.play();
    }
    if (!playing && controller.isPlaying) controller.pause();
  }, [playing, ready, controller, latest, entryKey]);

  // Another page's word about the sound, when the shared record changes:
  // another page now plays → this one pauses (the last to start wins); this
  // page paused or resumed from elsewhere → followed. The record at mount is
  // the one this page starts from, never a change to follow.
  const active = playback?.active ?? null;
  const stamp =
    active === null
      ? null
      : `${active.pageId}|${active.playing}|${active.changedBy}|${active.position.at}`;
  const seen = useRef(stamp);
  useEffect(() => {
    if (seen.current === stamp) return;
    seen.current = stamp;
    const now = latest.current?.active ?? null;
    if (now === null) return;
    if (now.pageId !== PAGE_ID) {
      if (now.playing && playingRef.current) void transport.pause();
      return;
    }
    if (now.changedBy === PAGE_ID || now.playing === playingRef.current) return;
    if (now.playing) transport.play();
    else void transport.pause();
  }, [stamp, latest, playingRef, transport]);

  // Leaving: this page's music stopped (the player unmounts), or the page goes
  // away — a beacon, as a fetch may not outlive it. Only the page holding the
  // place gives it up; where its song was is kept for the next page to play.
  const pageTransport = useTransport();
  const release = useEndpointMutation(jukeboxPlayerOp);
  const leave = useEventCallback((how: "unmount" | "pagehide") => {
    if (latest.current?.active?.pageId !== PAGE_ID) return;
    const body = {
      pageId: PAGE_ID,
      op: { kind: "release" as const, ...here() },
    };
    if (how === "unmount") {
      release.mutate({ body });
    } else if (pageTransport.beacon !== null) {
      beaconEndpointOver(pageTransport)(jukeboxPlayerOp, {}, { body });
    }
  });
  useEffect(() => {
    const onPageHide = () => leave("pagehide");
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      leave("unmount");
    };
  }, [leave]);
  const heldPlace = () => latest.current?.active?.pageId === PAGE_ID;

  // Nothing queued yet, and asked to play: the whole library, shuffled. Read
  // only while that is so.
  const empty = playback !== null && entry === null;
  const library = useLive(
    jukeboxPlaylist,
    playing && empty ? LIBRARY_QUERY : null,
  );
  // Not read (or not answered yet): nothing to start. A failed read is thrown.
  const librarySongs = foldResource(library, {
    loading: () => null,
    error: (error) => {
      throw error;
    },
    ready: (playlist) => playlist.songs,
  });
  // Started once per answer: the queue fills a moment later, by the push.
  const shuffledFrom = useRef<readonly unknown[] | null>(null);
  useEffect(() => {
    if (librarySongs === null || !playing || !empty) return;
    if (shuffledFrom.current === librarySongs) return;
    shuffledFrom.current = librarySongs;
    if (librarySongs.length === 0) {
      void transport.pause();
      throw new Error("Nothing in the Jukebox library plays on YouTube");
    }
    void writes.queue({
      kind: "play-list",
      songs: shuffled(librarySongs),
      start: 0,
      source: { name: LIBRARY_SCOPE_NAME, href: null },
    });
  }, [librarySongs, playing, empty, transport, writes]);

  // Listens: the tracker follows the queue's entry playing (none in the Mix).
  const { mutate: recordListen } = useRecordListen();
  const [tracker] = useState(() => new ListenTracker());
  useEffect(() => {
    tracker.setRecorder((songId, kind) =>
      recordListen({ params: { id: songId }, body: { kind } }),
    );
  }, [tracker, recordListen]);
  const entrySongId = entry?.song.id ?? null;
  useEffect(() => {
    if (entryKey !== null && entrySongId !== null && mixSeed === null) {
      tracker.enter(entryKey, entrySongId);
    } else {
      tracker.leave();
    }
  }, [tracker, entryKey, entrySongId, mixSeed]);
  useEffect(() => () => tracker.leave(), [tracker]);

  // The next entry is the same video (Play next on the song playing): the
  // player's media does not change, so it is played again from the start.
  const lastEntry = useRef<{ key: number; youtubeId: string } | null>(null);
  useEffect(() => {
    if (entry === null || mixSeed !== null) {
      lastEntry.current = null;
      return;
    }
    const last = lastEntry.current;
    lastEntry.current = { key: entry.key, youtubeId: entry.song.youtubeId };
    if (
      last === null ||
      last.key === entry.key ||
      last.youtubeId !== entry.song.youtubeId ||
      controller.getSnapshot().kind !== "ready"
    ) {
      return;
    }
    controller.seek(0);
    if (playingRef.current) controller.play();
  }, [entry, mixSeed, controller, playingRef]);

  // A newly loaded song another page was at — or this page, before its
  // player went away — starts where the shared playback says it is.
  // Its length is known only now: the page holding the place says it again,
  // so other pages can draw where the song is (its "playing" report may have
  // come before the length did).
  const onReady = (duration: number) => {
    const active = latest.current?.active ?? null;
    if (active !== null) seekToShared(controller, active, entryKey);
    if (heldPlace()) reportHere(controller.isPlaying, duration);
  };

  /** `duration`: the length just announced, which the snapshot may not hold yet. */
  const reportHere = (isPlaying: boolean, duration?: number) => {
    const at = here();
    void writes.player({
      kind: "report",
      device: deviceLabel(navigator.userAgent),
      playing: isPlaying,
      ...at,
      duration: duration ?? at.duration,
    });
  };

  const onStateChange = (s: YouTubePlaybackState) => {
    // The listen: only a report about the queue's entry playing (not a late
    // one about the video before, not the Mix's).
    const at = controller.getSnapshot();
    const q = latest.current?.queue ?? null;
    const isEntry =
      q !== null &&
      q.mix === null &&
      at.kind === "ready" &&
      currentOfWindow(q)?.song.youtubeId === at.videoId;
    if (s === "playing") {
      if (isEntry) tracker.playing(at.duration);
    } else if (s === "ended") {
      if (isEntry) tracker.ended();
    } else {
      tracker.stopped();
    }
    // This page's sound, as the shared playback records it: playing makes it
    // the active page; a pause is said only by the page holding the place.
    if (s === "playing" || (s === "paused" && heldPlace())) {
      reportHere(s === "playing");
    }
    if (s !== "ended") return;
    const now = latest.current?.queue ?? null;
    // The Mix ran out (YouTube's Mix rarely does): stop.
    if (now?.mix !== null) {
      void transport.pause();
      return;
    }
    // Only the end of the entry playing moves on: a late end of the video
    // before (Next pressed as it ended) is not a second step.
    const snap = controller.getSnapshot();
    const current = currentOfWindow(now);
    if (snap.kind !== "ready" || current?.song.youtubeId !== snap.videoId)
      return;
    void transport.ended(current.key, "ended");
  };
  const onError = (code: number) => {
    const snap = controller.getSnapshot();
    const videoId = snap.kind === "error" ? snap.videoId : null;
    if (videoId !== null) {
      report.mutate({ params: { videoId }, body: { code } });
    }
    const now = latest.current?.queue ?? null;
    if (now === null) return;
    if (now.mix !== null) {
      // A refused pick is skipped; a Mix refused whole has nothing to skip to.
      if (snap.kind === "error" && snap.playlist !== null) controller.next();
      else void transport.pause();
      return;
    }
    const current = currentOfWindow(now);
    if (current === null || current.song.youtubeId !== videoId) return;
    tracker.refused();
    void transport.ended(current.key, "refused");
  };

  // What plays, for the media session: the queue's song, or the Mix's pick.
  const title =
    mixSeed !== null
      ? state.kind === "ready"
        ? (state.title ?? "YouTube autoplay")
        : "YouTube autoplay"
      : (entry?.song.title ?? "");
  const artist =
    mixSeed !== null
      ? state.kind === "ready"
        ? (state.channel ?? "")
        : ""
      : (entry?.song.artist ?? "");
  const videoId =
    mixSeed !== null
      ? state.kind === "loading"
        ? null
        : state.videoId
      : (entry?.song.youtubeId ?? null);
  useMediaSession(
    entry === null
      ? null
      : {
          title,
          artist: artist === "" ? "Jukebox" : artist,
          artwork:
            videoId === null
              ? []
              : [
                  {
                    url: youtubeThumbnailUrl(videoId),
                    sizes: "480x360",
                    type: "image/jpeg",
                  },
                ],
          playing,
          actions: {
            play: transport.play,
            pause: () => void transport.pause(),
            nexttrack: () => void transport.next(),
            previoustrack: () => void transport.previous(),
          },
        },
  );

  if (entry === null) return null;
  return createPortal(
    mixSeed !== null ? (
      <YouTubePlayer
        controller={controller}
        playlist={{ list: youtubeMixList(mixSeed.youtubeId), index: 1 }}
        autoplay={playing}
        audio={audio}
        onReady={onReady}
        onStateChange={onStateChange}
        onError={onError}
      />
    ) : (
      <YouTubePlayer
        controller={controller}
        videoId={entry.song.youtubeId}
        loop={null}
        autoplay={playing}
        audio={audio}
        onReady={onReady}
        onStateChange={onStateChange}
        onError={onError}
      />
    ),
    pagePlayer.stage(),
  );
}

/** Where the player's video is, in seconds (0 before it is ready). */
function secondsOf(controller: YouTubePlayerController): number {
  return controller.getSnapshot().kind === "ready"
    ? Math.max(0, controller.getCurrentTime())
    : 0;
}

/** How long the player's video is, in seconds (null until it is known). */
function durationOf(controller: YouTubePlayerController): number | null {
  // The controller's own reading: the published snapshot lags a state
  // change's callbacks (it is emitted after them).
  if (controller.getSnapshot().kind !== "ready") return null;
  const d = controller.getDuration();
  return d !== null && d > 0 ? d : null;
}

/** Below this far apart, the player is where the shared playback says already. */
const SEEK_SLACK_SECONDS = 2;

/**
 * Move this page's player to where the shared playback's song is — only when
 * that position is of the entry this page plays (`entryKey`).
 */
function seekToShared(
  controller: YouTubePlayerController,
  active: ActivePlayer,
  entryKey: number | null,
): void {
  if (entryKey === null || active.position.key !== entryKey) return;
  if (controller.getSnapshot().kind !== "ready") return;
  const target = positionAt(active, Date.now());
  if (Math.abs(target - controller.getCurrentTime()) < SEEK_SLACK_SECONDS)
    return;
  controller.seek(target);
}

/** The whole library, as the playlist read asks for it. */
const LIBRARY_QUERY = { scope: { kind: "all" } } as const;
/** What the player bar says a shuffled library plays from (Listen's Shuffle everything). */
const LIBRARY_SCOPE_NAME = "Everything";

/** A uniformly shuffled copy (Fisher–Yates). */
function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
