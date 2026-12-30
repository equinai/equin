import { useCallback, useMemo, type ReactNode } from "react";
import {
  Pane,
  PaneChrome,
  defineRoute,
  resolveFrom,
  useOpenPane,
} from "@plugins/primitives/plugins/pane/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { ResourceView } from "@plugins/network/plugins/live/plugins/live-state/web";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import { tagDescendants, tagPath } from "@plugins/tag-tree/plugins/engine/core";
import { jukeboxApp } from "@plugins/apps/plugins/jukebox/plugins/shell/core";
import {
  type JukeboxArtist,
  type JukeboxTag,
  type LibraryShape,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import {
  useJukeboxArtists,
  useJukeboxTags,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import { ArtistHeader, PageTitle, TagHeader } from "./headers";
import { useLibraryReads } from "./library-reads";
import { SongView } from "./song-view";
import type { SongScope } from "./song-scope";

/** Every song. */
export const allSongsPane = Pane.define({
  title: "All songs",
  route: defineRoute({ id: "jukebox-songs", segment: "songs" }),
  app: jukeboxApp,
  component: AllSongsBody,
});

/** One tag's songs: the tag's and every tag nested under it. */
export const tagPane = Pane.define({
  route: defineRoute({ id: "jukebox-tag", segment: "tag/:tagId" }),
  app: jukeboxApp,
  title: { useText: useTagTitle, fallback: "Tag" },
  useResolve: useResolveTag,
  component: TagBody,
});

/** One artist's songs. */
export const artistPane = Pane.define({
  route: defineRoute({ id: "jukebox-artist", segment: "artist/:artistId" }),
  app: jukeboxApp,
  title: { useText: useArtistTitle, fallback: "Artist" },
  useResolve: useResolveArtist,
  component: ArtistBody,
});

function useResolveTag({ tagId }: { tagId: string }) {
  return resolveFrom(useJukeboxTags(), (tags) =>
    tags.some((t) => t.id === tagId),
  );
}

function useResolveArtist({ artistId }: { artistId: string }) {
  return resolveFrom(useJukeboxArtists(), (artists) =>
    artists.some((a) => a.id === artistId),
  );
}

function useTagTitle({ tagId }: { tagId: string }): string | undefined {
  const tags = useJukeboxTags();
  return tags.status === "ready"
    ? tags.data.find((t) => t.id === tagId)?.name
    : undefined;
}

function useArtistTitle({
  artistId,
}: {
  artistId: string;
}): string | undefined {
  const artists = useJukeboxArtists();
  return artists.status === "ready"
    ? artists.data.find((a) => a.id === artistId)?.name
    : undefined;
}

/** Where a tag and an artist open: their pane, as the route's root. */
export function useLibraryLinks(): {
  tagLink: (tagId: string) => LinkTarget;
  artistLink: (artistId: string) => LinkTarget;
} {
  const openPane = useOpenPane();
  const tagLink = useCallback(
    (tagId: string) => openPane.to(tagPane, { tagId }, { mode: "root" }),
    [openPane],
  );
  const artistLink = useCallback(
    (artistId: string) =>
      openPane.to(artistPane, { artistId }, { mode: "root" }),
    [openPane],
  );
  return { tagLink, artistLink };
}

function AllSongsBody(): ReactNode {
  const { artistLink } = useLibraryLinks();
  const openPane = useOpenPane();
  const songScope = useMemo<SongScope>(
    () => ({
      scope: { kind: "all" },
      name: "All songs",
      link: openPane.to(allSongsPane, {}, { mode: "root" }),
      artistLink,
    }),
    [openPane, artistLink],
  );
  return (
    <PaneChrome pane={allSongsPane} layout="page">
      <SongView
        songScope={songScope}
        filter={{ kind: "all" }}
        header={<PageTitle name="All songs" />}
      />
    </PaneChrome>
  );
}

function TagBody(): ReactNode {
  const { tagId } = tagPane.useParams();
  const reads = useLibraryReads();
  return (
    <PaneChrome pane={tagPane} layout="page">
      <ResourceView
        resource={reads}
        fallback={<Loading variant="rows" count={6} />}
      >
        {(data) => <TagSongs tagId={tagId} {...data} />}
      </ResourceView>
    </PaneChrome>
  );
}

function TagSongs({
  tagId,
  tags,
  shape,
}: {
  tagId: string;
  tags: JukeboxTag[];
  shape: LibraryShape;
}): ReactNode {
  const { tagLink, artistLink } = useLibraryLinks();
  const tag = tags.find((t) => t.id === tagId);
  const tagIds = useMemo(
    () => [tagId, ...tagDescendants(tagId, tags).map((t) => t.id)],
    [tagId, tags],
  );
  const songScope = useMemo<SongScope>(
    () => ({
      scope: { kind: "tag", tagId: tagId as JukeboxTag["id"] },
      name: tag?.name ?? "Tag",
      link: tagLink(tagId),
      artistLink,
    }),
    [tagId, tag?.name, tagLink, artistLink],
  );
  // The pane's guard (useResolveTag) answered absence: the tag is here.
  if (tag === undefined) throw new Error(`TagSongs: no tag ${tagId}`);
  const path = tagPath(tagId, tags)
    .slice(0, -1)
    .map((t) => ({ id: t.id, name: t.name, link: tagLink(t.id) }));
  return (
    <SongView
      key={tagId}
      songScope={songScope}
      filter={{ kind: "tag", tagIds }}
      header={
        <TagHeader
          name={tag.name}
          path={path}
          isRoot={tag.parentId === null}
          stats={shape.tags.find((t) => t.id === tagId)}
        />
      }
    />
  );
}

function ArtistBody(): ReactNode {
  const { artistId } = artistPane.useParams();
  const reads = useLibraryReads();
  return (
    <PaneChrome pane={artistPane} layout="page">
      <ResourceView
        resource={reads}
        fallback={<Loading variant="rows" count={6} />}
      >
        {(data) => <ArtistSongs artistId={artistId} {...data} />}
      </ResourceView>
    </PaneChrome>
  );
}

function ArtistSongs({
  artistId,
  tags,
  artists,
  shape,
}: {
  artistId: string;
  tags: JukeboxTag[];
  artists: JukeboxArtist[];
  shape: LibraryShape;
}): ReactNode {
  const { tagLink, artistLink } = useLibraryLinks();
  const artist = artists.find((a) => a.id === artistId);
  const songScope = useMemo<SongScope>(
    () => ({
      scope: {
        kind: "artist",
        artistId: artistId as JukeboxArtist["id"],
      },
      name: artist?.name ?? "Artist",
      link: artistLink(artistId),
      artistLink,
    }),
    [artistId, artist?.name, artistLink],
  );
  // The pane's guard (useResolveArtist) answered absence: the artist is here.
  if (artist === undefined) {
    throw new Error(`ArtistSongs: no artist ${artistId}`);
  }
  const stats = shape.artists.find((a) => a.id === artistId);
  const byId = new Map(tags.map((t) => [t.id, t]));
  const artistTags = (stats?.tags ?? []).flatMap(({ id }) => {
    const t = byId.get(id);
    return t === undefined ? [] : [{ id, name: t.name, link: tagLink(id) }];
  });
  return (
    <SongView
      key={artistId}
      songScope={songScope}
      filter={{ kind: "artist", artistName: artist.name }}
      header={
        <ArtistHeader name={artist.name} stats={stats} tags={artistTags} />
      }
    />
  );
}
