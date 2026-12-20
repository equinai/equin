import { describe, expect, test } from "bun:test";
import { youtubeListId } from "./list-id";

describe("youtubeListId", () => {
  test("a watch page in an album or a playlist", () => {
    expect(
      youtubeListId(
        "https://www.youtube.com/watch?v=kG_2eWVZ1Uc&list=OLAK5uy_lPVTkpP2UwUckxuQ7c-mU41CBjeI6pZR0&index=1",
      ),
    ).toBe("OLAK5uy_lPVTkpP2UwUckxuQ7c-mU41CBjeI6pZR0");
    expect(
      youtubeListId(
        "https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf",
      ),
    ).toBe("PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf");
  });
  test("none: no list, a Mix, a personal queue, not a URL", () => {
    expect(
      youtubeListId("https://www.youtube.com/watch?v=kG_2eWVZ1Uc"),
    ).toBeNull();
    expect(
      youtubeListId(
        "https://www.youtube.com/watch?v=kG_2eWVZ1Uc&list=RDkG_2eWVZ1Uc",
      ),
    ).toBeNull();
    expect(
      youtubeListId("https://www.youtube.com/playlist?list=WL"),
    ).toBeNull();
    expect(youtubeListId("kG_2eWVZ1Uc")).toBeNull();
  });
});
