import type { ReactNode } from "react";
import { defineDispatchSlot } from "@plugins/primitives/plugins/slot-render/web";
import type { JukeboxSong } from "@plugins/apps/plugins/jukebox/plugins/library-core/core";

/** What a song link contributor is handed. */
export interface SongLinkProps {
  /** The playing library song, read live. */
  readonly song: JukeboxSong;
  /** What the link wraps (the title, the artist line). */
  readonly children: ReactNode;
}

/**
 * Where a song is kept: under a tag (its first one), in the inbox (not filed
 * yet), or nowhere (neither — the title stays plain).
 */
export type SongPlaceKind = "tag" | "inbox" | "none";

export function songPlaceKind(song: JukeboxSong): SongPlaceKind {
  if (song.tags.length > 0) return "tag";
  return song.inbox ? "inbox" : "none";
}

/** No view knows where this goes: the plain text. */
function PlainText({ children }: SongLinkProps): ReactNode {
  return children;
}

/**
 * Where the player bar's song opens, contributed by the views that show it —
 * the player knows the song, not the panes (the library and the inbox depend
 * on the player, never the other way). Each contributor wraps the children in
 * a `SongLinkButton`.
 */
export const JukeboxPlayerSlots = {
  /** The song's folder, by `songPlaceKind`: the player bar's title opens it. */
  SongPlace: defineDispatchSlot<SongLinkProps, SongPlaceKind>({
    key: (p) => songPlaceKind(p.song),
    fallback: PlainText,
    fallbackIs: "complete",
  }),
  /** The song's artist (key `artist` when it has one): the artist line opens it. */
  SongArtist: defineDispatchSlot<SongLinkProps, "artist" | "none">({
    key: (p) => (p.song.artistId === null ? "none" : "artist"),
    fallback: PlainText,
    fallbackIs: "complete",
  }),
};
