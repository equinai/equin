import { useMemo, type ReactNode } from "react";
import {
  Pane,
  PaneChrome,
  defineRoute,
  useOpenPane,
} from "@plugins/primitives/plugins/pane/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  combineResources,
  foldResource,
  ResourceView,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import { jukeboxApp } from "@plugins/apps/plugins/jukebox/plugins/shell/core";
import {
  jukeboxSongs,
  type JukeboxArtist,
  type JukeboxTag,
  type LibraryShape,
  type SavedViewId,
  type SongsWhere,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { SearchHeader, type SearchNamed } from "../headers";
import { useLibraryReads } from "../library-reads";
import { savedViewPane, useSavedViewFilters } from "../saved-views";
import { SongView } from "../song-view";
import type { SongScope } from "../song-scope";
import { allSongsPane, useLibraryLinks } from "../panes";
import { namesAll, searchWhere, searchWords } from "./search-terms";
import {
  bothWhere,
  decodeWithin,
  searchParams,
  withinOf,
  readWithin,
  type SearchWithin,
} from "./search-scope";
import { ArtistMark, TagMark } from "./marks";

/** The artists and the tags a search's header names, at most each. */
const NAMED_MAX = 6;

/**
 * Every song of a search: the top search's "Show all N songs". `q` is the
 * query, `in` the page it is narrowed to (`encodeWithin`); its songs are a
 * whole song view (sort, group, list or gallery), its Play all / Shuffle
 * play them.
 */
export const searchPane = Pane.define({
  route: defineRoute({ id: "jukebox-search", segment: "search;q;in" }),
  app: jukeboxApp,
  title: { useText: useSearchTitle, fallback: "Search" },
  component: SearchBody,
});

function useSearchTitle({ q }: { q?: string }): string {
  return q === undefined || q.trim() === "" ? "Search" : `Search “${q}”`;
}

function SearchBody(): ReactNode {
  const { q, in: within } = searchPane.useParams();
  const reads = useLibraryReads();
  const viewFilters = useSavedViewFilters();
  const both = useMemo(
    () => combineResources({ reads, viewFilters }),
    [reads, viewFilters],
  );
  return (
    <PaneChrome pane={searchPane} layout="page">
      <ResourceView
        resource={both}
        fallback={<Loading variant="rows" count={6} />}
      >
        {({ reads: data, viewFilters: filters }) => (
          <SearchSongs
            key={`${within ?? ""};${q ?? ""}`}
            query={(q ?? "").trim()}
            within={withinOf(decodeWithin(within))}
            viewFilters={filters}
            {...data}
          />
        )}
      </ResourceView>
    </PaneChrome>
  );
}

function SearchSongs({
  query,
  within,
  tags,
  artists,
  shape,
  viewFilters,
}: {
  query: string;
  within: SearchWithin | null;
  tags: JukeboxTag[];
  artists: JukeboxArtist[];
  shape: LibraryShape;
  viewFilters: Record<SavedViewId, SongsWhere>;
}): ReactNode {
  const openPane = useOpenPane();
  const { tagLink, artistLink } = useLibraryLinks();
  const words = useMemo(() => searchWords(query), [query]);
  // A page the library no longer holds: the search reads everywhere.
  const page =
    readWithin(within, { tags, artists, viewFilters }) ??
    readWithin(null, { tags, artists, viewFilters })!;
  const narrow = useMemo(() => searchWhere(words, tags), [words, tags]);
  // Null: no word and no page — every song.
  const where: SongsWhere | null = bothWhere(page.where, narrow);
  const pageLink = pageLinkOf(page.scope, openPane, tagLink, artistLink);
  const songScope = useMemo<SongScope>(
    () => ({
      scope: page.scope,
      name: `Search “${query}”`,
      link: openPane.to(searchPane, searchParams(query, within), {
        mode: "root",
      }),
      artistLink,
      ...(narrow === null ? {} : { narrow }),
    }),
    [page.scope, query, within, narrow, openPane, artistLink],
  );
  const count = useLive(
    jukeboxSongs,
    where === null ? { count: true } : { count: true, where },
  );
  const named = useMemo<SearchNamed[]>(() => {
    if (words.length === 0) return [];
    const songsOf = new Map(shape.artists.map((a) => [a.id as string, a]));
    const tagSongs = new Map(shape.tags.map((t) => [t.id as string, t.songs]));
    const namedArtists = artists
      .filter((a) => namesAll(a.name, words) && songsOf.has(a.id))
      .slice(0, NAMED_MAX)
      .map((a) => ({
        key: `artist:${a.id}`,
        name: a.name,
        songs: songsOf.get(a.id)!.songs,
        link: artistLink(a.id),
        lead: <ArtistMark cover={songsOf.get(a.id)!.cover} />,
      }));
    const namedTags = tags
      .filter((t) => namesAll(t.name, words) && tagSongs.has(t.id))
      .slice(0, NAMED_MAX)
      .map((t) => ({
        key: `tag:${t.id}`,
        name: t.name,
        songs: tagSongs.get(t.id)!,
        link: tagLink(t.id),
        lead: <TagMark />,
      }));
    return [...namedArtists, ...namedTags];
  }, [words, shape, artists, tags, artistLink, tagLink]);
  return (
    <SongView
      songScope={songScope}
      filter={{ kind: "search", where }}
      header={
        <SearchHeader
          query={query}
          within={
            page.scope.kind === "all" || pageLink === null
              ? null
              : { name: page.name, link: pageLink }
          }
          songs={foldResource(count, {
            loading: () => undefined,
            error: () => undefined,
            ready: (n) => n,
          })}
          named={named}
        />
      }
    />
  );
}

/** Where the page a search is narrowed to opens. */
function pageLinkOf(
  scope: SongScope["scope"],
  openPane: ReturnType<typeof useOpenPane>,
  tagLink: (id: string) => LinkTarget,
  artistLink: (id: string) => LinkTarget,
): LinkTarget | null {
  switch (scope.kind) {
    case "all":
      return openPane.to(allSongsPane, {}, { mode: "root" });
    case "tag":
      return tagLink(scope.tagId);
    case "artist":
      return artistLink(scope.artistId);
    case "view":
      return openPane.to(
        savedViewPane,
        { viewId: scope.viewId },
        { mode: "root" },
      );
    case "inbox":
      // A search is never narrowed to the inbox (`SearchWithin`).
      return null;
  }
}
