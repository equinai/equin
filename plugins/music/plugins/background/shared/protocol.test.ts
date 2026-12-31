import { describe, expect, test } from "bun:test";
import {
  INITIAL_MUSIC_STATE,
  busyElsewhere,
  nowPlaying,
  startedPlaying,
  step,
  type MusicEvent,
  type MusicState,
} from "./protocol";

const run = (events: MusicEvent[], from: MusicState = INITIAL_MUSIC_STATE) =>
  events.reduce(step, from);

const show = (sourceId: string): MusicEvent => ({
  kind: "shown",
  scope: null,
  sourceId,
  delta: 1,
  acrossApps: false,
});
const hide = (sourceId: string, acrossApps = false): MusicEvent => ({
  kind: "shown",
  scope: null,
  sourceId,
  delta: -1,
  acrossApps,
});

describe("leaving the app", () => {
  test("pauses its music when music is not kept across apps", () => {
    const s = run([
      show("isle"),
      { kind: "play", scope: null, sourceId: "isle" },
      hide("isle"),
    ]);
    expect(s.current).toEqual({
      scope: null,
      sourceId: "isle",
      playing: false,
    });
  });

  test("keeps it playing when music is kept across apps", () => {
    const s = run([
      show("isle"),
      { kind: "play", scope: null, sourceId: "isle" },
      hide("isle", true),
    ]);
    expect(s.current).toEqual({ scope: null, sourceId: "isle", playing: true });
  });

  test("does nothing while another view of it is still on screen (desktop windows)", () => {
    const s = run([
      show("isle"),
      show("isle"),
      { kind: "play", scope: null, sourceId: "isle" },
      hide("isle"),
    ]);
    expect(s.current?.playing).toBe(true);
  });

  test("leaving another app does not touch it", () => {
    const s = run([
      show("isle"),
      show("other"),
      { kind: "play", scope: null, sourceId: "isle" },
      hide("other"),
    ]);
    expect(s.current?.playing).toBe(true);
  });

  test("a view hidden more often than shown is a bug", () => {
    expect(() => run([hide("isle")])).toThrow(/hidden more often/);
  });
});

describe("foreground music", () => {
  test("pauses background music nobody sees", () => {
    const s = run([
      show("isle"),
      { kind: "play", scope: null, sourceId: "isle" },
      hide("isle", true),
      { kind: "foreground" },
    ]);
    expect(s.current?.playing).toBe(false);
  });

  test("mixes with music whose view is on screen", () => {
    const s = run([
      show("isle"),
      { kind: "play", scope: null, sourceId: "isle" },
      { kind: "foreground" },
    ]);
    expect(s.current?.playing).toBe(true);
  });
});

describe("other pages", () => {
  test("a claim from another page pauses this one", () => {
    const s = run([
      show("isle"),
      { kind: "play", scope: null, sourceId: "isle" },
      { kind: "remote-claim" },
    ]);
    expect(s.current?.playing).toBe(false);
  });

  test("the button shows what plays, here first", () => {
    const remote = {
      kind: "remote-state",
      pageId: "p2",
      now: {
        scope: null,
        sourceId: "isle",
        title: "Lo-fi",
        href: "/isle",
        playing: true,
        skips: false,
      },
    } as const;
    expect(nowPlaying(run([remote]))).toEqual({
      where: "remote",
      pageId: "p2",
      scope: null,
      sourceId: "isle",
      title: "Lo-fi",
      href: "/isle",
      playing: true,
      skips: false,
    });
    const here = run([remote, { kind: "play", scope: null, sourceId: "isle" }]);
    expect(nowPlaying(here)).toEqual({
      where: "here",
      scope: null,
      sourceId: "isle",
      playing: true,
    });
  });

  test("a page that goes away is forgotten", () => {
    const s = run([
      {
        kind: "remote-state",
        pageId: "p2",
        now: {
          scope: null,
          sourceId: "isle",
          title: "Lo-fi",
          href: "/isle",
          playing: true,
          skips: false,
        },
      },
      { kind: "remote-gone", pageId: "p3" },
    ]);
    expect(s.remote?.pageId).toBe("p2");
    expect(run([{ kind: "remote-gone", pageId: "p2" }], s).remote).toBeNull();
  });

  test("auto-play gives way to music playing elsewhere", () => {
    const s = run([
      {
        kind: "remote-state",
        pageId: "p2",
        now: {
          scope: null,
          sourceId: "isle",
          title: "Lo-fi",
          href: "/isle",
          playing: true,
          skips: false,
        },
      },
    ]);
    expect(busyElsewhere(s, { scope: null, sourceId: "isle" })).toBe(true);
    expect(
      busyElsewhere(INITIAL_MUSIC_STATE, { scope: null, sourceId: "isle" }),
    ).toBe(false);
  });
});

test("startedPlaying: a new play or a resume is a claim, a pause is not", () => {
  const a = run([{ kind: "play", scope: null, sourceId: "isle" }]);
  expect(startedPlaying(INITIAL_MUSIC_STATE, a)).toBe(true);
  const b = step(a, { kind: "pause" });
  expect(startedPlaying(a, b)).toBe(false);
  expect(startedPlaying(b, step(b, { kind: "resume" }))).toBe(true);
});

describe("music adopted from an app's view", () => {
  test("becomes what plays, replacing the current music, when kept across apps", () => {
    const prev = run([{ kind: "play", scope: null, sourceId: "isle" }]);
    const s = step(prev, {
      kind: "adopt",
      scope: null,
      sourceId: "sonata",
      acrossApps: true,
    });
    expect(s.current).toEqual({
      scope: null,
      sourceId: "sonata",
      playing: true,
    });
    expect(startedPlaying(prev, s)).toBe(true);
  });

  test("ends with its view when not kept across apps", () => {
    const prev = run([{ kind: "play", scope: null, sourceId: "isle" }]);
    const s = step(prev, {
      kind: "adopt",
      scope: null,
      sourceId: "sonata",
      acrossApps: false,
    });
    expect(s).toBe(prev);
  });

  test("pauses when another browser tab starts music", () => {
    const s = run([
      { kind: "adopt", scope: null, sourceId: "sonata", acrossApps: true },
      { kind: "remote-claim" },
    ]);
    expect(s.current).toEqual({
      scope: null,
      sourceId: "sonata",
      playing: false,
    });
  });
});

describe("the same app in the page and in a scope of it (the live demo)", () => {
  const page = { scope: null, sourceId: "jukebox" };
  const demo = { scope: "demo", sourceId: "jukebox" };

  test("the one asked for is the one that plays, taking over the other", () => {
    const before = run([{ kind: "play", ...page }]);
    const after = step(before, { kind: "play", ...demo });
    expect(after.current).toEqual({ ...demo, playing: true });
    expect(startedPlaying(before, after)).toBe(true);
    expect(busyElsewhere(after, page)).toBe(true);
    expect(busyElsewhere(after, demo)).toBe(false);
  });

  test("a view of one leaving does not pause the other", () => {
    const s = run([
      { kind: "shown", ...page, delta: 1, acrossApps: false },
      { kind: "shown", ...demo, delta: 1, acrossApps: false },
      { kind: "play", ...demo },
      { kind: "shown", ...page, delta: -1, acrossApps: false },
    ]);
    expect(s.current).toEqual({ ...demo, playing: true });
  });

  test("a scope going away ends its own music only", () => {
    const s = run([{ kind: "play", ...demo }]);
    expect(step(s, { kind: "scope-gone", scope: null })).toBe(s);
    expect(step(s, { kind: "scope-gone", scope: "demo" }).current).toBeNull();
  });
});
