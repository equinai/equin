import { expect, test } from "bun:test";
import { emptyScore } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { marksNotIn } from "./in-song";

const score = emptyScore();
const slurs = (inSong: boolean) => ({ id: "slurs", inSong: () => inSong });
const key = (inSong: boolean) => ({ id: "key", inSong: () => inSong });
const explain = { id: "explain" };

test("a mark the song has none of is missing", () => {
  expect([...marksNotIn([slurs(false), key(true), explain], score)]).toEqual([
    "slurs",
  ]);
});

test("explaining is missing only with every sign", () => {
  expect([...marksNotIn([slurs(false), key(false), explain], score)]).toEqual([
    "slurs",
    "key",
    "explain",
  ]);
});
