import { describe, expect, test } from "bun:test";
import { EarlyMetaReads } from "./early-meta-reads";

describe("EarlyMetaReads", () => {
  test("a read before the watch is read again when it is live and when the records load", () => {
    const early = new EarlyMetaReads();
    early.note("a");
    expect(early.onWatchLive()).toEqual(["a"]);
    expect(early.onLoaded()).toEqual(["a"]);
  });

  test("a read between the watch and the load is read again at the load", () => {
    const early = new EarlyMetaReads();
    expect(early.onWatchLive()).toEqual([]);
    early.note("a");
    expect(early.onLoaded()).toEqual(["a"]);
  });

  test("once loaded, a read is the refresh's to re-read, until a reset", () => {
    const early = new EarlyMetaReads();
    early.onLoaded();
    early.note("a");
    early.reset();
    early.note("b");
    expect(early.onLoaded()).toEqual(["b"]);
  });
});
