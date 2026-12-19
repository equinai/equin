import type { ReactNode } from "react";
import {
  SongLinkButton,
  type SongLinkProps,
} from "@plugins/apps/plugins/jukebox/plugins/player/web";
import { useJukeboxTags } from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import { useLibraryLinks } from "./panes";

/**
 * A filed song's folder: its first tag (the one its genre is read from), for
 * the player bar's title. Plain while the tags load.
 */
export function SongTagLink({ song, children }: SongLinkProps): ReactNode {
  const { tagLink } = useLibraryLinks();
  const tags = useJukeboxTags();
  const tagId = song.tags[0];
  const tag =
    tags.status === "ready" ? tags.data.find((t) => t.id === tagId) : undefined;
  if (tag === undefined) return children;
  return (
    <SongLinkButton link={tagLink(tag.id)} title={`Open ${tag.name}`}>
      {children}
    </SongLinkButton>
  );
}

/** The song's artist, for the player bar's artist line. */
export function SongArtistLink({ song, children }: SongLinkProps): ReactNode {
  const { artistLink } = useLibraryLinks();
  if (song.artistId === null) return children;
  return (
    <SongLinkButton
      link={artistLink(song.artistId)}
      title={`Open ${song.artist ?? "the artist"}`}
    >
      {children}
    </SongLinkButton>
  );
}
