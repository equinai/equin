/** A tag path, root first (`["Jazz", "Piano trio"]`); missing tags are created. */
export type JukeboxTagPath = readonly [string, ...string[]];

/** One saved song. */
export interface JukeboxSongFixture {
  title: string;
  /** Absent: a song whose artist is not known (yet). */
  artist?: string;
  /** The YouTube video it plays. */
  video: { id: string; lengthSec: number };
  /** Most specific first: the first one gives the song's genre. */
  tags: readonly JukeboxTagPath[];
  /** The day it was saved, `YYYY-MM-DD`. */
  savedOn: string;
  /** Waiting in the Inbox, not filed yet. */
  inbox?: boolean;
  /** When it was played, each in days before the write. */
  playedDaysAgo?: readonly number[];
}

/**
 * A Jukebox library, in the app's own terms. Written by `writeJukeboxFixture`
 * (server).
 */
export interface JukeboxFixture {
  songs: readonly JukeboxSongFixture[];
}
