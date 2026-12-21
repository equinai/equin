import { describe, expect, test } from "bun:test";
import {
  aspectsMeasured,
  openEntries,
  sameVerdict,
  verdictKey,
  type PairDifference,
} from "./pair-differences";

const diff = (over: Partial<PairDifference>): PairDifference => ({
  state: "start",
  area: "main",
  part: "Play",
  el: "button.play",
  aspect: "shape",
  what: "radius 22 → 0",
  how: "order",
  ...over,
});

describe("verdicts compared as a reader reads them", () => {
  test("a spacing's reference and a bracketed delta are not part of it", () => {
    expect(verdictKey("spacing", "across 8 → 12 after One")).toBe(
      "across 8 → 12",
    );
    expect(
      verdictKey(
        "spacing",
        "down 2 → 0.5 from the top of ✦ Gems 764's content",
      ),
    ).toBe("down 2 → 0.5");
    expect(verdictKey("size", "width 18 → 16 (-2)")).toBe("width 18 → 16");
    expect(verdictKey("colour", "text #6b6b76 → #a3a3ad (ΔE 21.7)")).toBe(
      "text #6b6b76 → #a3a3ad",
    );
    // Words keep every word, `after` included.
    expect(verdictKey("label", '"Play after this" → "Play"')).toBe(
      '"Play after this" → "Play"',
    );
  });

  test("geometry agrees to a pixel; words and colours exactly", () => {
    expect(
      sameVerdict(
        "spacing",
        "across 114.1 → 113",
        "across 114.2 → 113 after img",
      ),
    ).toBe(true);
    expect(sameVerdict("spacing", "across 114 → 113", "across 116 → 113")).toBe(
      false,
    );
    expect(sameVerdict("size", "height 25 → 28", "height 25 → 28 (+3)")).toBe(
      true,
    );
    expect(
      sameVerdict("colour", "text #6b6b76 → #a3a3ad", "text #6b6b77 → #a3a3ad"),
    ).toBe(false);
    expect(
      sameVerdict("label", '"Queue 1" → "Queue"', '"Queue 2" → "Queue"'),
    ).toBe(false);
  });
});

test("an entry measuring every property an aspect needs takes that aspect; words and glyphs never", () => {
  expect(aspectsMeasured(["width", "height", "color"])).toEqual(["size"]);
  expect(
    aspectsMeasured([
      "border-radius",
      "border-top-width",
      "border-right-width",
      "border-bottom-width",
      "border-left-width",
      "box-shadow",
      "background-color",
      "border-color",
      "color",
    ]),
  ).toEqual(["shape", "colour"]);
});

describe("open entries, collapsed by cause", () => {
  test("one change on several parts is one entry wherever it is; one part's changes are one entry per area and aspect", () => {
    const left = [
      diff({
        part: "Electro",
        aspect: "type",
        what: "line height 17 → 24",
        area: "main",
      }),
      diff({
        part: "Films",
        aspect: "type",
        what: "line height 17 → 24",
        area: "sidebar",
      }),
      diff({
        part: "Play",
        aspect: "shape",
        what: "a box (fill #ececf1, radius 19) → no box",
        area: "bottom bar",
      }),
      diff({
        part: "Show the video",
        aspect: "shape",
        what: "a box (fill #1e1e24, radius 6) → no box",
        area: "bottom bar",
      }),
      diff({
        part: "Play",
        aspect: "shape",
        what: "a box (fill #ececf1, radius 19) → no box",
        area: "bottom bar",
        state: "all",
      }),
    ];
    expect(openEntries(left)).toEqual([
      {
        on: "pair",
        kind: "open",
        reason: expect.stringContaining("bottom bar · shape on 2 parts"),
        area: "bottom bar",
        parts: ["Play", "Show the video"],
        aspect: "shape",
        against: [
          "a box (fill #ececf1, radius 19) → no box",
          "a box (fill #1e1e24, radius 6) → no box",
        ],
      },
      {
        on: "pair",
        kind: "open",
        reason: expect.stringContaining("line height 17 → 24 on 2 parts"),
        parts: ["Electro", "Films"],
        aspect: "type",
        against: ["line height 17 → 24"],
      },
    ]);
  });

  test("a change seen on many parts names every one: an entry is never open-ended", () => {
    const left = ["a", "b", "c", "d", "e"].map((p) =>
      diff({
        part: p,
        aspect: "spacing",
        what: `across 48 → 56 from the left of ${p}'s content`,
      }),
    );
    const [e] = openEntries(left);
    expect(e).toMatchObject({
      area: "main",
      parts: ["a", "b", "c", "d", "e"],
      aspect: "spacing",
      against: ["across 48 → 56"],
    });
  });
});
