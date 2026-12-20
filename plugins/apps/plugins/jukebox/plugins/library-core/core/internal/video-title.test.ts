import { describe, expect, test } from "bun:test";
import { songOfVideo } from "./video-title";

const cases: [string, string, string, string | null][] = [
  // title, channel → title, artist
  [
    "Daft Punk - Around the World (Official Video)",
    "Daft Punk",
    "Around the World",
    "Daft Punk",
  ],
  [
    "Lune Motel – Glass Harbor (Official Audio)",
    "Lune Motel",
    "Glass Harbor",
    "Lune Motel",
  ],
  ["Kavinsky - Nightcall [HD]", "RecordMakers", "Nightcall", "Kavinsky"],
  ["Glass Harbor", "Lune Motel - Topic", "Glass Harbor", "Lune Motel"],
  ["Around the World", "DaftPunkVEVO", "Around the World", "DaftPunk"],
  [
    "Artist - Song (feat. Someone) (Official Music Video)",
    "x",
    "Song (feat. Someone)",
    "Artist",
  ],
  ["Artist - Song (Live at Wembley)", "x", "Song (Live at Wembley)", "Artist"],
  [
    "Artist - Song (Someone Remix) [Official Visualizer]",
    "x",
    "Song (Someone Remix)",
    "Artist",
  ],
  [
    "Artist - Song (Official Live Video)",
    "x",
    "Song (Official Live Video)",
    "Artist",
  ],
  ["Artist - Song | Official Video", "x", "Song", "Artist"],
  ["Song - Artist", "Artist", "Song", "Artist"],
  ['Artist "Song"', "x", "Song", "Artist"],
  ["Artist - Song (2011 Remaster)", "x", "Song", "Artist"],
  ["Up-Tempo Song (Lyrics)", "Some Label", "Up-Tempo Song", "Some Label"],
  ["Song", "!!!", "Song", null],
  ["(Official Video)", "Artist", "(Official Video)", "Artist"],
  ["A - B - C (Official Video)", "A", "B - C", "A"],
];

describe("songOfVideo", () => {
  for (const [title, channel, wantTitle, wantArtist] of cases) {
    test(`${title} · ${channel}`, () => {
      expect(songOfVideo({ title, channel })).toEqual({
        title: wantTitle,
        artist: wantArtist,
      });
    });
  }
});
