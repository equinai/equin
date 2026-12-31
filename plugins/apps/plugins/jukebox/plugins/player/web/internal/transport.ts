import { useMusicSource } from "@plugins/music/plugins/background/web";
import { useLatestRef } from "@plugins/primitives/plugins/latest-ref/web";
import {
  currentOfWindow,
  type ActivePlayer,
  type Playback,
  type QueueSong,
  type QueueSource,
} from "../../core";
import { PAGE_ID } from "./page";
import { usePlayback, usePlaybackWrites } from "./playback";
import { JUKEBOX_MUSIC_SOURCE } from "./source";
import { usePagePlayer } from "./store";

/**
 * Everything that moves the Jukebox's playback — what the library starts
 * playback with, and what the player bar, the queue panel, the media session
 * and the player itself drive it with. The queue is shared by every tab and
 * device (`jukebox.playback`), so a move here moves the music wherever it
 * plays. Playing and pausing HERE go through the background music service
 * (the Jukebox is its `jukebox` source), so one music plays at a time and it
 * outlives the app's views; a page that does not make the sound pauses the
 * page that does through the shared playback.
 */
export interface JukeboxTransport {
  /** Play `songs` from `start` — the queue becomes them, "Playing from `source`". */
  playList(
    songs: readonly QueueSong[],
    start: number,
    source: QueueSource | null,
  ): Promise<void>;
  /** Queue a song right after the one playing (plays now on an empty queue). */
  playNext(song: QueueSong): Promise<void>;
  /** Queue a song at the end (plays now on an empty queue). */
  addToQueue(song: QueueSong): Promise<void>;
  /** Play here (resume what the service holds paused, else start the Jukebox). */
  play(): void;
  /** Pause — here, or the page playing elsewhere. */
  pause(): Promise<void>;
  /** Play / pause — the music wherever it plays; with none playing, here. */
  toggle(): Promise<void>;
  /** The next song; past the queue's end, the Mix (Autoplay) or the end. */
  next(): Promise<void>;
  /** The song before; from the Mix's first pick, back to the queue. */
  previous(): Promise<void>;
  /** Play the queue entry `key`. */
  jump(key: number): Promise<void>;
  /** Play the Mix's pick at `index` (its playlist index) — on the page playing it. */
  playMixAt(index: number): void;
  /** Entry `key` ended or was refused (`refused`): move on as `next` does. */
  ended(key: number, how: "ended" | "refused"): Promise<void>;
  /** The service's view of the Jukebox here: current, and playing. */
  readonly isCurrent: boolean;
  readonly playing: boolean;
  /** The page making the sound when it is another one (else null). */
  readonly elsewhere: ActivePlayer | null;
  /** Music plays — here, or on the page playing elsewhere. */
  readonly playingAnywhere: boolean;
}

/** The active page when it is not this one. */
export function activeElsewhere(
  playback: Playback | null,
): ActivePlayer | null {
  const active = playback?.active ?? null;
  return active !== null && active.pageId !== PAGE_ID ? active : null;
}

/**
 * The Jukebox's transport. `shown`: the caller is an app view on screen —
 * the player bar is, so the service knows the app is in front (its music
 * pauses when the app is left, unless Keep playing across apps).
 */
export function useJukeboxTransport(
  opts: { readonly shown: boolean } = { shown: false },
): JukeboxTransport {
  const music = useMusicSource(JUKEBOX_MUSIC_SOURCE, opts);
  const pagePlayer = usePagePlayer();
  const writes = usePlaybackWrites();
  const read = usePlayback();
  const playback = read.status === "ready" ? read.data : null;
  // Actions read the latest pushed playback, never the render's.
  const latest = useLatestRef(playback);

  const loaded = (): Playback => {
    const now = latest.current;
    if (now === null)
      throw new Error("jukebox: the playback is not loaded yet");
    return now;
  };
  /** Another page makes the sound: a move there plays there, not here. */
  const soundsElsewhere = () =>
    activeElsewhere(latest.current)?.playing === true;
  const startIfIdle = (wasEmpty: boolean) => {
    if (soundsElsewhere()) return;
    if (wasEmpty || !music.isCurrent) music.play();
  };
  const isEmpty = () => {
    const now = latest.current;
    return now === null || currentOfWindow(now.queue) === null;
  };
  const stopIfEnded = (outcome: string) => {
    if (outcome === "end" && music.isCurrent) music.pause();
  };

  const elsewhere = activeElsewhere(playback);
  return {
    isCurrent: music.isCurrent,
    playing: music.playing,
    elsewhere,
    playingAnywhere: music.playing || elsewhere?.playing === true,
    playList: async (songs, start, source) => {
      await writes.queue({
        kind: "play-list",
        songs: [...songs],
        start,
        source,
      });
      if (!soundsElsewhere()) music.play();
    },
    playNext: async (song) => {
      const wasEmpty = isEmpty();
      await writes.queue({ kind: "enqueue", song, where: "next" });
      startIfIdle(wasEmpty);
    },
    addToQueue: async (song) => {
      const wasEmpty = isEmpty();
      await writes.queue({ kind: "enqueue", song, where: "end" });
      startIfIdle(wasEmpty);
    },
    play: () => (music.isCurrent ? music.resume() : music.play()),
    pause: async () => {
      if (music.playing) music.pause();
      else if (soundsElsewhere()) {
        await writes.player({ kind: "set-playing", playing: false });
      }
    },
    toggle: async () => {
      if (music.playing) music.pause();
      else if (soundsElsewhere()) {
        await writes.player({ kind: "set-playing", playing: false });
      } else if (music.isCurrent) music.resume();
      else music.play();
    },
    next: async () => {
      const { queue } = loaded();
      if (queue.mix !== null) {
        // The Mix's picks are its player's — the page playing it moves them;
        // before its playlist has loaded there is nothing to move to yet.
        const controller = pagePlayer.controller();
        const at = controller?.getSnapshot();
        if (at !== undefined && at.kind !== "loading" && at.playlist !== null) {
          controller?.next();
        }
        return;
      }
      const entry = currentOfWindow(queue);
      if (entry === null) return;
      stopIfEnded(await writes.queue({ kind: "next", from: entry.key }));
    },
    ended: async (key, how) => {
      stopIfEnded(
        await writes.queue(
          how === "ended"
            ? { kind: "next", from: key }
            : { kind: "refused", key },
        ),
      );
    },
    previous: async () => {
      const { queue } = loaded();
      const controller = pagePlayer.controller();
      if (queue.mix !== null && controller !== null) {
        const pick = controller.getSnapshot();
        const at =
          pick.kind === "loading" ? null : (pick.playlist?.index ?? null);
        // The Mix's first pick (1: its 0 is the seed, which just played).
        if (at !== null && at > 1) {
          controller.previous();
          return;
        }
      }
      const entry = currentOfWindow(queue);
      if (entry === null) return;
      await writes.queue({ kind: "previous", from: entry.key });
    },
    jump: async (key) => {
      await writes.queue({ kind: "jump", key });
      if (!soundsElsewhere()) music.play();
    },
    playMixAt: (index) => {
      const controller = pagePlayer.controller();
      if (controller === null)
        throw new Error("jukebox: no player for the Mix on this page");
      controller.playAt(index);
    },
  };
}
