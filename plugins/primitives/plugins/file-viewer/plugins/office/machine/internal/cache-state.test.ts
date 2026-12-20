import { describe, expect, test } from "bun:test";
import { SOURCE_ORPHAN_MS } from "../../data-dirs";
import {
  deriveCacheState,
  failureName,
  pdfName,
  sourceName,
  type FailureRecord,
} from "./cache-state";

const KEY = "a".repeat(64);
const NOW = 1_000_000_000_000;
const ID = "identity-1";

function listing(
  names: Record<string, number>,
  failure: FailureRecord | null = null,
) {
  return {
    files: new Map(
      Object.entries(names).map(([name, mtimeMs]) => [name, { mtimeMs }]),
    ),
    failure,
  };
}

const at = { identity: ID, nowMs: NOW };

describe("deriveCacheState", () => {
  test("nothing in the cache is missing", () => {
    expect(deriveCacheState(KEY, listing({}), at)).toEqual({ kind: "missing" });
  });

  test("another key's files say nothing about this one", () => {
    const other = "b".repeat(64);
    expect(
      deriveCacheState(
        KEY,
        listing({ [pdfName(other)]: NOW, [sourceName(other, "pptx")]: NOW }),
        at,
      ),
    ).toEqual({ kind: "missing" });
  });

  test("the PDF is ready, whatever else is there", () => {
    expect(
      deriveCacheState(
        KEY,
        listing(
          {
            [pdfName(KEY)]: NOW,
            [failureName(KEY)]: NOW,
            [sourceName(KEY, "pptx")]: NOW,
          },
          { kind: "timeout", message: "m", identity: ID },
        ),
        at,
      ),
    ).toEqual({ kind: "ready" });
  });

  test("a failure under this LibreOffice is failed, before a waiting source", () => {
    expect(
      deriveCacheState(
        KEY,
        listing(
          { [failureName(KEY)]: NOW, [sourceName(KEY, "odp")]: NOW },
          { kind: "unconvertible", message: "no PDF", identity: ID },
        ),
        at,
      ),
    ).toEqual({ kind: "failed", failure: "unconvertible", message: "no PDF" });
  });

  test("a failure under another LibreOffice reads missing", () => {
    expect(
      deriveCacheState(
        KEY,
        listing(
          { [failureName(KEY)]: NOW },
          { kind: "timeout", message: "m", identity: "older" },
        ),
        at,
      ),
    ).toEqual({ kind: "missing" });
  });

  test("a waiting source is converting, until it is orphaned", () => {
    const name = sourceName(KEY, "ppt");
    expect(deriveCacheState(KEY, listing({ [name]: NOW - 1000 }), at)).toEqual({
      kind: "converting",
    });
    expect(
      deriveCacheState(
        KEY,
        listing({ [name]: NOW - SOURCE_ORPHAN_MS - 1 }),
        at,
      ),
    ).toEqual({ kind: "missing" });
  });
});
