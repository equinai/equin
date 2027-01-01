import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Rank } from "@plugins/primitives/plugins/rank/core";
import type { ExpandChange } from "@plugins/primitives/plugins/tree/core";
import {
  TreeProvider,
  TreeRowChrome,
  useTreeModel,
  useTreeRow,
} from "@plugins/primitives/plugins/tree/web";
import { RankReorderDndContext } from "@plugins/primitives/plugins/rank-reorder/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { SidebarPaneSection } from "@plugins/primitives/plugins/app-shell/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import {
  mapResource,
  matchResource,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import type { Counts } from "@plugins/primitives/plugins/app-shell/plugins/nav-count/core";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { youtubeThumbnailUrl } from "@plugins/integrations/plugins/youtube/core";
import {
  type JukeboxArtist,
  type JukeboxTag,
  type LibraryShape,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { useJukeboxTags } from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import { artistPane, tagPane, useLibraryLinks } from "../internal/panes";
import { usePlayScope, type PlayMode } from "../internal/play";
import { useLibraryReads } from "../internal/library-reads";

/** How many artists a tag lists before "N more artists". */
const ARTIST_CAP = 6;

const tagIcon = symbol("sell");
const shuffleIcon = symbol("shuffle");
const randomSongIcon = symbol("casino");
const moreIcon = symbol("expand-more");
const fewerIcon = symbol("expand-less");

/**
 * The sidebar's Tags region: the one nested tag tree (a neutral mark, no
 * colours), and under each tag the artists whose songs carry it — after its
 * sub-tags, the most-played first. An artist with a single song is left out,
 * at most six are listed, then "N more artists" lists them all ("Show
 * fewer" folds them back); the open artist is always listed. A tag opens its
 * songs (its sub-tags' included), an artist its songs; on hover a tag
 * offers Shuffle (queues all its songs, shuffled) and Play a random song
 * (queues one of them alone).
 */
export function TagTreeRegion(): ReactNode {
  const reads = useLibraryReads();
  const tagCount = mapResource(useJukeboxTags(), (data): Counts => data.length);
  return (
    <SidebarPaneSection icon={tagIcon} title="Tags" count={tagCount}>
      <Scroll fill>
        {matchResource(reads, {
          loading: () => <Loading variant="rows" count={6} />,
          ready: ({ tags, artists, shape }) => (
            <TagTree tags={tags} artists={artists} shape={shape} />
          ),
        })}
      </Scroll>
    </SidebarPaneSection>
  );
}

type TreeLine =
  | {
      kind: "tag";
      id: string;
      parentId: string | null;
      rank: Rank;
      expanded: boolean;
      tag: JukeboxTag;
      songs: number;
    }
  | {
      kind: "artist";
      id: string;
      parentId: string;
      rank: Rank;
      expanded: false;
      artist: JukeboxArtist;
      songs: number;
      cover: string | null;
    }
  | {
      kind: "more";
      id: string;
      parentId: string;
      rank: Rank;
      expanded: false;
      tagId: string;
      /** How many more a press lists; 0 → the list is whole, "Show fewer". */
      hidden: number;
    };

/** An artist as listed under one tag: its songs counted under that tag. */
interface TagArtist {
  id: string;
  songs: number;
  cover: string | null;
}

const artistRowId = (tagId: string, artistId: string) =>
  `artist:${tagId}:${artistId}`;

function TagTree({
  tags,
  artists,
  shape,
}: {
  tags: JukeboxTag[];
  artists: JukeboxArtist[];
  shape: LibraryShape;
}): ReactNode {
  const { tagLink, artistLink } = useLibraryLinks();
  const openTagId = tagPane.useRouteEntry()?.params.tagId;
  const openArtistId = artistPane.useRouteEntry()?.params.artistId;
  const [expanded, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [wholeLists, setWholeLists] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const rows = useMemo(
    () =>
      treeLines({
        tags,
        artists,
        shape,
        expanded,
        wholeLists,
        openArtistId,
      }),
    [tags, artists, shape, expanded, wholeLists, openArtistId],
  );

  // The open artist's first listing is the tree's selection (revealed);
  // every listing of it is drawn selected.
  const selectedId =
    openTagId ??
    (openArtistId === undefined
      ? undefined
      : rows.find((r) => r.kind === "artist" && r.artist.id === openArtistId)
          ?.id);

  const lineById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  const applyExpanded = useCallback(
    (changes: readonly ExpandChange[]) =>
      setExpandedIds((prev) => {
        const next = new Set(prev);
        for (const c of changes) {
          if (c.expanded) next.add(c.id);
          else next.delete(c.id);
        }
        return next;
      }),
    [],
  );

  const toggleWhole = useCallback(
    (tagId: string) =>
      setWholeLists((prev) => {
        const next = new Set(prev);
        if (next.has(tagId)) next.delete(tagId);
        else next.add(tagId);
        return next;
      }),
    [],
  );

  const linkOf = useCallback(
    (id: string) => {
      const line = lineById.get(id);
      if (line === undefined || line.kind === "more") return undefined;
      return line.kind === "tag"
        ? tagLink(line.tag.id)
        : artistLink(line.artist.id);
    },
    [lineById, tagLink, artistLink],
  );

  const model = useTreeModel<TreeLine>({
    rows,
    selectedId,
    onSelect: (id, gesture) => {
      const line = lineById.get(id);
      if (line?.kind === "more") {
        toggleWhole(line.tagId);
        return;
      }
      // Opening a tag also unfolds it: its sub-tags and artists are what
      // the next click reaches for.
      if (
        line?.kind === "tag" &&
        !line.expanded &&
        rows.some((r) => r.parentId === id)
      ) {
        applyExpanded([{ id, expanded: true }]);
      }
      linkOf(id)?.open(gesture);
    },
    selectHref: (id) => {
      const link = linkOf(id);
      return link === undefined ? undefined : () => link.href();
    },
    setExpanded: applyExpanded,
    canCreate: false,
    // A navigation tree: an arrow only moves focus, Enter opens the tag or
    // artist (an arrow opening a view per key press would be a tour).
    selectionFollowsFocus: false,
  });

  return (
    <RankReorderDndContext
      onDragEnd={model.onDragEnd}
      dragOverlay={model.dragChip}
    >
      {() => (
        <TreeProvider
          model={model}
          line={(line) =>
            line.kind !== "node" ? null : (
              <TreeLineRow
                node={line.node}
                depth={line.depth}
                selected={
                  line.node.kind === "tag"
                    ? line.node.tag.id === openTagId
                    : line.node.kind === "artist" &&
                      line.node.artist.id === openArtistId
                }
              />
            )
          }
        />
      )}
    </RankReorderDndContext>
  );
}

/**
 * The tree's lines: the tags in rank order, and under each — after its
 * sub-tags — its listed artists and the "more" line.
 */
function treeLines({
  tags,
  artists,
  shape,
  expanded,
  wholeLists,
  openArtistId,
}: {
  tags: readonly JukeboxTag[];
  artists: readonly JukeboxArtist[];
  shape: LibraryShape;
  expanded: ReadonlySet<string>;
  wholeLists: ReadonlySet<string>;
  openArtistId: string | undefined;
}): TreeLine[] {
  const tagStats = new Map(shape.tags.map((t) => [t.id as string, t]));
  const artistById = new Map(artists.map((a) => [a.id as string, a]));
  // Each tag's artists, with how many of their songs carry that tag.
  const artistsOf = new Map<string, TagArtist[]>();
  for (const a of shape.artists) {
    for (const t of a.tags) {
      artistsOf.set(t.id, [
        ...(artistsOf.get(t.id) ?? []),
        { id: a.id, songs: t.songs, cover: a.cover },
      ]);
    }
  }
  const lastChildRank = new Map<string, Rank>();
  const out: TreeLine[] = [];
  for (const t of tags) {
    const rank = Rank.from(t.rank);
    out.push({
      kind: "tag",
      id: t.id,
      parentId: t.parentId,
      rank,
      expanded: expanded.has(t.id),
      tag: t,
      songs: tagStats.get(t.id)?.songs ?? 0,
    });
    if (t.parentId !== null) {
      const last = lastChildRank.get(t.parentId);
      if (last === undefined || Rank.compare(rank, last) > 0) {
        lastChildRank.set(t.parentId, rank);
      }
    }
  }
  for (const t of tags) {
    const all = [...(artistsOf.get(t.id) ?? [])]
      .filter((a) => artistById.has(a.id))
      .sort(
        (a, b) =>
          b.songs - a.songs ||
          artistById.get(a.id)!.name.localeCompare(artistById.get(b.id)!.name),
      );
    if (all.length === 0) continue;
    // Folded: at most six, none with a single song under this tag, the open
    // artist always; whole: every one.
    const folded = all.filter(
      (a, k) => (a.songs > 1 && k < ARTIST_CAP) || a.id === openArtistId,
    );
    const whole = wholeLists.has(t.id);
    const listed = whole ? all : folded;
    const hidden = all.length - listed.length;
    let rank = lastChildRank.get(t.id) ?? null;
    const next = (): Rank => {
      rank = Rank.between(rank, null);
      return rank;
    };
    for (const a of listed) {
      out.push({
        kind: "artist",
        id: artistRowId(t.id, a.id),
        parentId: t.id,
        rank: next(),
        expanded: false,
        artist: artistById.get(a.id)!,
        songs: a.songs,
        cover: a.cover,
      });
    }
    // "N more artists" while some are folded away; "Show fewer" while the
    // whole list shows what the folded one would hide.
    if (hidden > 0 || (whole && folded.length < all.length)) {
      out.push({
        kind: "more",
        id: `more:${t.id}`,
        parentId: t.id,
        rank: next(),
        expanded: false,
        tagId: t.id,
        hidden,
      });
    }
  }
  return out;
}

function TreeLineRow({
  node,
  depth,
  selected,
}: {
  node: Parameters<typeof useTreeRow<TreeLine>>[0];
  depth: number;
  selected: boolean;
}): ReactNode {
  const controls = useTreeRow(node);
  const chrome = {
    rowId: node.id,
    stop: controls.stop,
    depth,
    hasChildren: controls.hasChildren,
    isOpen: controls.isOpen,
    selected,
    onToggle: controls.toggleExpanded,
    onSelect: controls.select,
    selectHref: controls.selectHref,
    rowRef: controls.childRef,
  };
  switch (node.kind) {
    case "tag":
      return (
        <TreeRowChrome
          {...chrome}
          icon={
            <Icon
              icon={tagIcon}
              className={cn(
                "size-tree-icon",
                selected ? "text-muted-foreground" : "text-faint-foreground",
              )}
            />
          }
          count={node.songs}
          actions={<PlayTagActions tagId={node.tag.id} name={node.tag.name} />}
        >
          <Fill as={Line} className="rail:sr-only">
            <Text className="truncate">{node.tag.name}</Text>
          </Fill>
        </TreeRowChrome>
      );
    case "artist":
      return (
        <TreeRowChrome
          {...chrome}
          icon={<ArtistAvatar cover={node.cover} />}
          count={node.songs}
        >
          <Fill as={Line} className="rail:sr-only">
            <Text tone="muted" className="truncate">
              {node.artist.name}
            </Text>
          </Fill>
        </TreeRowChrome>
      );
    case "more":
      return (
        <TreeRowChrome
          {...chrome}
          selected={false}
          selectHref={undefined}
          rail="none"
          icon={
            <Icon
              icon={node.hidden > 0 ? moreIcon : fewerIcon}
              className="size-tree-icon text-muted-foreground"
            />
          }
        >
          <Fill>
            <Text variant="caption" tone="faint">
              {node.hidden > 0
                ? `${node.hidden} more artist${node.hidden === 1 ? "" : "s"}`
                : "Show fewer"}
            </Text>
          </Fill>
        </TreeRowChrome>
      );
  }
}

function ArtistAvatar({ cover }: { cover: string | null }): ReactNode {
  return cover === null ? (
    <Icon
      icon={symbol("person")}
      className="size-tree-icon text-muted-foreground"
    />
  ) : (
    <img
      src={youtubeThumbnailUrl(cover, "default")}
      alt=""
      loading="lazy"
      className={cn("size-tree-icon rounded-full object-cover", rigidClass())}
    />
  );
}

/** A tag row's hover actions: Shuffle its songs, or play one of them at random. */
function PlayTagActions({
  tagId,
  name,
}: {
  tagId: string;
  name: string;
}): ReactNode {
  const play = usePlayScope();
  const { tagLink } = useLibraryLinks();
  const playTag = (mode: PlayMode) =>
    play({
      query: { scope: { kind: "tag", tagId: tagId as JukeboxTag["id"] } },
      name,
      link: tagLink(tagId),
      mode,
    });
  return (
    <>
      <IconButton
        icon={randomSongIcon}
        label={`Play a random song from ${name}`}
        onClick={() => playTag("one-random")}
      />
      <IconButton
        icon={shuffleIcon}
        label={`Shuffle ${name}`}
        onClick={() => playTag("shuffled")}
      />
    </>
  );
}
