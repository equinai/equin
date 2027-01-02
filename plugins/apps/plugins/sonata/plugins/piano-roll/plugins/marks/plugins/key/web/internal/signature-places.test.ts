import { expect, test } from "bun:test";
import { signaturePlaces } from "./signature-places";

test("a signature is written where a treble staff has it", () => {
  // B flat on the middle line, E flat in the top space, A flat under the middle.
  expect(signaturePlaces(-3)).toEqual([4, 7, 3]);
  // F sharp on the top line, C sharp in the third space.
  expect(signaturePlaces(2)).toEqual([8, 5]);
  expect(signaturePlaces(0)).toEqual([]);
});
