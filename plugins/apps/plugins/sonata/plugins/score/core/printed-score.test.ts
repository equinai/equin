import { describe, expect, test } from "bun:test";
import { emptyScore, mergeScores } from "./helpers";
import { songNotation, type CompiledSource } from "./printed-score";

const notation = {
  xml: "<score/>",
  title: null,
  composer: null,
  passes: [{ measure: 0, startBeat: 0 }],
  staffTracks: ["P1"],
};

function source(
  printed: boolean,
  { silent = false }: { silent?: boolean } = {},
): CompiledSource {
  const note = {
    id: "n",
    pitch: 60,
    start: 0,
    duration: 1,
    velocity: 80,
    track: "P1",
  };
  return {
    score: {
      ...emptyScore(),
      tracks: [{ id: "P1" }],
      notes: silent ? [] : [note],
    },
    notation: printed ? notation : null,
  };
}

describe("songNotation", () => {
  test("one source's notation, as it is", () => {
    expect(songNotation([source(true)])).toEqual(notation);
  });

  test("none without a source, or when the notes have no notation", () => {
    expect(songNotation([])).toBeNull();
    expect(songNotation([source(false)])).toBeNull();
  });

  test("none when another source plays notes the document does not print", () => {
    expect(songNotation([source(true), source(false)])).toBeNull();
  });

  test("beside a silent layer, staffs name the merged score's tracks", () => {
    const layers = [source(false, { silent: true }), source(true)];
    const merged = mergeScores(layers.map((l) => l.score));
    expect(songNotation(layers)?.staffTracks).toEqual([merged.notes[0]!.track]);
  });
});
