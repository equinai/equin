import { snapPlaybackRate } from "../../core";
import type {
  YTNamespace,
  YTPlayer,
  YTPlayerStateCodes,
  YTPlaylistRequest,
} from "./iframe-api";

/** A stretch of the video, in seconds: `[start, end)`. */
export interface YouTubeRange {
  start: number;
  end: number;
}

/**
 * What the viewer hears. `volume` is 0–100; `muted` silences the video
 * without pausing it, so a muted video still keeps time for whatever follows
 * its playhead.
 */
export interface YouTubeAudio {
  volume: number;
  muted: boolean;
}

/**
 * A YouTube playlist to play instead of one video — a `PL…` list, or a video's
 * Mix (`youtubeMixList(videoId)` from core), the continuation youtube.com plays.
 */
export interface YouTubePlaylist {
  list: string;
  /** The entry to start at, 0-based (a Mix's 0 is its seed video). */
  index: number;
}

/** Where a playing playlist is: its video ids in order and the one playing. */
export interface YouTubePlaylistPosition {
  list: string;
  ids: readonly string[];
  /** The entry playing — `ids[index]` is the state's `videoId`. */
  index: number;
}

/** What the player reports about itself, for rendering. */
export type YouTubePlayerState =
  /**
   * The API script or the player iframe is not ready yet — or, for a
   * playlist, the playlist has not loaded yet (no entry known).
   */
  | { kind: "loading" }
  | {
      kind: "ready";
      /** The video the player holds — for a playlist, the entry playing now. */
      videoId: string;
      /** The video's title, or `null` until the player has its metadata. */
      title: string | null;
      /** The video's channel name, or `null` until the player has its metadata. */
      channel: string | null;
      /** For a playlist, where it is; `null` for a single video. */
      playlist: YouTubePlaylistPosition | null;
      /** Playing, or asked to and on the way to it (see `isPlaying`). */
      playing: boolean;
      /**
       * This video has played at least once since it loaded — so the iframe
       * holds one of its frames, not YouTube's cued title card.
       */
      started: boolean;
      /** Seconds, or `null` until the video's metadata has loaded. */
      duration: number | null;
    }
  /** YouTube refused this video. `code` is the IFrame API's error code. */
  | {
      kind: "error";
      /** The refused video; `null` when YouTube refused a playlist before it loaded any entry. */
      videoId: string | null;
      code: number;
      /** For a playlist, where it is (`next()` skips the refused entry); `null` for a single video. */
      playlist: YouTubePlaylistPosition | null;
    };

/** The IFrame API's player states, by name. */
export type YouTubePlaybackState =
  "unstarted" | "ended" | "playing" | "paused" | "buffering" | "cued";

export interface YouTubePlayerCallbacks {
  /** Once per loaded video, when its duration is known. */
  onReady?: (duration: number) => void;
  /** Once per loaded video, the first time it actually plays. */
  onPlaying?: () => void;
  /**
   * YouTube refused the video. Codes: 2 bad parameter, 5 HTML5 player error,
   * 100 not found or private, 101 / 150 embedding not allowed (150 also covers
   * region blocks and sign-in-required videos).
   */
  onError?: (code: number) => void;
  /** Every raw state change, by name. */
  onStateChange?: (state: YouTubePlaybackState) => void;
}

/** One video, or a playlist. */
export type YouTubeMedia =
  { kind: "video"; videoId: string } | ({ kind: "playlist" } & YouTubePlaylist);

/** What `<YouTubePlayer>` asks the controller to show. */
export interface YouTubeSource {
  media: YouTubeMedia;
  /** Always `null` for a playlist. */
  loop: YouTubeRange | null;
  autoplay: boolean;
  /** `null` leaves the audio as YouTube has it. */
  audio: YouTubeAudio | null;
}

/**
 * The imperative handle on one embedded player — see the plugin CLAUDE.md for
 * the looping contract. Created by `useYouTubePlayer()`, bound to an iframe by
 * `<YouTubePlayer controller>`.
 */
export interface YouTubePlayerController {
  /**
   * Play. With a loop and the playhead outside it, starts from the loop's
   * start. Throws `YouTubePlayerNotReadyError` before the player is ready.
   */
  play(): void;
  pause(): void;
  /**
   * Playing, or on the way to it: `true` from `play()` and `false` from
   * `pause()` on, without waiting for YouTube to report it. `false` before
   * ready.
   */
  readonly isPlaying: boolean;
  /** Strictly playing: media time is advancing (not buffering, not paused). */
  readonly isAdvancing: boolean;
  /**
   * Play `[start, end)` once, then go back to looping `loop` from its start
   * (or pause at `end` when there is no loop). A later `seek` cancels the pass.
   */
  playRange(start: number, end: number): void;
  /** Jump to `seconds`. Cancels a `playRange` pass in progress. */
  seek(seconds: number): void;
  getCurrentTime(): number;
  /** Seconds, or `null` until the video's metadata has loaded. */
  getDuration(): number | null;
  /** The rate the video plays at (1 = normal speed). */
  getPlaybackRate(): number;
  /**
   * Ask for a playback rate. The video takes only the rates it supports, so
   * the request is snapped to one (`snapPlaybackRate`: the nearest, and at
   * least one step off the current rate toward the request), and the promise
   * resolves to the rate the player reports once it really changed — never a
   * rate it is not playing. Requests made before the player answered share one
   * promise, which resolves to where the LAST of them lands.
   */
  setPlaybackRate(rate: number): Promise<number>;

  /**
   * Playlist navigation: play the next / previous entry, or the entry at
   * `index` (of the state's `playlist.ids`). Each plays — it is the viewer
   * picking a song. The state's `videoId` follows once the player reports the
   * new entry. Throw `YouTubePlayerNotReadyError` until the state is `ready`
   * (or `error`) with a `playlist`, and a plain `Error` when the player holds
   * a single video.
   */
  next(): void;
  previous(): void;
  playAt(index: number): void;

  /** `useSyncExternalStore` pair for the player's state. */
  subscribe(listener: () => void): () => void;
  getSnapshot(): YouTubePlayerState;

  /**
   * `useSyncExternalStore` pair for the playhead: while at least one listener
   * is subscribed and the video plays, the time is read once per animation
   * frame. `getPlayhead` is `null` while the player is not ready.
   */
  subscribePlayhead(listener: () => void): () => void;
  getPlayhead(): number | null;
}

export class YouTubePlayerNotReadyError extends Error {
  constructor(method: string) {
    super(
      `YouTubePlayerController.${method}() was called before the player was ready — gate it on useYouTubePlayerState(controller).kind === "ready"`,
    );
    this.name = "YouTubePlayerNotReadyError";
  }
}

/**
 * How close to a boundary counts as "reached". The timer fires on wall time,
 * the video runs on media time, and the two drift by a few milliseconds; a
 * boundary this close is treated as hit rather than re-armed for a sliver.
 */
const BOUNDARY_EPSILON_S = 0.05;
/** The shortest re-arm, so a video lagging its deadline cannot spin the timer. */
const MIN_REARM_MS = 15;
/**
 * The IFrame API's `getCurrentTime()` is the last value the iframe posted, not
 * a live read, so it can trail by a few hundred milliseconds. While the video
 * advances, the time is extrapolated from the last change by wall time — at
 * most this far, so a stall the player never reported cannot run away.
 */
const MAX_EXTRAPOLATION_S = 0.5;

const STATE_NAMES: Partial<Record<number, YouTubePlaybackState>> = {
  [-1]: "unstarted",
  0: "ended",
  1: "playing",
  2: "paused",
  3: "buffering",
  5: "cued",
};

interface Attached {
  player: YTPlayer;
  codes: YTPlayerStateCodes;
  /** `true` once the IFrame API's `onReady` has fired. */
  ready: boolean;
  /** What was last loaded or cued: one video, or a playlist. */
  media: YouTubeMedia | null;
  /**
   * The video the player holds (last loaded or cued). For a playlist, the
   * entry playing — followed from the player on every report, `null` until
   * the playlist has loaded.
   */
  videoId: string | null;
  /** For a playlist, its ids and the entry playing; `null` until loaded (and for a video). */
  playlist: { ids: readonly string[]; index: number } | null;
  /** `getVideoData()`'s title and channel for `videoId`, `null` until known. */
  title: string | null;
  channel: string | null;
  duration: number | null;
  readyAnnounced: boolean;
  playingAnnounced: boolean;
  error: number | null;
  /**
   * Whether the video was last asked to play (a play, an autoplay load) or not
   * to (a pause, a cue). Kept apart from `reported` because YouTube does not
   * answer every command: a pause sent while it buffers stops the video, but
   * PAUSED is reported only once the buffer fills — never, if it does not. A
   * video asked to play is also starting: a seek is then a plain `seekTo`,
   * never a re-cue (which would stop it).
   */
  asked: boolean;
  /**
   * The last state code the player reported, `null` while it has said nothing
   * since the last load or play: what it said before is not an answer to it.
   */
  reported: number | null;
  /**
   * A cue sent and not yet reported (CUED). The iframe applies a cue whenever
   * it lands, so a command sent meanwhile can be undone by it (a play landing
   * cued, a seek snapped back) — a seek or play of the unstarted video is
   * HELD in `held` until the cue is reported, then sent in order.
   */
  cueInFlight: boolean;
  /** The start time the video was cued at, `null` when it was loaded to play by itself. */
  cuedAt: number | null;
  /** What the unstarted video was asked while a cue was in flight: a time to cue (null: none) and whether to play. */
  held: { seconds: number | null; play: boolean } | null;
  /** Last distinct raw `getCurrentTime()`, the media time it stands for, and when it was seen. */
  anchor: { raw: number; media: number; wall: number } | null;
}

/**
 * A rate request in flight. `target` is the snapped rate sent to the player,
 * or `null` while the request is HELD: before the video has played it lists
 * no rates, so `requested` waits for the first PLAYING to be snapped and sent.
 * Every request until the player answers shares `promise`.
 */
interface PendingRate {
  target: number | null;
  requested: number;
  promise: Promise<number>;
  resolve: (rate: number) => void;
}

export class YouTubePlayerControllerImpl implements YouTubePlayerController {
  private attached: Attached | null = null;
  private source: YouTubeSource | null = null;
  private callbacks: () => YouTubePlayerCallbacks = () => ({});
  /** A `playRange` pass in progress; takes precedence over the loop. */
  private pass: YouTubeRange | null = null;
  private boundaryTimer: ReturnType<typeof setTimeout> | null = null;
  /** A rate asked for that the player has not reported yet. */
  private pendingRate: PendingRate | null = null;

  private readonly listeners = new Set<() => void>();
  private snapshot: YouTubePlayerState = { kind: "loading" };

  private readonly playheadListeners = new Set<() => void>();
  private playhead: number | null = null;
  private frame: number | null = null;

  // ── binding (called by <YouTubePlayer>) ────────────────────────────────────

  /** Record what should be shown; applied now if the player is ready. */
  setSource(source: YouTubeSource): void {
    const previous = this.source;
    this.source = source;
    const a = this.attached;
    if (a === null || !a.ready) return;
    if (previous === null || !sameMedia(a.media, source.media)) {
      this.load(a, source);
      return;
    }
    if (!sameRange(previous.loop, source.loop)) this.applyLoopChange(a);
    if (!sameAudio(previous.audio, source.audio)) this.applyAudio(a);
  }

  setCallbacks(read: () => YouTubePlayerCallbacks): void {
    this.callbacks = read;
  }

  /**
   * Create the YouTube player in `element` (which the API replaces with its
   * iframe). `controls` shows YouTube's own bar — for a video the viewer plays
   * by hand rather than one the app drives.
   */
  attach(
    yt: YTNamespace,
    element: HTMLElement,
    { controls }: { controls: boolean },
  ): void {
    if (this.attached !== null) {
      throw new Error("YouTubePlayerController is already bound to a player");
    }
    const player = new yt.Player(element, {
      width: "100%",
      height: "100%",
      playerVars: {
        // By default the app owns play / pause / seek; YouTube's own bar
        // would let the viewer wander out of the loop the app is keeping.
        controls: controls ? 1 : 0,
        // The iframe's keyboard shortcuts would fight the host app's.
        disablekb: 1,
        fs: 0,
        iv_load_policy: 3,
        modestbranding: 1,
        playsinline: 1,
        rel: 0,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          const a = this.attached;
          if (a === null) return;
          a.ready = true;
          a.player.getIframe().style.display = "block";
          this.applyAudio(a);
          if (this.source !== null) this.load(a, this.source);
          else this.emit();
        },
        onStateChange: (event) => this.onStateChange(event.data),
        onError: (event) => this.onError(event.data),
        onAutoplayBlocked: () => this.onAutoplayBlocked(),
        onPlaybackRateChange: (event) => {
          this.rearm();
          this.settleRate(event.data);
        },
      },
    });
    this.attached = {
      player,
      codes: yt.PlayerState,
      ready: false,
      media: null,
      videoId: null,
      playlist: null,
      title: null,
      channel: null,
      duration: null,
      readyAnnounced: false,
      playingAnnounced: false,
      error: null,
      asked: false,
      reported: null,
      cueInFlight: false,
      cuedAt: null,
      held: null,
      anchor: null,
    };
    this.emit();
  }

  /** Destroy the player; the controller goes back to `loading`. */
  detach(): void {
    const a = this.attached;
    this.clearBoundary();
    this.stopFrames();
    this.attached = null;
    this.pass = null;
    this.pendingRate = null;
    this.playhead = null;
    a?.player.destroy();
    this.emit();
    this.notifyPlayhead();
  }

  // ── controller API ─────────────────────────────────────────────────────────

  get isPlaying(): boolean {
    return this.attached !== null && playingOf(this.attached);
  }

  get isAdvancing(): boolean {
    return this.attached !== null && advancingOf(this.attached);
  }

  play(): void {
    const a = this.requireReady("play");
    const loop = this.source?.loop ?? null;
    if (this.pass === null && loop !== null) {
      const t = this.mediaTime(a);
      // Ended counts as outside: a loop end rounded past the video's own.
      if (
        a.reported === a.codes.ENDED ||
        t < loop.start ||
        t >= loop.end - BOUNDARY_EPSILON_S
      ) {
        this.seekPlayer(a, loop.start);
      }
    }
    this.start(a);
  }

  pause(): void {
    const a = this.requireReady("pause");
    this.clearBoundary();
    this.stop(a);
  }

  playRange(start: number, end: number): void {
    const a = this.requireReady("playRange");
    if (!(end > start)) {
      throw new Error(`playRange: end (${end}) must be after start (${start})`);
    }
    this.pass = { start, end };
    this.seekPlayer(a, start);
    this.start(a);
  }

  seek(seconds: number): void {
    const a = this.requireReady("seek");
    this.pass = null;
    this.seekPlayer(a, seconds);
  }

  getCurrentTime(): number {
    return this.mediaTime(this.requireReady("getCurrentTime"));
  }

  getDuration(): number | null {
    return this.requireReady("getDuration").duration;
  }

  getPlaybackRate(): number {
    return this.requireReady("getPlaybackRate").player.getPlaybackRate() || 1;
  }

  setPlaybackRate(rate: number): Promise<number> {
    const a = this.requireReady("setPlaybackRate");
    const playing = a.player.getPlaybackRate() || 1;
    if (this.pendingRate === null && rate === playing) {
      return Promise.resolve(playing);
    }
    const pending = this.pendingRateRequest(rate);
    const available = a.player.getAvailablePlaybackRates();
    // Before the video has played it lists no rates: hold the request, and
    // send it when the video first plays (`applyHeldRate`).
    if (available === undefined) {
      pending.target = null;
      return pending.promise;
    }
    this.sendRate(a, pending, available);
    return pending.promise;
  }

  next(): void {
    this.navigate(this.requirePlaylist("next"), (p) => p.nextVideo());
  }

  previous(): void {
    this.navigate(this.requirePlaylist("previous"), (p) => p.previousVideo());
  }

  playAt(index: number): void {
    const a = this.requirePlaylist("playAt");
    const ids = a.playlist?.ids ?? [];
    if (!Number.isInteger(index) || index < 0 || index >= ids.length) {
      throw new RangeError(
        `playAt(${index}): the playlist has ${ids.length} entries`,
      );
    }
    this.navigate(a, (p) => p.playVideoAt(index));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): YouTubePlayerState => this.snapshot;

  subscribePlayhead = (listener: () => void): (() => void) => {
    this.playheadListeners.add(listener);
    this.readPlayhead();
    this.syncFrames();
    return () => {
      this.playheadListeners.delete(listener);
      this.syncFrames();
    };
  };

  getPlayhead = (): number | null => this.playhead;

  // ── internals ──────────────────────────────────────────────────────────────

  private requireReady(method: string): Attached {
    const a = this.attached;
    if (a === null || !a.ready) throw new YouTubePlayerNotReadyError(method);
    return a;
  }

  /**
   * Ask the video to play — every play goes through here, as every pause goes
   * through `stop`. An unstarted video with a cue in flight plays once the cue
   * lands: a play sent now can be undone by it (the video lands cued, not
   * playing).
   */
  private start(a: Attached): void {
    if (a.cueInFlight && this.unstarted(a)) {
      a.held = { seconds: a.held?.seconds ?? null, play: true };
      this.publish();
      return;
    }
    this.pin(a);
    a.asked = true;
    if (!advancingOf(a)) a.reported = null;
    a.player.playVideo();
    // Played again before a pause was even reported: the pause took the timer.
    if (advancingOf(a)) this.rearm();
    this.publish();
  }

  /** Ask the video not to play. It counts as stopped from here on, whenever YouTube says so. */
  private stop(a: Attached): void {
    if (a.held !== null) a.held = { ...a.held, play: false };
    this.pin(a);
    a.asked = false;
    a.player.pauseVideo();
    this.publish();
  }

  /**
   * Move a playlist to another entry, which plays (whatever the iframe reports
   * on the way): the pass and loop timer of the entry leaving go with it.
   */
  private navigate(a: Attached, send: (player: YTPlayer) => void): void {
    this.clearBoundary();
    this.pass = null;
    a.held = null;
    this.pin(a);
    a.asked = true;
    a.reported = null;
    send(a.player);
    this.publish();
  }

  /**
   * Fix the media time as of now, before `asked` or `reported` changes whether
   * it advances — so a resume does not extrapolate across the pause.
   */
  private pin(a: Attached): void {
    const media = this.mediaTime(a);
    if (a.anchor !== null) {
      a.anchor = { raw: a.anchor.raw, media, wall: performance.now() };
    }
  }

  /** Tell every follower what the player does now. */
  private publish(): void {
    this.emit();
    this.readPlayhead();
    this.syncFrames();
  }

  private requirePlaylist(method: string): Attached {
    const a = this.requireReady(method);
    if (a.media?.kind !== "playlist") {
      throw new Error(
        `YouTubePlayerController.${method}() needs a playlist — the player holds a single video`,
      );
    }
    if (a.playlist === null) throw new YouTubePlayerNotReadyError(method);
    return a;
  }

  private load(a: Attached, source: YouTubeSource): void {
    this.clearBoundary();
    this.pass = null;
    const { media } = source;
    a.media = media;
    a.playlist = null;
    this.resetVideo(a, media.kind === "video" ? media.videoId : null);
    a.reported = null;
    a.asked = source.autoplay;
    a.held = null;
    const startSeconds = source.loop?.start ?? 0;
    // Until the iframe reports a new time, the start is the time: what it
    // still answers is where the video before was.
    a.anchor = {
      raw: a.player.getCurrentTime(),
      media: startSeconds,
      wall: performance.now(),
    };
    if (source.autoplay) {
      a.cueInFlight = false;
      a.cuedAt = null;
      if (media.kind === "video") {
        a.player.loadVideoById({ videoId: media.videoId, startSeconds });
      } else a.player.loadPlaylist(playlistRequest(media, media.index, 0));
    } else this.cue(a, startSeconds);
    // Re-stated on every load: the level is the app's, not the video's.
    this.applyAudio(a);
    this.emit();
  }

  /** A new video in the player: forget everything known about the last one. */
  private resetVideo(a: Attached, videoId: string | null): void {
    a.videoId = videoId;
    a.title = null;
    a.channel = null;
    a.duration = null;
    a.readyAnnounced = false;
    a.playingAnnounced = false;
    a.error = null;
    a.anchor = null;
  }

  /**
   * Read which entry of the playlist the player holds, and its title and
   * channel. A playlist moves by itself (an entry ends, the next loads), so
   * every report is checked: a new entry is a new video — its duration,
   * announcements and anchor start over, as on a load. The entry is read from
   * `getPlaylist()[getPlaylistIndex()]`, which the iframe only answers once
   * the playlist has loaded.
   */
  private follow(a: Attached): void {
    if (a.media?.kind === "playlist") {
      const ids = a.player.getPlaylist();
      const index = a.player.getPlaylistIndex();
      const id = ids?.[index];
      if (ids !== null && id !== undefined) {
        if (
          a.playlist === null ||
          a.playlist.index !== index ||
          !sameIds(a.playlist.ids, ids)
        ) {
          a.playlist = { ids: [...ids], index };
        }
        if (id !== a.videoId) {
          this.clearBoundary();
          this.pass = null;
          this.resetVideo(a, id);
        }
      }
    }
    if (a.videoId === null || (a.title !== null && a.channel !== null)) return;
    const data = a.player.getVideoData();
    // Right after a load the iframe can still answer for the video before.
    if (data.video_id !== a.videoId) return;
    a.title = data.title === "" ? null : data.title;
    a.channel = data.author === "" ? null : data.author;
  }

  /** Set the player's volume and mute to the source's. A no-op without one. */
  private applyAudio(a: Attached): void {
    const audio = this.source?.audio ?? null;
    if (audio === null) return;
    a.player.setVolume(Math.min(100, Math.max(0, audio.volume)));
    if (audio.muted) a.player.mute();
    else a.player.unMute();
  }

  /** The loop moved on the same video: bring the playhead into it if needed. */
  private applyLoopChange(a: Attached): void {
    const loop = this.source?.loop ?? null;
    if (this.pass === null && loop !== null && playingOf(a)) {
      const t = this.mediaTime(a);
      if (t < loop.start || t >= loop.end) {
        this.seekPlayer(a, loop.start);
        return;
      }
    }
    this.rearm();
  }

  private onStateChange(code: number): void {
    const a = this.attached;
    if (a === null) return;
    const { codes } = a;
    this.clearBoundary();
    this.follow(a);
    this.pin(a);
    a.reported = code;
    // YouTube's own word on whether the video is to play: PLAYING (the viewer
    // pressed its button, say) and the CUED of a cue, which undoes any play
    // before it (after an autoplay load it is about the video before).
    // Not PAUSED: it can be the answer to a pause a later play has overridden,
    // or about the video before a load.
    if (code === codes.PLAYING) a.asked = true;
    else if (code === codes.CUED && a.cuedAt !== null) a.asked = false;
    this.refreshDuration(a);
    if (a.cueInFlight && code !== codes.UNSTARTED) {
      a.cueInFlight = false;
      this.releaseHeld(a);
    }

    if (code === codes.PLAYING) {
      this.applyHeldRate(a);
      if (!a.playingAnnounced) {
        a.playingAnnounced = true;
        this.callbacks().onPlaying?.();
      }
      this.armFrom(a, this.mediaTime(a));
    } else if (code === codes.ENDED && a.asked && this.activeRange() !== null) {
      // The video ended before the boundary did (a loop end rounded past the
      // duration): treat it as the boundary.
      this.boundaryReached(a);
    }

    const name = STATE_NAMES[code];
    if (name !== undefined) this.callbacks().onStateChange?.(name);
    this.publish();
  }

  /** The browser refused to start the video by itself: it waits for a play. */
  private onAutoplayBlocked(): void {
    const a = this.attached;
    if (a === null || !a.ready) return;
    this.pin(a);
    a.asked = false;
    this.publish();
  }

  private onError(code: number): void {
    const a = this.attached;
    if (a === null) return;
    this.clearBoundary();
    this.follow(a);
    a.error = code;
    a.asked = false;
    a.held = null;
    a.reported = null;
    // Published first: the callback reads the error state (which video,
    // which playlist entry) from getSnapshot().
    this.emit();
    this.callbacks().onError?.(code);
    this.syncFrames();
  }

  private refreshDuration(a: Attached): void {
    if (a.duration !== null) return;
    // A playlist's new entry is reported before the iframe has its metadata:
    // `getDuration()` can still answer the entry before's length (a seek near
    // that "end" lands past the real one — YouTube answers error 5).
    if (
      a.media?.kind === "playlist" &&
      a.player.getVideoData().video_id !== a.videoId
    ) {
      return;
    }
    const d = a.player.getDuration();
    if (!(d > 0)) return;
    a.duration = d;
    if (!a.readyAnnounced) {
      a.readyAnnounced = true;
      this.callbacks().onReady?.(d);
    }
  }

  /** The pass in progress, else the loop. */
  private activeRange(): YouTubeRange | null {
    return this.pass ?? this.source?.loop ?? null;
  }

  /** The request in flight, now asking for `rate` (one shared promise). */
  private pendingRateRequest(rate: number): PendingRate {
    if (this.pendingRate !== null) {
      this.pendingRate.requested = rate;
      return this.pendingRate;
    }
    let resolve: (rate: number) => void = () => {};
    const promise = new Promise<number>((r) => {
      resolve = r;
    });
    this.pendingRate = { target: null, requested: rate, promise, resolve };
    return this.pendingRate;
  }

  /** Snap the request onto the listed rates and send it (or settle it at once when nothing changes). */
  private sendRate(
    a: Attached,
    pending: PendingRate,
    available: readonly number[],
  ): void {
    const playing = a.player.getPlaybackRate() || 1;
    const target = snapPlaybackRate(
      pending.requested,
      pending.target ?? playing,
      available,
    );
    if (target === playing && pending.target === null) {
      this.pendingRate = null;
      pending.resolve(playing);
      return;
    }
    pending.target = target;
    a.player.setPlaybackRate(target);
  }

  /** The video plays: send a rate request held until it listed its rates. */
  private applyHeldRate(a: Attached): void {
    const pending = this.pendingRate;
    if (pending === null || pending.target !== null) return;
    const available = a.player.getAvailablePlaybackRates();
    if (available === undefined) return;
    this.sendRate(a, pending, available);
  }

  /** The player reported a new rate: settle the request it was the answer to. */
  private settleRate(rate: number): void {
    const pending = this.pendingRate;
    if (pending === null || rate !== pending.target) return;
    this.pendingRate = null;
    pending.resolve(rate);
  }

  /**
   * Seek, and re-arm from the target (a seek within the buffer may emit no
   * state change). A video that has not started (cued, or loaded without
   * autoplay) would START on `seekTo`, so it is re-cued at the time instead:
   * a seek never plays. "Not started" is this controller's own record (no
   * PLAYING since the load), not `getPlayerState()`: right after a load the
   * iframe has not reported the cue yet, and a `seekTo` sent then lands on a
   * player with no video — YouTube answers error 2.
   */
  private seekPlayer(a: Attached, seconds: number): void {
    if (this.unstarted(a) && a.media !== null) {
      if (a.cueInFlight) a.held = { seconds, play: a.held?.play ?? false };
      else this.cue(a, seconds);
    } else {
      a.player.seekTo(seconds, true);
    }
    // Until the iframe reports a new time, the seek target is the time.
    a.anchor = {
      raw: a.player.getCurrentTime(),
      media: seconds,
      wall: performance.now(),
    };
    this.clearBoundary();
    if (playingOf(a)) this.armFrom(a, seconds);
    this.readPlayhead(seconds);
  }

  /**
   * Cue the video at `seconds` — for a playlist, the playlist at the entry it
   * holds (else its start entry); commands to it are held until the iframe
   * reports it.
   */
  private cue(a: Attached, seconds: number): void {
    const media = a.media;
    if (media === null) return;
    if (media.kind === "playlist") {
      a.cueInFlight = true;
      a.cuedAt = seconds;
      a.player.cuePlaylist(
        playlistRequest(media, a.playlist?.index ?? media.index, seconds),
      );
      return;
    }
    a.cueInFlight = true;
    a.cuedAt = seconds;
    a.player.cueVideoById({ videoId: media.videoId, startSeconds: seconds });
  }

  /** The cue landed: send what was asked meanwhile, in order — a re-cue at a new time first (held again), then the play. */
  private releaseHeld(a: Attached): void {
    const held = a.held;
    a.held = null;
    if (held === null) return;
    if (
      held.seconds !== null &&
      (a.cuedAt === null ||
        Math.abs(held.seconds - a.cuedAt) > BOUNDARY_EPSILON_S)
    ) {
      this.cue(a, held.seconds);
      if (held.play) a.held = { seconds: null, play: true };
      return;
    }
    if (held.play) this.start(a);
  }

  /**
   * Cued, or not played since it was loaded (the controller's own record) —
   * and no play on its way: a video asked to play is starting, and re-cueing
   * it would stop it.
   */
  private unstarted(a: Attached): boolean {
    if (a.asked) return false;
    return a.player.getPlayerState() === a.codes.CUED || !a.playingAnnounced;
  }

  private rearm(): void {
    const a = this.attached;
    this.clearBoundary();
    if (a === null || !a.ready || !playingOf(a)) return;
    this.armFrom(a, this.mediaTime(a));
  }

  /**
   * The one timer: set for the media time left until the active range's end,
   * scaled by the playback rate. No timer without a range.
   */
  private armFrom(a: Attached, currentTime: number): void {
    this.clearBoundary();
    const range = this.activeRange();
    if (range === null) return;
    const rate = a.player.getPlaybackRate() || 1;
    const ms = Math.max(
      MIN_REARM_MS,
      ((range.end - currentTime) / rate) * 1000,
    );
    this.boundaryTimer = setTimeout(() => {
      this.boundaryTimer = null;
      this.onBoundaryTimer();
    }, ms);
  }

  private onBoundaryTimer(): void {
    const a = this.attached;
    const range = this.activeRange();
    if (a === null || range === null || !playingOf(a)) return;
    const t = this.mediaTime(a);
    if (t >= range.end - BOUNDARY_EPSILON_S) this.boundaryReached(a);
    // Not there yet (a stall the player did not report): set a new timer.
    else this.armFrom(a, t);
  }

  private boundaryReached(a: Attached): void {
    this.pass = null;
    const loop = this.source?.loop ?? null;
    if (loop === null) {
      this.stop(a);
      return;
    }
    this.seekPlayer(a, loop.start);
    this.start(a);
  }

  /** The current media time: the player's last report, extrapolated while advancing. */
  private mediaTime(a: Attached): number {
    const raw = a.player.getCurrentTime();
    const now = performance.now();
    if (a.anchor === null || a.anchor.raw !== raw) {
      a.anchor = { raw, media: raw, wall: now };
    }
    if (!advancingOf(a)) return a.anchor.media;
    const rate = a.player.getPlaybackRate() || 1;
    const ahead = Math.min(
      MAX_EXTRAPOLATION_S,
      ((now - a.anchor.wall) / 1000) * rate,
    );
    return a.anchor.media + ahead;
  }

  private clearBoundary(): void {
    if (this.boundaryTimer !== null) {
      clearTimeout(this.boundaryTimer);
      this.boundaryTimer = null;
    }
  }

  private emit(): void {
    this.snapshot = this.computeSnapshot();
    for (const listener of this.listeners) listener();
  }

  private computeSnapshot(): YouTubePlayerState {
    const a = this.attached;
    if (a === null || !a.ready || a.media === null) return { kind: "loading" };
    const prev = this.snapshot;
    const playlist = this.playlistPosition(a, prev);
    if (a.error !== null) {
      if (
        prev.kind === "error" &&
        prev.videoId === a.videoId &&
        prev.code === a.error &&
        prev.playlist === playlist
      ) {
        return prev;
      }
      return { kind: "error", videoId: a.videoId, code: a.error, playlist };
    }
    if (
      a.videoId === null ||
      (a.media.kind === "playlist" && playlist === null)
    ) {
      return { kind: "loading" };
    }
    if (
      prev.kind === "ready" &&
      prev.videoId === a.videoId &&
      prev.title === a.title &&
      prev.channel === a.channel &&
      prev.playlist === playlist &&
      prev.playing === playingOf(a) &&
      prev.started === a.playingAnnounced &&
      prev.duration === a.duration
    ) {
      return prev;
    }
    return {
      kind: "ready",
      videoId: a.videoId,
      title: a.title,
      channel: a.channel,
      playlist,
      playing: playingOf(a),
      started: a.playingAnnounced,
      duration: a.duration,
    };
  }

  /** The playlist position to publish — the previous snapshot's object while unchanged. */
  private playlistPosition(
    a: Attached,
    prev: YouTubePlayerState,
  ): YouTubePlaylistPosition | null {
    const media = a.media;
    if (media?.kind !== "playlist" || a.playlist === null) return null;
    const before = prev.kind === "loading" ? null : prev.playlist;
    if (
      before !== null &&
      before.list === media.list &&
      before.index === a.playlist.index &&
      before.ids === a.playlist.ids
    ) {
      return before;
    }
    return { list: media.list, ids: a.playlist.ids, index: a.playlist.index };
  }

  // ── playhead: one read per animation frame while playing and watched ──────

  private readPlayhead(known?: number): void {
    const a = this.attached;
    const next = a === null || !a.ready ? null : (known ?? this.mediaTime(a));
    if (next === this.playhead) return;
    this.playhead = next;
    this.notifyPlayhead();
  }

  private notifyPlayhead(): void {
    for (const listener of this.playheadListeners) listener();
  }

  private syncFrames(): void {
    const want = this.playheadListeners.size > 0 && this.isAdvancing;
    if (want && this.frame === null) {
      const tick = () => {
        this.readPlayhead();
        this.frame = requestAnimationFrame(tick);
      };
      this.frame = requestAnimationFrame(tick);
    } else if (!want) {
      this.stopFrames();
    }
  }

  private stopFrames(): void {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
  }
}

/**
 * Playing, or on the way to it: asked to, and not reported at rest since.
 * Derived on every read from what was asked and what was reported, never
 * stored: a play or a pause counts at once, and a state YouTube reports on the
 * way (BUFFERING, UNSTARTED) says nothing of its own about whether the video
 * is to play. A play held behind a cue is asked like any other.
 */
function playingOf({ asked, held, reported, codes }: Attached): boolean {
  if (held?.play === true) return true;
  return (
    asked &&
    reported !== codes.PAUSED &&
    reported !== codes.ENDED &&
    reported !== codes.CUED
  );
}

/** Strictly PLAYING: media time is advancing. */
function advancingOf(a: Attached): boolean {
  return playingOf(a) && a.reported === a.codes.PLAYING;
}

function playlistRequest(
  playlist: YouTubePlaylist,
  index: number,
  startSeconds: number,
): YTPlaylistRequest {
  return { list: playlist.list, listType: "playlist", index, startSeconds };
}

function sameMedia(a: YouTubeMedia | null, b: YouTubeMedia): boolean {
  if (a === null) return false;
  if (a.kind === "video") return b.kind === "video" && a.videoId === b.videoId;
  return b.kind === "playlist" && a.list === b.list && a.index === b.index;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function sameAudio(a: YouTubeAudio | null, b: YouTubeAudio | null): boolean {
  if (a === null || b === null) return a === b;
  return a.volume === b.volume && a.muted === b.muted;
}

function sameRange(a: YouTubeRange | null, b: YouTubeRange | null): boolean {
  if (a === null || b === null) return a === b;
  return a.start === b.start && a.end === b.end;
}
