import { describe, expect, it } from "bun:test";

import { defineFixedTheme } from "../../core/fixed-theme";
import { defineTokenGroup } from "../../core/define-token-group";
import { defineTheme } from "../../core/theme";
import { themeFloorMisses } from "./contrast-floors";

const palette = defineTokenGroup("check-floor-palette", {
  card: { default: "#ffffff", darkDefault: "#111111", surface: "panel" },
  link: {
    default: "#2050c0",
    darkDefault: "#90b0ff",
    contrastFloor: { role: "text" },
  },
});

describe("themeFloorMisses", () => {
  it("charges a theme's own value under its floor to the plugin contributing it", () => {
    const pale = defineTheme({
      id: "pale",
      label: "Pale",
      fragments: [palette.fragment({ light: { link: "#c0d0ff" }, dark: {} })],
    });
    const misses = themeFloorMisses(
      [{ plugin: "apps.pale", theme: pale }],
      [palette],
      "ui.theme-engine",
    );
    expect(
      misses.map((m) => [m.plugin, m.themeId, m.miss.token, m.miss.scheme]),
    ).toEqual([["apps.pale", "pale", "link", "light"]]);
  });

  it("checks a fixed theme only in the scheme it wears", () => {
    const fixed = defineFixedTheme({
      id: "frame",
      label: "Frame",
      scheme: "dark",
      fragments: [
        // Unreadable in light, which a dark fixed theme never paints.
        palette.fragment({ light: { link: "#ffffff" }, dark: {} }),
      ],
    });
    expect(
      themeFloorMisses(
        [{ plugin: "apps.frame", theme: fixed }],
        [palette],
        "ui.theme-engine",
      ),
    ).toEqual([]);
  });
});
