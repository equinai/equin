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

  test("the retired release tools' answers read back", () => {
    // As conv-1797592350-knoy7t holds it.
    expect(
      readReleaseGrantAnswer(
        "Handed back: pgr-1797679352-1o4ifh. The box is told to close it.",
      ),
    ).toEqual({
      kind: "released",
      permission: "box.window",
      grantIds: ["pgr-1797679352-1o4ifh"],
      after: "The box is told to close it.",
    });
    for (const [text, permission] of [
      [
        "You hold no window and no waiting request: nothing to hand back.",
        "main.write",
      ],
      ["You hold no box window and no waiting request.", "box.window"],
      [
        "You hold no account window and no waiting request: nothing to hand back.",
        "account.write",
      ],
    ] as const)
      expect(readReleaseGrantAnswer(text)).toEqual({
        kind: "nothing",
        permission,
      });
  });

  test("anything else stays text", () => {
    for (const text of [
      "boom",
      "Handed back Not.A.Permission: pgr-1-a. x",
      "Handed back: pgr-1-a. Some other sentence.",
    ])
      expect(readReleaseGrantAnswer(text)).toEqual({ kind: "text", text });
  });
});
