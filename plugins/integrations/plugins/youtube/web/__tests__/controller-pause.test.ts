/**
 * What the controller says plays, against what it asked and what YouTube
 * reported. YouTube does not answer every command: a pause sent while it
 * buffers stops the video, but PAUSED is reported only once the buffer fills
 * (seen in Chrome, 2027-01-02). The fake player here reports nothing by
 * itself, so each test says exactly which reports came.
 */

import { describe, expect, it, vi } from "vitest";
import {
  YouTubePlayerControllerImpl,
  type YouTubeSource,
} from "../internal/controller";
import type {
  YTNamespace,
  YTPlayer,
  YTPlayerOptions,
} from "../internal/iframe-api";

const CODES = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

const VIDEO: YouTubeSource = {
  media: { kind: "video", videoId: "seedseedsee" },
  loop: { start: 10, end: 20 },
  autoplay: false,
  audio: null,
};

function setup(source: Partial<YouTubeSource> = {}) {
  const fake = { state: CODES.UNSTARTED as number, time: 10 };
  /** The commands sent, in order. */
  const sent: string[] = [];
  const command = (name: string) =>
    vi.fn(() => {
      sent.push(name);
    });
  let options: YTPlayerOptions | null = null;
  const player = {
    playVideo: command("play"),
    pauseVideo: command("pause"),
    seekTo: command("seek"),
    getCurrentTime: () => fake.time,
    getDuration: () => 200,
    getPlaybackRate: () => 1,
    setPlaybackRate: vi.fn(),
    getAvailablePlaybackRates: () => [1],
    getPlayerState: () => fake.state,
    setVolume: vi.fn(),
    mute: vi.fn(),
    unMute: vi.fn(),
    loadVideoById: command("load"),
    cueVideoById: command("cue"),
    loadPlaylist: vi.fn(),
    cuePlaylist: vi.fn(),
    nextVideo: vi.fn(),
    previousVideo: vi.fn(),
    playVideoAt: vi.fn(),
    getPlaylist: () => null,
    getPlaylistIndex: () => -1,
    getVideoData: () => ({ video_id: "seedseedsee", title: "S", author: "A" }),
    getIframe: () => document.createElement("iframe"),
    destroy: vi.fn(),
  } satisfies YTPlayer;
  const yt: YTNamespace = {
    Player: class {
      constructor(_el: HTMLElement, o: YTPlayerOptions) {
        options = o;
        return player;
      }
    } as unknown as YTNamespace["Player"],
    PlayerState: CODES,
  };
  const controller = new YouTubePlayerControllerImpl();
  controller.attach(yt, document.createElement("div"), { controls: false });
  const report = (...codes: number[]) => {
    for (const code of codes) {
      fake.state = code;
      options?.events?.onStateChange?.({ target: player, data: code });
    }
  };
  controller.setSource({ ...VIDEO, ...source });
  options!.events?.onReady?.({ target: player });
  return {
    fake,
    sent,
    controller,
    report,
    refuse: (code: number) =>
      options?.events?.onError?.({ target: player, data: code }),
    autoplayBlocked: () =>
      options?.events?.onAutoplayBlocked?.({ target: player }),
    /** What a button shows, and what it acts on: they must agree. */
    playing: () => {
      const s = controller.getSnapshot();
      const shown = s.kind === "ready" && s.playing;
      expect(controller.isPlaying).toBe(shown);
      return shown;
    },
    /** A Play / Pause button or the Space key. */
    toggle: () => {
      if (controller.isPlaying) controller.pause();
      else controller.play();
    },
  };
}

/** A video cued, played and reported playing. */
function playingVideo() {
  const t = setup();
  t.report(CODES.CUED);
  t.controller.play();
  t.report(CODES.BUFFERING, CODES.PLAYING);
  expect(t.playing()).toBe(true);
  t.sent.length = 0;
  return t;
}

describe("a pause YouTube does not report", () => {
  it("while buffering counts at once, and the next press plays again", () => {
    const t = playingVideo();
    t.report(CODES.BUFFERING);
    expect(t.playing()).toBe(true);
    const heard = vi.fn();
    t.controller.subscribe(heard);
    t.toggle();
    expect(t.playing()).toBe(false);
    expect(heard).toHaveBeenCalled();
    t.toggle();
    expect(t.playing()).toBe(true);
    t.toggle();
    expect(t.playing()).toBe(false);
    expect(t.sent).toEqual(["pause", "play", "pause"]);
  });

  it("stays paused through a buffering reported after it", () => {
    const t = playingVideo();
    t.controller.pause();
    t.report(CODES.BUFFERING);
    expect(t.playing()).toBe(false);
    t.report(CODES.PAUSED);
    expect(t.playing()).toBe(false);
  });

  it("holds while an autoplaying video is still starting", () => {
    const t = setup({ autoplay: true });
    t.report(CODES.UNSTARTED, CODES.BUFFERING, CODES.UNSTARTED);
    expect(t.playing()).toBe(true);
    t.toggle();
    expect(t.playing()).toBe(false);
    expect(t.sent).toEqual(["load", "pause"]);
  });
});

describe("a play not reported yet", () => {
  it("counts at once, so a pause right after it is sent", () => {
    const t = playingVideo();
    t.controller.pause();
    t.report(CODES.PAUSED);
    t.toggle();
    expect(t.playing()).toBe(true);
    t.toggle();
    expect(t.playing()).toBe(false);
    expect(t.sent).toEqual(["pause", "play", "pause"]);
  });

  it("counts while held behind a cue, and a pause drops it", () => {
    const t = setup();
    t.toggle();
    expect(t.playing()).toBe(true);
    t.toggle();
    expect(t.playing()).toBe(false);
    t.report(CODES.CUED);
    expect(t.playing()).toBe(false);
    expect(t.sent).toEqual(["cue", "pause"]);
  });
});

describe("YouTube's own word", () => {
  it("CUED of the video before does not undo a newer load", () => {
    const t = setup();
    t.controller.setSource({
      ...VIDEO,
      media: { kind: "video", videoId: "bbbbbbbbbbb" },
      autoplay: true,
    });
    t.report(CODES.CUED, CODES.UNSTARTED, CODES.BUFFERING);
    expect(t.playing()).toBe(true);
    t.controller.seek(12);
    expect(t.sent).toEqual(["cue", "load", "seek"]);
  });

  it("a late report of the video before does not make a seek start a cued one", () => {
    const t = playingVideo();
    t.controller.setSource({
      ...VIDEO,
      media: { kind: "video", videoId: "bbbbbbbbbbb" },
    });
    t.report(CODES.PLAYING, CODES.CUED);
    expect(t.playing()).toBe(false);
    t.controller.seek(12);
    expect(t.sent).toEqual(["cue", "cue"]);
  });

  it("an error drops a play held behind a cue", () => {
    const t = setup();
    t.controller.play();
    t.refuse(150);
    expect(t.controller.isPlaying).toBe(false);
  });

  it("an error stops it, and only PLAYING says it advances again", () => {
    const t = playingVideo();
    t.refuse(5);
    expect(t.controller.isPlaying).toBe(false);
    t.controller.play();
    expect(t.controller.isAdvancing).toBe(false);
  });

  it("PAUSED answering a pause already overridden does not stop the play", () => {
    const t = playingVideo();
    t.toggle();
    t.toggle();
    t.report(CODES.PAUSED, CODES.BUFFERING);
    expect(t.playing()).toBe(true);
    t.report(CODES.PLAYING);
    expect(t.controller.isAdvancing).toBe(true);
  });

  it("PLAYING not asked for (its own button) counts as playing", () => {
    const t = setup({ loop: null });
    t.report(CODES.CUED, CODES.PLAYING);
    expect(t.playing()).toBe(true);
    t.report(CODES.BUFFERING);
    expect(t.playing()).toBe(true);
  });

  it("a blocked autoplay is not playing: the next press plays", () => {
    const t = setup({ autoplay: true });
    t.report(CODES.UNSTARTED);
    t.autoplayBlocked();
    expect(t.playing()).toBe(false);
    t.toggle();
    expect(t.sent).toEqual(["load", "play"]);
  });

  it("the end of a paused video does not start its loop again", () => {
    const t = playingVideo();
    t.controller.pause();
    t.report(CODES.ENDED);
    expect(t.sent).toEqual(["pause"]);
    // Played again, it starts from the loop's start, not the video's.
    t.controller.play();
    expect(t.sent).toEqual(["pause", "seek", "play"]);
  });

  it("the time of a video loading is its start, not where the last one was", () => {
    const t = playingVideo();
    t.fake.time = 15;
    t.controller.setSource({
      media: { kind: "video", videoId: "bbbbbbbbbbb" },
      loop: { start: 60, end: 70 },
      autoplay: true,
      audio: null,
    });
    expect(t.controller.getCurrentTime()).toBe(60);
  });
});

describe("the loop and a pause", () => {
  it("a play before the pause was reported keeps the loop's timer", () => {
    vi.useFakeTimers();
    try {
      const t = playingVideo();
      t.controller.pause();
      t.controller.play();
      t.fake.time = 20;
      vi.advanceTimersByTime(10_500);
      expect(t.sent).toEqual(["pause", "play", "seek", "play"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a pass asked of a cue in flight plays once the cue lands", () => {
    const t = setup();
    t.controller.playRange(12, 14);
    expect(t.sent).toEqual(["cue"]);
    t.report(CODES.CUED);
    expect(t.sent).toEqual(["cue", "cue"]);
    t.report(CODES.CUED);
    expect(t.sent).toEqual(["cue", "cue", "play"]);
  });
});
