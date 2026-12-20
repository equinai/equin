import { describe, expect, test } from "bun:test";
import { areaOf, type Area } from "./areas";
import { positionParents } from "./positions";
import {
  collapseByCause,
  deltaSinceLast,
  metricsReportText,
  REPORT_VERSION,
  type PlacedRow,
} from "./report";
import type { MetricRow } from "./values";

const row = (
  key: string,
  prop: string,
  mock: string,
  app: string,
  ok = false,
  area = "main",
): PlacedRow => ({ part: key, key, prop, mock, app, delta: "≠", ok, area });

describe("collapseByCause", () => {
  test("one property from one value to one value is one cause, counted", () => {
    const causes = collapseByCause([
      row("stat label", "color", "#6b6b76", "#a3a3ad"),
      row("heatmap › 1 text", "color", "#6b6b76", "#a3a3ad"),
      row("note", "color", "#6b6b76", "#a3a3ad", false, "sidebar"),
      row("count", "height", "15", "18"),
      row("title", "color", "#000", "#111"),
      row("ok one", "color", "#6b6b76", "#a3a3ad", true),
    ]);
    expect(causes.map((c) => c.rows.length)).toEqual([3, 1, 1]);
    expect(causes[0]!.areas).toEqual(["main", "sidebar"]);
    expect(causes[1]!.prop).toBe("height");
  });

  test("one padding on all four sides of the same parts is one line", () => {
    const sides = ["top", "right", "bottom", "left"];
    const causes = collapseByCause([
      ...sides.flatMap((s) => [
        row("panel a", `padding-${s}`, "18", "12"),
        row("panel b", `padding-${s}`, "18", "12"),
      ]),
    ]);
    expect(causes.map((c) => `${c.prop} ×${c.rows.length}`)).toEqual([
      "padding (all sides) ×8",
    ]);
    // A side also off on another part: its own line, the rest merged.
    const partial = collapseByCause([
      ...sides.map((s) => row("panel a", `padding-${s}`, "18", "12")),
      row("panel c", "padding-top", "18", "12"),
    ]);
    expect(partial.map((c) => `${c.prop} ×${c.rows.length}`)).toEqual([
      "padding (right, bottom, left) ×3",
      "padding-top ×2",
    ]);
  });

  test("the same values read from different parents stay apart", () => {
    const a = { ...row("a", "y", "4", "8"), relativeTo: "card" };
    const b = { ...row("b", "y", "4", "8"), relativeTo: "panel" };
    expect(collapseByCause([a, b])).toHaveLength(2);
  });
});

describe("positionParents", () => {
  const box = (x: number, y: number, width: number, height: number) => ({
    x,
    y,
    width,
    height,
  });
  test("the smallest part holding it on both sides", () => {
    const parents = positionParents([
      {
        key: "page",
        hover: false,
        mock: box(0, 0, 100, 100),
        app: box(0, 0, 100, 100),
      },
      {
        key: "card",
        hover: false,
        mock: box(10, 10, 50, 50),
        app: box(10, 30, 50, 50),
      },
      {
        key: "label",
        hover: false,
        mock: box(12, 12, 10, 5),
        app: box(12, 32, 10, 5),
      },
    ]);
    expect(parents.get("label")).toBe("card");
    expect(parents.get("card")).toBe("page");
    expect(parents.get("page")).toBeNull();
  });
  test("held on one side only: read from the frame", () => {
    const parents = positionParents([
      {
        key: "card",
        hover: false,
        mock: box(10, 10, 50, 50),
        app: box(10, 10, 50, 50),
      },
      {
        key: "label",
        hover: false,
        mock: box(12, 12, 10, 5),
        app: box(80, 80, 10, 5),
      },
    ]);
    expect(parents.get("label")).toBeNull();
  });
  test("two entries on one box: the earlier is the later's parent, never both ways", () => {
    const b = box(0, 0, 10, 10);
    const parents = positionParents([
      { key: "a", hover: false, mock: b, app: b },
      { key: "b", hover: false, mock: b, app: b },
    ]);
    expect(parents.get("a")).toBeNull();
    expect(parents.get("b")).toBe("a");
  });
  test("a hovered box is never a parent", () => {
    const parents = positionParents([
      {
        key: "h",
        hover: true,
        mock: box(0, 0, 100, 100),
        app: box(0, 0, 100, 100),
      },
      { key: "x", hover: false, mock: box(1, 1, 1, 1), app: box(1, 1, 1, 1) },
    ]);
    expect(parents.get("x")).toBeNull();
  });
});

describe("areaOf", () => {
  const areas: Area[] = [
    {
      name: "sidebar",
      element: "aside",
      floating: false,
      x: 0,
      y: 0,
      width: 200,
      height: 700,
      reach: 700,
    },
    {
      name: "main",
      element: "main",
      floating: false,
      x: 200,
      y: 0,
      width: 1000,
      height: 700,
      reach: 2400,
    },
    {
      name: "bottom bar",
      element: "div.player",
      floating: false,
      x: 0,
      y: 700,
      width: 1200,
      height: 100,
      reach: 100,
    },
    {
      name: "floating panel",
      element: "div.menu",
      floating: true,
      x: 300,
      y: 100,
      width: 200,
      height: 200,
      reach: 200,
    },
  ];
  test("by the part's centre, a floating panel first", () => {
    expect(areaOf({ x: 10, y: 10, width: 50, height: 20 }, areas)).toBe(
      "sidebar",
    );
    expect(areaOf({ x: 600, y: 10, width: 50, height: 20 }, areas)).toBe(
      "main",
    );
    expect(areaOf({ x: 350, y: 150, width: 20, height: 20 }, areas)).toBe(
      "floating panel",
    );
  });
  test("below the fold: the area whose scrolled content reaches it, the bar it sits on never", () => {
    expect(areaOf({ x: 600, y: 2000, width: 50, height: 20 }, areas)).toBe(
      "main",
    );
    expect(areaOf({ x: 600, y: 720, width: 50, height: 20 }, areas)).toBe(
      "bottom bar",
    );
    expect(areaOf({ x: 600, y: 3000, width: 50, height: 20 }, areas)).toBe(
      "page",
    );
    expect(areaOf(null, areas)).toBe("page");
  });
});

describe("deltaSinceLast", () => {
  const tolerance = { px: 0.5, de: 3 };
  const now = {
    proto: "proto-1",
    tolerance,
    scene: null,
    picks: { scheme: "dark" },
    size: { w: 1440, h: 900 },
    rows: [
      row("a", "height", "15", "15", true),
      row("b", "color", "#000", "#111"),
      row("c", "width", "10", "12"),
      row("d", "width", "1", "2"),
    ] as MetricRow[],
  };
  const prev = {
    reportVersion: REPORT_VERSION,
    proto: "proto-1",
    tolerance,
    scene: null,
    picks: { scheme: "dark" },
    size: { w: 1440, h: 900 },
    rows: [
      row("a", "height", "15", "18"),
      row("b", "color", "#000", "#000", true),
      row("c", "width", "10", "13"),
      row("gone", "width", "1", "9"),
    ] as MetricRow[],
  };
  test("fixed, newly off, not measured before, gone, still off", () => {
    const d = deltaSinceLast(prev, now);
    if (d.kind !== "compared") throw new Error(d.why);
    // A fixed row names the values it had when off.
    expect(d.fixed.map((r) => `${r.key} ${r.app}`)).toEqual(["a 18"]);
    expect(d.newlyOff.map((r) => r.key)).toEqual(["b"]);
    expect(d.offUnmeasuredBefore.map((r) => r.key)).toEqual(["d"]);
    expect(d.offGoneNow.map((r) => r.key)).toEqual(["gone"]);
    expect(d.stillOff).toBe(1);
  });
  test("a position read from another part is not the same row", () => {
    const moved = { ...row("e", "y", "4", "4", true), relativeTo: "new card" };
    const d = deltaSinceLast(
      {
        ...prev,
        rows: [{ ...row("e", "y", "4", "9"), relativeTo: "old card" }],
      },
      { ...now, rows: [moved] },
    );
    if (d.kind !== "compared") throw new Error(d.why);
    expect(d.fixed).toHaveLength(0);
    expect(d.offGoneNow).toHaveLength(1);
  });
  test("never across another prototype, tolerance, state, picks, size or an older report", () => {
    expect(deltaSinceLast({ ...prev, proto: "proto-2" }, now).kind).toBe(
      "none",
    );
    expect(
      deltaSinceLast({ ...prev, tolerance: { px: 2, de: 3 } }, now).kind,
    ).toBe("none");
    expect(deltaSinceLast(null, now).kind).toBe("none");
    expect(
      deltaSinceLast({ ...prev, reportVersion: undefined }, now).kind,
    ).toBe("none");
    expect(deltaSinceLast({ ...prev, scene: "explore" }, now).kind).toBe(
      "none",
    );
    expect(
      deltaSinceLast({ ...prev, picks: { scheme: "light" } }, now).kind,
    ).toBe("none");
    expect(
      deltaSinceLast({ ...prev, size: { w: 700, h: 900 } }, now).kind,
    ).toBe("none");
  });
});

describe("metricsReportText", () => {
  test("raw count, roll-up per area, one line per cause", () => {
    const rows = [
      ...Array.from({ length: 30 }, (_, i) =>
        row(
          `label ${i}`,
          "color",
          "#6b6b76",
          "#a3a3ad",
          false,
          i % 2 ? "main" : "sidebar",
        ),
      ),
      row("count", "height", "15", "18", false, "sidebar"),
      row("bar", "height", "64", "64", true, "bottom bar"),
    ];
    const text = metricsReportText({
      rows,
      total: rows.length,
      delta: { kind: "none", why: "no earlier run on this --out" },
      areaOrder: ["sidebar", "main", "bottom bar"],
      tableFile: "x-metrics.txt",
    });
    expect(text).toContain("values off:   31 of 32 (raw) — 2 differences");
    expect(text).toContain("bottom bar  matches");
    expect(text).toContain("sidebar     2 differences (16 values off)");
    expect(text).toMatch(/×30 {2}color {2}#6b6b76 → #a3a3ad/);
    expect(text).toContain("height  15 → 18");
    // 32 rows in, a handful of lines out.
    expect(text.split("\n").length).toBeLessThan(15);
  });
});
