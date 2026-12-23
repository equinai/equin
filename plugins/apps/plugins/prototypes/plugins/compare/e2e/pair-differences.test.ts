import { describe, expect, test } from "bun:test";
import { aspectsMeasured, sameVerdict, verdictKey } from "./pair-differences";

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
