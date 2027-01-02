import { expect, test } from "bun:test";
import type { Projection } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { rollSpace } from "./roll-space";

const space = (width: number) =>
  rollSpace(
    {
      capabilities: new Set(["time-axis", "pitch-plane"]),
      viewport: { width, height: 600 },
      beatToY: (beat) => -beat,
      pitchToX: (pitch) => pitch * 10,
      noteToRect: () => null,
    } satisfies Projection,
    { ink: "#fff", ground: "#000" },
  );

test("the loudness column is at the right of the notes, on a lane with room", () => {
  const { column, width } = space(1000);
  expect(column!.x + column!.width).toBe(width);
  expect(space(559).column).toBeNull();
});
