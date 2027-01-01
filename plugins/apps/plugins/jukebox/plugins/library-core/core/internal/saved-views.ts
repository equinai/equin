import {
  and,
  clause,
  type Filter,
} from "@plugins/network/plugins/live/plugins/filter/core";
import { symbol, type IconRef } from "@plugins/ui/plugins/icons/core";
import { jukeboxSongs } from "./resources";
import { DEAD_VIDEO_STATUSES } from "./video-status";

// The library's saved views: songs picked by WHEN they were saved or WHERE
// they play, each opened as a whole song view (the sidebar's Views, the
// Listen shelves' "See all"), and played as a scope (`jukebox.playlist`'s
// `{ kind: "view" }`) — so Play plays what the view shows. One definition
// for both sides: the browser scopes the songs window by the filter, the
// server compiles the same filter into the playlist's SQL.

/** How many of the latest saves "Recently saved" holds. */
export const RECENTLY_SAVED_COUNT = 150;

/** "Not played in a while": last played more than this many days ago. */
export const STALE_AFTER_DAYS = 30;

/** "Forgotten gems" are the songs saved before this year. */
export const FORGOTTEN_BEFORE_YEAR = 2016;

export const SAVED_VIEW_IDS = [
  "month",
  "forgotten",
  "recent",
  "elsewhere",
  "dead",
  "twice",
  "most",
  "stale",
  "never",
] as const;
export type SavedViewId = (typeof SAVED_VIEW_IDS)[number];

export function isSavedViewId(id: string): id is SavedViewId {
  return (SAVED_VIEW_IDS as readonly string[]).includes(id);
}

/** What a view's filter reads besides the songs: the clock and the library. */
export interface SavedViewContext {
  /** Epoch ms — "this month" is read from it (in UTC, as `addedMonth` is). */
  readonly now: number;
  /**
   * When the {@link RECENTLY_SAVED_COUNT}th latest save was saved
   * (`LibraryShape.recentSince`); null while the library holds fewer.
   */
  readonly recentSince: string | null;
}

export interface SavedView {
  readonly id: SavedViewId;
  /** Its title: a shelf's heading, the view's header ("Saved in December, years ago"). */
  readonly title: (now: number) => string;
  /** Its sidebar entry ("This month, years ago"). */
  readonly short: string;
  readonly icon: IconRef;
  /** What it holds, in a few words; absent when the title says it. */
  readonly note?: string;
  /**
   * Where it is listed: `sidebar` — a Views entry of its own; `housekeeping`
   * — opened from Explore's housekeeping only (a list to tidy, not to browse).
   */
  readonly listed: "sidebar" | "housekeeping";
  /**
   * What its songs are, for what its header offers:
   * - `playable` — songs that play here: Play / Shuffle (and each row's Play);
   * - `elsewhere` — songs with no YouTube video: nothing to play;
   * - `dead-videos` — every song's video is dead (`isDeadVideo`): a list to
   *   mend, offering what `SavedViewActions` contributes for it (find-video's
   *   Find new videos) instead of Play / Shuffle.
   */
  readonly holds: SavedViewHolds;
}

export type SavedViewHolds = "playable" | "elsewhere" | "dead-videos";

/** The app speaks English: a month's name, by its UTC index. */
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const monthName = (now: number) => MONTH_NAMES[new Date(now).getUTCMonth()]!;

export const SAVED_VIEWS: Readonly<Record<SavedViewId, SavedView>> = {
  month: {
    id: "month",
    title: (now) => `Saved in ${monthName(now)}, years ago`,
    short: "This month, years ago",
    icon: symbol("schedule"),
    listed: "sidebar",
    holds: "playable",
  },
  forgotten: {
    id: "forgotten",
    title: () => "Forgotten gems",
    short: "Forgotten gems",
    icon: symbol("auto-awesome"),
    note: `saved before ${FORGOTTEN_BEFORE_YEAR}`,
    listed: "sidebar",
    holds: "playable",
  },
  recent: {
    id: "recent",
    title: () => "Recently saved",
    short: "Recently saved",
    icon: symbol("update"),
    note: `your last ${RECENTLY_SAVED_COUNT} saves`,
    listed: "sidebar",
    holds: "playable",
  },
  elsewhere: {
    id: "elsewhere",
    title: () => "Not on YouTube",
    short: "Not on YouTube",
    icon: symbol("north-east"),
    note: "SoundCloud, Bandcamp, Dailymotion…",
    listed: "sidebar",
    holds: "elsewhere",
  },
  dead: {
    id: "dead",
    title: () => "Broken links",
    short: "Broken links",
    icon: symbol("link-off"),
    note: "removed from YouTube, or closed to other sites",
    listed: "sidebar",
    holds: "dead-videos",
  },
  twice: {
    id: "twice",
    title: () => "Saved twice",
    short: "Saved twice",
    icon: symbol("content-copy"),
    note: "songs linking to the same YouTube video",
    listed: "housekeeping",
    holds: "playable",
  },
  most: {
    id: "most",
    title: () => "Most played",
    short: "Most played",
    icon: symbol("trending-up"),
    note: "the songs you play most, played here",
    listed: "sidebar",
    holds: "playable",
  },
  stale: {
    id: "stale",
    title: () => "Not played in a while",
    short: "Not played in a while",
    icon: symbol("hourglass-bottom"),
    note: `played before, not in the last ${STALE_AFTER_DAYS} days`,
    listed: "sidebar",
    holds: "playable",
  },
  never: {
    id: "never",
    title: () => "Never played",
    short: "Never played",
    icon: symbol("explore"),
    note: "not played here yet",
    listed: "sidebar",
    holds: "playable",
  },
};

/** A filter over the songs window's columns: a scope's `where`, and the playlist's SQL. */
export type SongsWhere = Filter<(typeof jukeboxSongs)["filterable"]>;

/**
 * The songs a saved view holds, as the songs window's filter:
 *
 * - `month` — saved in this calendar month (UTC) of an earlier year;
 * - `forgotten` — saved before {@link FORGOTTEN_BEFORE_YEAR};
 * - `recent` — the {@link RECENTLY_SAVED_COUNT} latest saves (from the
 *   date of the last of them: a tie on that day keeps them all);
 * - `elsewhere` — no YouTube video (SoundCloud, Bandcamp, …);
 * - `dead` — a YouTube video found dead (`DEAD_VIDEO_STATUSES`);
 * - `twice` — a YouTube video another song links to too (`saves` > 1);
 * - `most` — played at least once (the view sorts by plays);
 * - `stale` — last played more than {@link STALE_AFTER_DAYS} days ago;
 * - `never` — never played (a song only skipped counts as never played).
 */
export function savedViewFilter(
  id: SavedViewId,
  { now, recentSince }: SavedViewContext,
): SongsWhere {
  switch (id) {
    case "month": {
      const today = new Date(now);
      const yearStart = Date.UTC(today.getUTCFullYear(), 0, 1);
      return and(
        clause("addedMonth", "eq", today.getUTCMonth() + 1),
        clause("addedAt", "lt", new Date(yearStart).toISOString()),
      );
    }
    case "forgotten":
      return clause(
        "addedAt",
        "lt",
        new Date(Date.UTC(FORGOTTEN_BEFORE_YEAR, 0, 1)).toISOString(),
      );
    case "recent":
      // Fewer saves than the count: every song is a recent one.
      return recentSince === null
        ? and()
        : clause("addedAt", "gte", recentSince);
    case "elsewhere":
      return clause("youtubeId", "isEmpty");
    case "dead":
      return clause("videoStatus", "in", [...DEAD_VIDEO_STATUSES]);
    case "twice":
      return clause("saves", "gt", 1);
    case "most":
      return clause("playCount", "gt", 0);
    case "stale":
      return clause(
        "lastPlayedAt",
        "lt",
        new Date(now - STALE_AFTER_DAYS * 86_400_000).toISOString(),
      );
    case "never":
      return clause("lastPlayedAt", "isEmpty");
  }
}
