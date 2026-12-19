import type { ReactNode } from "react";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import { linkProps } from "@plugins/primitives/plugins/link-gesture/web";
import { yieldClass } from "@plugins/primitives/plugins/css/plugins/yield/web";
import { rowOrStale, useLive } from "@plugins/network/plugins/live/web";
import {
  jukeboxSongs,
  type JukeboxSong,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { JukeboxPlayerSlots } from "../internal/song-links";

/**
 * The library song `songId`, read live — so a song re-filed while it plays
 * opens its new folder. Children get null while it loads or when it is not
 * in the library (deleted since it was queued): either way the bar draws the
 * same plain title, just without a link.
 */
export function LiveSong({
  songId,
  children,
}: {
  songId: string | null;
  children: (song: JukeboxSong | null) => ReactNode;
}): ReactNode {
  const read = useLive(jukeboxSongs, { id: songId });
  return children(rowOrStale(read) ?? null);
}

/**
 * `children` as a link to where the song is kept (`JukeboxPlayerSlots`), plain
 * while the song loads or when no view knows it.
 */
export function SongLink({
  song,
  slot,
  children,
}: {
  song: JukeboxSong | null;
  slot: "place" | "artist";
  children: ReactNode;
}): ReactNode {
  if (song === null) return children;
  return slot === "place" ? (
    <JukeboxPlayerSlots.SongPlace.Dispatch song={song}>
      {children}
    </JukeboxPlayerSlots.SongPlace.Dispatch>
  ) : (
    <JukeboxPlayerSlots.SongArtist.Dispatch song={song}>
      {children}
    </JukeboxPlayerSlots.SongArtist.Dispatch>
  );
}

/** The player bar's in-app link drawn as text: underlined on hover. */
export function SongLinkButton({
  link,
  title,
  children,
}: {
  link: LinkTarget;
  /** Its tooltip: "Open Humour". */
  title: string;
  children: ReactNode;
}): ReactNode {
  return (
    <button
      type="button"
      className={`${yieldClass("x")} text-left hover:underline`}
      title={title}
      {...linkProps(link)}
    >
      {children}
    </button>
  );
}
