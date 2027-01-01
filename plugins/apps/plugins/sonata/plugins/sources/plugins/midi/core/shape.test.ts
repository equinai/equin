/**
 * The MIDI facts every list of songs derives from the MIDI exposure: the ids
 * the library's saved views name are unchanged, a song with no MIDI row reads
 * `trackCount` null, and the
 * server-only content hash is never exposed.
 *
 * Run: `./equin test plugins/apps/plugins/sonata/plugins/sources/plugins/midi`.
 */

import { describe, expect, test } from "bun:test";
import { songMidiShape } from "./shape";

describe("MIDI exposure", () => {
  test("exposes trackCount on the songs entity, under its persisted id", () => {
    const { exposure } = songMidiShape;
    expect(exposure.parent.name).toBe("sonata_songs");
    expect(exposure.slice).toBe("sonata_songs_ext_midi");
    expect(Object.values(exposure.fields).map((f) => f.id)).toEqual([
      "trackCount",
    ]);
    expect(exposure.fields.trackCount).toMatchObject({
      label: "Tracks",
      absent: null,
    });
  });
});
