import { describe, expect, test } from "bun:test";
import { suggestTagsForArtist } from "./tag-suggestions";

const shape = {
  artists: [
    {
      id: "jart-a",
      songs: 6,
      inbox: 0,
      cover: null,
      tags: [
        { id: "jtag-rare", songs: 1 },
        { id: "jtag-main", songs: 4 },
        { id: "jtag-also", songs: 1 },
        { id: "jtag-last", songs: 1 },
      ],
    },
  ],
};

describe("suggestTagsForArtist", () => {
  test("the artist's tags, most songs first, ties in order", () => {
    expect(suggestTagsForArtist(shape, "jart-a")).toEqual([
      "jtag-main",
      "jtag-rare",
      "jtag-also",
    ]);
  });
  test("capped", () => {
    expect(suggestTagsForArtist(shape, "jart-a", 1)).toEqual(["jtag-main"]);
  });
  test("none for no artist or an unknown one", () => {
    expect(suggestTagsForArtist(shape, null)).toEqual([]);
    expect(suggestTagsForArtist(shape, "jart-x")).toEqual([]);
  });
});
