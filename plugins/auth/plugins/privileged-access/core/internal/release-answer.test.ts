import { describe, expect, test } from "bun:test";
import {
  formatReleaseGrantAnswer,
  readReleaseGrantAnswer,
} from "./release-answer";

describe("release_permission's answer", () => {
  test("every answer reads back as written", () => {
    for (const permission of ["main.write", "box.window", "guard.bare-tsc"]) {
      expect(
        readReleaseGrantAnswer(formatReleaseGrantAnswer(permission, [], "x")),
      ).toEqual({ kind: "nothing", permission });
      for (const grantIds of [["pgr-1-a"], ["pgr-1-a", "pgr-2-b"]])
        expect(
          readReleaseGrantAnswer(
            formatReleaseGrantAnswer(
              permission,
              grantIds,
              "Its token no longer writes to main.",
            ),
          ),
        ).toEqual({
          kind: "released",
          permission,
          grantIds,
          after: "Its token no longer writes to main.",
        });
    }
  });

  test("anything else stays text", () => {
    for (const text of [
      "boom",
      "Handed back Not.A.Permission: pgr-1-a. x",
      "You hold no box window and no waiting request.",
    ])
      expect(readReleaseGrantAnswer(text)).toEqual({ kind: "text", text });
  });
});
