import { jukeboxApp } from "@plugins/apps/plugins/jukebox/plugins/shell/core";

/**
 * Where a saved song is found in the Jukebox, as a path: the Inbox while it
 * is not filed, else its artist's page, else All songs.
 *
 * The segments are the Jukebox panes' own (`inbox`, `artist/:artistId`,
 * `songs` — jukebox/inbox and jukebox/library). They are spelled here because
 * a pane link is built from its pane, and importing those panes would load
 * the whole Jukebox app into the popup, which opens cold on every click.
 * `e2e/save-probe.ts` opens each and fails when one stops matching.
 */
export function songPlacePath(song: {
  inbox: boolean;
  artistId: string | null;
}): string {
  if (song.inbox) return `${jukeboxApp.basePath}/inbox`;
  if (song.artistId !== null) {
    return `${jukeboxApp.basePath}/artist/${song.artistId}`;
  }
  return `${jukeboxApp.basePath}/songs`;
}
