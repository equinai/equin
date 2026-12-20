import { describe, expect, test } from "bun:test";
import { judgeDesktop } from "./desktop";

describe("judgeDesktop", () => {
  test("WSLg: a display in the environment, no desktop session → no desktop", () => {
    const d = judgeDesktop({
      displayManager: false,
      sessions: [],
      display: "DISPLAY=:0 WAYLAND_DISPLAY=wayland-0",
    });
    expect(d.desktop).toBe(false);
    if (d.desktop) throw new Error("unreachable");
    expect(d.why).toBe("this computer has no desktop to show it on");
    expect(d.evidence).toContain("DISPLAY=:0 WAYLAND_DISPLAY=wayland-0 is set");
  });

  test("a headless server: no display, no session → no desktop", () => {
    const d = judgeDesktop({
      displayManager: false,
      sessions: [],
      display: null,
    });
    expect(d.desktop).toBe(false);
    if (d.desktop) throw new Error("unreachable");
    expect(d.evidence).not.toContain("is set");
  });

  test("a display manager, or a session to log into, is a desktop (over SSH too)", () => {
    expect(
      judgeDesktop({ displayManager: true, sessions: [], display: null }),
    ).toEqual({ desktop: true });
    expect(
      judgeDesktop({
        displayManager: false,
        sessions: ["ubuntu.desktop"],
        display: null,
      }),
    ).toEqual({ desktop: true });
  });
});
