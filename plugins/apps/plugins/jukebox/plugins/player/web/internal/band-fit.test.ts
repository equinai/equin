import { describe, expect, it } from "bun:test";
import { bandFit, LINE_MIN_PX, ROW_MIN_PX } from "./band-fit";

describe("bandFit", () => {
  it("draws the wide row until it is measured", () => {
    expect(bandFit(0)).toBe("row");
  });

  it("drops the words, then the one line, as the band narrows", () => {
    expect(bandFit(ROW_MIN_PX)).toBe("row");
    expect(bandFit(ROW_MIN_PX - 1)).toBe("icons");
    expect(bandFit(LINE_MIN_PX)).toBe("icons");
    expect(bandFit(LINE_MIN_PX - 1)).toBe("stacked");
    expect(bandFit(420)).toBe("stacked");
  });
});
