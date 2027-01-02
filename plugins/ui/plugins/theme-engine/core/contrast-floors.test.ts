import { describe, expect, it } from "bun:test";

import { contrastRatio, parseColor, type Rgba } from "./color";
import { defineTokenGroup } from "./define-token-group";
import { resolveTheme } from "./resolve-theme";
import type { Theme } from "./theme";

const palette = defineTokenGroup("floor-test-palette", {
  background: {
    default: "oklch(1 0 0)",
    darkDefault: "oklch(0.145 0 0)",
    surface: "panel",
  },
  card: {
    default: "oklch(1 0 0)",
    darkDefault: "oklch(0.205 0 0)",
    surface: "panel",
  },
  primary: {
    default: "oklch(0.44 0.09 240)",
    darkDefault: "oklch(0.44 0.09 240)",
  },
  primaryText: {
    default: "var(--primary)",
    contrastFloor: { role: "text" },
  },
});

const MARK = { role: "mark" } as const;
const ramp = defineTokenGroup("floor-test-ramp", {
  one: {
    default: "oklch(0.60 0.13 252)",
    darkDefault: "oklch(0.81 0.10 252)",
    contrastFloor: MARK,
  },
  two: {
    default: "oklch(0.42 0.18 266)",
    darkDefault: "oklch(0.60 0.19 264)",
    contrastFloor: MARK,
  },
});

const groups = [palette, ramp];

function resolve(...fragments: Theme["fragments"]) {
  const themes = new Map<string, Theme>([
    ["t", { id: "t", label: "T", source: "built-in", fragments }],
  ]);
  return resolveTheme("t", themes, groups);
}

/** A resolved token's contrast on the resolved card, in one scheme. */
function onCard(
  r: ReturnType<typeof resolve>,
  scheme: "light" | "dark",
  groupId: string,
  token: string,
): number {
  const vars = new Map<string, string>();
  for (const g of groups) {
    for (const [k, name] of Object.entries(g.vars)) {
      vars.set(name, r.theme.groups[g.id]![scheme][k]!);
    }
  }
  const read = (v: string): Rgba => parseColor(v, (n) => vars.get(n))!;
  return contrastRatio(
    read(r.theme.groups[groupId]![scheme][token]!),
    read("var(--card)"),
  );
}

describe("contrast floors", () => {
  it("lifts a fill used as text where it does not read, and only there", () => {
    const r = resolve();
    // Light: the deep fill reads on white, so it is followed as is.
    expect(r.theme.groups[palette.id]!.light.primaryText).toBe(
      "var(--primary)",
    );
    // Dark: L 0.44 reads 2.3:1 on the card — lifted, hue kept, to the floor.
    const dark = r.theme.groups[palette.id]!.dark.primaryText!;
    expect(dark).toMatch(/^oklch\(0\.\d+ 0\.09 240\)$/);
    expect(onCard(r, "dark", palette.id, "primaryText")).toBeGreaterThan(4.5);
    expect(r.belowFloor).toEqual([]);
  });

  it("follows a theme's own fill, lifting it in whichever scheme it misses", () => {
    // A dark-only theme (both schemes dark) with a grey button fill.
    const r = resolve(
      palette.fragment({
        light: { background: "#080809", card: "#111113", primary: "#323133" },
        dark: { background: "#080809", card: "#111113", primary: "#323133" },
      }),
    );
    for (const scheme of ["light", "dark"] as const) {
      expect(onCard(r, scheme, palette.id, "primaryText")).toBeGreaterThan(4.5);
    }
  });

  it("keeps a value the theme set itself, and reports it under the floor", () => {
    const r = resolve(
      palette.fragment({ light: { primaryText: "#9ab" }, dark: {} }),
    );
    expect(r.theme.groups[palette.id]!.light.primaryText).toBe("#9ab");
    expect(r.belowFloor).toEqual([
      expect.objectContaining({
        reason: "set-below-floor",
        groupId: palette.id,
        token: "primaryText",
        scheme: "light",
        worstOn: "--background",
      }),
    ]);
  });

  it("gives a dark-only theme's light half the whole dark set, so a ramp stays a ramp", () => {
    const r = resolve(
      palette.fragment({
        light: { background: "#080809", card: "#111113" },
        dark: {},
      }),
    );
    expect(r.theme.groups[ramp.id]!.light).toEqual({
      one: "oklch(0.81 0.10 252)",
      two: "oklch(0.60 0.19 264)",
    });
  });

  it("lifts what neither set reads with, one token at a time", () => {
    // Mid-grey panels: the light set's `two` and the dark set's `two` both miss.
    const grey = "oklch(0.45 0 0)";
    const r = resolve(
      palette.fragment({ light: { background: grey, card: grey }, dark: {} }),
    );
    expect(onCard(r, "light", ramp.id, "two")).toBeGreaterThanOrEqual(3);
    expect(r.belowFloor.filter((m) => m.groupId === ramp.id)).toEqual([]);
  });

  it("reports a value it cannot measure rather than guess", () => {
    const r = resolve(
      palette.fragment({ light: {}, dark: { primary: "currentColor" } }),
    );
    expect(r.belowFloor).toEqual([
      expect.objectContaining({ reason: "unmeasurable", scheme: "dark" }),
    ]);
    expect(r.theme.groups[palette.id]!.dark.primaryText).toBe("var(--primary)");
  });

  it("refuses a floored token that is itself a surface", () => {
    const bad = defineTokenGroup("floor-test-bad", {
      ink: {
        default: "#ffffff",
        darkDefault: "#000000",
        surface: "panel",
        contrastFloor: { role: "text" },
      },
    });
    expect(() =>
      resolveTheme(
        "t",
        new Map([
          ["t", { id: "t", label: "T", source: "built-in", fragments: [] }],
        ]),
        [palette, bad],
      ),
    ).toThrow(/itself floored/);
  });
});

describe("the surfaces a floor is measured on", () => {
  // Text and a data mark of one mid grey: 4.5:1 and 3:1 on white, no spare.
  const kinds = (over: Record<string, string>) =>
    defineTokenGroup("floor-test-kinds", {
      background: {
        default: over.background ?? "#ffffff",
        darkDefault: "#ffffff",
        surface: "panel",
      },
      card: {
        default: over.card ?? over.background ?? "#ffffff",
        darkDefault: "#ffffff",
        surface: "panel",
      },
      foreground: {
        default: over.foreground ?? "#111111",
        darkDefault: "#111111",
      },
      muted: {
        default: over.muted ?? "#ffffff",
        darkDefault: "#ffffff",
        surface: "well",
      },
      accent: {
        default: over.accent ?? "#ffffff",
        darkDefault: "#ffffff",
        surface: "highlight",
      },
      link: { default: "#747474", contrastFloor: { role: "text" } },
      series: { default: "#929292", contrastFloor: { role: "mark" } },
    });

  function light(over: Record<string, string>) {
    const group = kinds(over);
    const r = resolveTheme(
      "t",
      new Map<string, Theme>([
        ["t", { id: "t", label: "T", source: "built-in", fragments: [] }],
      ]),
      [group],
    );
    const v = r.theme.groups[group.id]!.light;
    const on = (fg: string, bg: string) =>
      contrastRatio(parseColor(v[fg]!)!, parseColor(v[bg]!)!);
    return { v, on, misses: r.belowFloor.filter((m) => m.scheme === "light") };
  }

  it("keeps both as written where every surface is the page", () => {
    const { v, misses } = light({});
    expect(v.link).toBe("#747474");
    expect(v.series).toBe("#929292");
    expect(misses).toEqual([]);
  });

  it("lifts text for a well, and leaves a series colour no chart draws there", () => {
    const { v, on, misses } = light({ muted: "#e8e8e8" });
    expect(on("link", "muted")).toBeGreaterThanOrEqual(4.5);
    expect(v.series).toBe("#929292");
    expect(misses).toEqual([]);
  });

  it("holds text to a mark's ratio on a highlight", () => {
    // 3.8:1 there: short of text at rest, enough under the pointer.
    expect(light({ accent: "#e8e8e8" }).v.link).toBe("#747474");
    const darker = light({ accent: "#b0b0b0" });
    expect(darker.on("link", "accent")).toBeGreaterThanOrEqual(3);
    expect(darker.on("link", "accent")).toBeLessThan(3.2);
  });

  it("leaves out a fill the theme's own text does not read on", () => {
    // A dark hover with its own pale ink: no accent text is drawn bare on it.
    const { v, misses } = light({ accent: "#222222" });
    expect(v.link).toBe("#747474");
    expect(misses).toEqual([]);
  });

  it("keeps a well the theme's text is only soft on", () => {
    // 4:1 for the body text: soft, not lost, so the link is still held there.
    const { on } = light({ foreground: "#6c6c6c", muted: "#e0e0e0" });
    expect(on("foreground", "muted")).toBeLessThan(4.5);
    expect(on("link", "muted")).toBeGreaterThanOrEqual(4.5);
  });

  it("never leaves out a panel, whatever the theme's text does there", () => {
    const { on, v } = light({ foreground: "#f0f0f0", card: "#eeeeee" });
    expect(v.link).not.toBe("#747474");
    expect(on("link", "card")).toBeGreaterThanOrEqual(4.5);
  });

  it("reads a translucent surface over the page", () => {
    const { on, v, misses } = light({ muted: "rgb(0 0 0 / 10%)" });
    expect(v.link).not.toBe("#747474");
    expect(on("link", "background")).toBeGreaterThan(5);
    expect(misses).toEqual([]);
  });

  it("serves the page first where no lightness serves every surface, and says so", () => {
    // No ink of its own to rule the mid grey out (an unreadable foreground).
    const { on, misses } = light({
      foreground: "currentColor",
      muted: "#666666",
    });
    expect(on("link", "background")).toBeGreaterThanOrEqual(4.5);
    expect(misses).toEqual([
      expect.objectContaining({
        token: "link",
        reason: "unreachable",
        worstOn: "--muted",
        min: 4.5,
      }),
    ]);
  });
});

describe("surfaces no one lightness serves", () => {
  /** The link's contrast per surface, with one group per token, in any order. */
  function link(
    from: string,
    surfaces: Record<string, [string, "panel" | "well" | "highlight"]>,
    reversed: boolean,
  ) {
    const tokens = Object.entries(surfaces).map(([key, [value, surface]]) =>
      defineTokenGroup(`floor-test-order-${key}`, {
        [key]: { default: value, darkDefault: value, surface },
      }),
    );
    const ink = defineTokenGroup("floor-test-order-link", {
      link: { default: from, contrastFloor: { role: "text" } },
    });
    const groups = [...(reversed ? tokens.reverse() : tokens), ink];
    const r = resolveTheme(
      "t",
      new Map<string, Theme>([
        ["t", { id: "t", label: "T", source: "built-in", fragments: [] }],
      ]),
      groups,
    );
    const color = parseColor(r.theme.groups[ink.id]!.light.link!)!;
    return (key: string) =>
      contrastRatio(color, parseColor(surfaces[key]![0])!);
  }

  for (const reversed of [false, true]) {
    const order = reversed ? "groups reversed" : "groups in order";

    it(`serves the page, and no well at a missed card's cost (${order})`, () => {
      const on = link(
        "#c64600",
        {
          background: ["#f9f06b", "panel"],
          card: ["#0a0a0a", "panel"],
          muted: ["#b0a840", "well"],
        },
        reversed,
      );
      expect(on("background")).toBeGreaterThanOrEqual(4.5);
      // Just to the page's floor: the darker well would take it past 6:1.
      expect(on("background")).toBeLessThan(4.7);
    });

    it(`serves the page before a panel named ahead of it (${order})`, () => {
      const on = link(
        "#777777",
        {
          zone: ["#ffffff", "panel"],
          background: ["#ffffff", "panel"],
          area: ["#666666", "panel"],
        },
        reversed,
      );
      expect(on("background")).toBeGreaterThanOrEqual(4.5);
    });

    it(`picks between two panels by name, aliases included (${order})`, () => {
      const on = link(
        "#777777",
        {
          background: ["#757575", "panel"],
          card: ["#ffffff", "panel"],
          popover: ["#000000", "panel"],
          // The popover's colour under the first name of all: dark wins.
          area: ["#000000", "panel"],
        },
        reversed,
      );
      expect(on("area")).toBeGreaterThan(15);
    });
  }
});

describe("a floor over a translucent layer", () => {
  // White ground, a 14% accent tint laid on it, and an accent text that reads
  // at 4.5:1 on the bare white but not on the tint.
  const tinted = defineTokenGroup("floor-test-tinted", {
    background: {
      default: "oklch(1 0 0)",
      darkDefault: "oklch(1 0 0)",
      surface: "panel",
    },
    tint: {
      default: "color-mix(in oklab, oklch(0.55 0.2 260) 14%, transparent)",
      darkDefault: "color-mix(in oklab, oklch(0.55 0.2 260) 14%, transparent)",
    },
    bare: {
      default: "oklch(0.54 0.2 260)",
      contrastFloor: { role: "text" },
    },
    onTint: {
      default: "oklch(0.54 0.2 260)",
      contrastFloor: {
        role: "text",
        over: "--tint",
      },
    },
  });

  function resolveTinted() {
    const themes = new Map<string, Theme>([
      ["t", { id: "t", label: "T", source: "built-in", fragments: [] }],
    ]);
    return resolveTheme("t", themes, [tinted]);
  }

  it("reads the colour on the layer composited over the surface, and lifts it there", () => {
    const values = resolveTinted().theme.groups[tinted.id]!.light;
    const lookup = (n: string) =>
      ({ "--background": values.background, "--tint": values.tint })[n];
    const white = parseColor("var(--background)", lookup)!;
    const layer = parseColor("var(--tint)", lookup)!;
    const ground: Rgba = {
      r: layer.r * layer.a + white.r * (1 - layer.a),
      g: layer.g * layer.a + white.g * (1 - layer.a),
      b: layer.b * layer.a + white.b * (1 - layer.a),
      a: 1,
    };
    // The bare floor is met on white, and kept as written, though it misses
    // on the tint.
    expect(
      contrastRatio(parseColor(values.bare!)!, white),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(parseColor(values.bare!)!, ground)).toBeLessThan(4.5);
    // The floor over the tint lifts it until it reads there.
    expect(values.onTint).not.toBe("oklch(0.54 0.2 260)");
    expect(
      contrastRatio(parseColor(values.onTint!)!, ground),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("refuses a floored token as the layer", () => {
    const bad = defineTokenGroup("floor-test-bad-layer", {
      background: {
        default: "oklch(1 0 0)",
        darkDefault: "oklch(1 0 0)",
        surface: "panel",
      },
      a: {
        default: "oklch(0.5 0.1 260)",
        contrastFloor: { role: "text" },
      },
      b: {
        default: "oklch(0.5 0.1 260)",
        contrastFloor: { role: "text", over: "--a" },
      },
    });
    const themes = new Map<string, Theme>([
      ["t", { id: "t", label: "T", source: "built-in", fragments: [] }],
    ]);
    expect(() => resolveTheme("t", themes, [bad])).toThrow(/itself floored/);
  });
});
