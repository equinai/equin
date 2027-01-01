import type { ReactNode } from "react";
import {
  Button,
  cn,
  ControlSizeProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Clip } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Center } from "@plugins/primitives/plugins/css/plugins/center/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { youtubeThumbnailUrl } from "@plugins/integrations/plugins/youtube/core";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import { useLive } from "@plugins/network/plugins/live/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  isDeadVideo,
  jukeboxSongs,
  type JukeboxSong,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import type {
  LibraryShapeArtist,
  LibraryShapeTag,
  SavedView,
  SongsWhere,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { usePlayScope } from "./play";
import { SavedViewActions } from "./saved-view-slots";
import { useSongScope, useViewPlaylistQuery } from "./song-scope";

const shuffleIcon = symbol("shuffle");
const randomSongIcon = symbol("casino");
const playIcon = symbol("play-arrow");
const tagIcon = symbol("sell");
const noteIcon = symbol("music-note");

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
}

/** The scope's header: its picture beside its kind, name, counts and actions. */
function ScopeHeader({
  art,
  kind,
  name,
  sub,
  children,
  above,
}: {
  art: ReactNode;
  kind: ReactNode;
  name: string;
  sub: string;
  /** Its buttons (Play, Shuffle, …), in one wrapping line. */
  children: ReactNode;
  above?: ReactNode;
}): ReactNode {
  return (
    <Stack gap="sm">
      {above}
      {/* Too narrow for both, the words go under the picture. */}
      <Cluster gap="xl" align="end">
        {art}
        <Fill className="min-w-60">
          <Stack gap="lg">
            <Stack gap="sm">
              <Stack gap="xs">
                <Text variant="eyebrow" tone="faint">
                  {kind}
                </Text>
                <Text as="h1" variant="display" className="truncate">
                  {name}
                </Text>
              </Stack>
              <Text variant="body" tone="muted">
                {sub}
              </Text>
            </Stack>
            {/* The page's own buttons: not the toolbar's compact ones. */}
            <ControlSizeProvider size="md">
              <Cluster gap="sm">{children}</Cluster>
            </ControlSizeProvider>
          </Stack>
        </Fill>
      </Cluster>
    </Stack>
  );
}

/** Up to four stills in a 16:9 box, as the videos are: a tag's cover. One still fills it; none, a note. */
export function Mosaic({
  covers,
  size = "lg",
}: {
  covers: readonly string[];
  /** `lg`: a header's picture; `fill`: the width of its box (a station card). */
  size?: "lg" | "fill";
}): ReactNode {
  const box = cn(
    size === "lg" ? "w-55" : "w-full",
    "aspect-video rounded-lg bg-muted",
    rigidClass(),
  );
  if (covers.length === 0) {
    return (
      <Center axis="both" className={box}>
        <Icon icon={noteIcon} className="size-5 text-faint-foreground" />
      </Center>
    );
  }
  const still = (id: string) => (
    <img
      key={id}
      src={youtubeThumbnailUrl(id, "mq")}
      alt=""
      className="size-full object-cover"
    />
  );
  return (
    <Clip className={box}>
      {covers.length >= 4 ? (
        <Grid cols={2} gap="2xs" className="size-full">
          {covers.slice(0, 4).map(still)}
        </Grid>
      ) : (
        still(covers[0]!)
      )}
    </Clip>
  );
}

/**
 * The tag's header: its path, its cover, its counts, Shuffle and Random
 * song (one of its songs, queued alone) — no
 * sub-tags (the sidebar lists them). Drawn as its song view's title: its
 * Shuffle, like every header's Play / Shuffle, plays what the view shows
 * (`useViewPlaylistQuery`).
 */
export function TagHeader({
  name,
  path,
  isRoot,
  stats,
}: {
  name: string;
  /** Its ancestors, root first, each a link to its own view. */
  path: readonly { id: string; name: string; link: LinkTarget }[];
  isRoot: boolean;
  /** Absent: the tag holds no song. */
  stats: LibraryShapeTag | undefined;
}): ReactNode {
  const play = usePlayScope();
  const playlistQuery = useViewPlaylistQuery();
  const { link } = useSongScope();
  const songs = stats?.songs ?? 0;
  return (
    <ScopeHeader
      above={
        path.length === 0 ? null : (
          <Cluster gap="sm">
            {path.map((p) => (
              <Text key={p.id} variant="group" tone="faint">
                <button
                  type="button"
                  className="hover:underline"
                  {...activationProps(p.link)}
                >
                  {p.name}
                </button>{" "}
                ›
              </Text>
            ))}
          </Cluster>
        )
      }
      art={<Mosaic covers={stats?.covers ?? []} />}
      kind={
        <Line className="gap-xsm">
          <Icon
            icon={tagIcon}
            className="size-tree-icon text-faint-foreground"
          />{" "}
          {isRoot ? "Genre" : "Tag"}
        </Line>
      }
      name={name}
      sub={`${plural(songs, "song")} · ${plural(stats?.artists ?? 0, "artist")}`}
    >
      <Button
        disabled={songs === 0}
        onClick={() =>
          play({ query: playlistQuery(), name, link, mode: "shuffled" })
        }
      >
        <Icon icon={shuffleIcon} />
        Shuffle
      </Button>
      <Button
        variant="outline"
        disabled={songs === 0}
        onClick={() =>
          play({ query: playlistQuery(), name, link, mode: "one-random" })
        }
      >
        <Icon icon={randomSongIcon} />
        Random song
      </Button>
    </ScopeHeader>
  );
}

/** The artist's header: their picture, counts, Play / Shuffle, and the tags their songs are under. */
export function ArtistHeader({
  name,
  stats,
  tags,
}: {
  name: string;
  /** Absent: the artist has no song left. */
  stats: LibraryShapeArtist | undefined;
  /** The tags their songs carry, each a link to its view. */
  tags: readonly { id: string; name: string; link: LinkTarget }[];
}): ReactNode {
  const play = usePlayScope();
  const playlistQuery = useViewPlaylistQuery();
  const { link } = useSongScope();
  const songs = stats?.songs ?? 0;
  const inbox = stats?.inbox ?? 0;
  const cover = stats?.cover ?? null;
  return (
    <ScopeHeader
      art={
        cover === null ? (
          <Center
            axis="both"
            className={cn("size-55 rounded-full bg-muted", rigidClass())}
          >
            <Icon
              icon={symbol("person")}
              className="size-8 text-muted-foreground"
            />
          </Center>
        ) : (
          <img
            src={youtubeThumbnailUrl(cover, "mq")}
            alt=""
            className={cn("size-55 rounded-full object-cover", rigidClass())}
          />
        )
      }
      kind="Artist"
      name={name}
      sub={
        plural(songs, "song") +
        (inbox > 0 ? ` · ${inbox.toLocaleString()} still in the inbox` : "")
      }
    >
      <Button
        disabled={songs === 0}
        onClick={() => play({ query: playlistQuery(), name, link })}
      >
        <Icon icon={playIcon} />
        Play
      </Button>
      <Button
        variant="outline"
        disabled={songs === 0}
        onClick={() =>
          play({ query: playlistQuery(), name, link, mode: "shuffled" })
        }
      >
        <Icon icon={shuffleIcon} />
        Shuffle
      </Button>
      <ControlSizeProvider size="sm">
        {tags.map((t) => (
          <Button
            key={t.id}
            variant="outline"
            shape="pill"
            {...activationProps(t.link)}
          >
            {t.name}
          </Button>
        ))}
      </ControlSizeProvider>
    </ScopeHeader>
  );
}

/** The songs read for a saved view's cover: enough to find four stills. */
const COVER_SONGS = 12;

/** The stills of the first four of these songs that play: a dead video has
 *  none. */
function coversOf(songs: readonly JukeboxSong[]): string[] {
  return songs
    .flatMap((s) =>
      s.youtubeId === null || isDeadVideo(s.videoStatus) ? [] : [s.youtubeId],
    )
    .slice(0, 4);
}

/**
 * A saved view's header: the stills of its last saved songs, its title and what it holds, Play /
 * Shuffle (on a view that plays), then what `SavedViewActions` contributes.
 */
export function SavedViewHeader({
  view,
  now,
  where,
  songs,
}: {
  view: SavedView;
  now: number;
  where: SongsWhere;
  /** How many songs it holds; undefined while counted. */
  songs: number | undefined;
}): ReactNode {
  const play = usePlayScope();
  const playlistQuery = useViewPlaylistQuery();
  const { link } = useSongScope();
  const newest = useLive(jukeboxSongs, { where, limit: COVER_SONGS });
  const name = view.title(now);
  const counted = songs === undefined ? "…" : plural(songs, "song");
  return (
    <ScopeHeader
      art={
        <Mosaic
          covers={foldResource(newest, {
            // Until known (and where no song has a still): the note.
            loading: () => [],
            error: () => [],
            ready: (rows) => coversOf(rows),
          })}
        />
      }
      kind="View"
      name={name}
      sub={view.note === undefined ? counted : `${counted} · ${view.note}`}
    >
      {view.holds === "playable" ? (
        <>
          <Button
            disabled={songs === 0}
            onClick={() => play({ query: playlistQuery(), name, link })}
          >
            <Icon icon={playIcon} />
            Play
          </Button>
          <Button
            variant="outline"
            disabled={songs === 0}
            onClick={() =>
              play({ query: playlistQuery(), name, link, mode: "shuffled" })
            }
          >
            <Icon icon={shuffleIcon} />
            Shuffle
          </Button>
        </>
      ) : null}
      <SavedViewActions.Render>
        {(item) => <item.component view={view} where={where} songs={songs} />}
      </SavedViewActions.Render>
    </ScopeHeader>
  );
}

/**
 * A page's own title, where the app's top strip stands in for the pane's
 * header (All songs): the name in the page title's type.
 */
export function PageTitle({ name }: { name: string }): ReactNode {
  return (
    <Text as="h1" variant="headline" className="truncate">
      {name}
    </Text>
  );
}

/** An artist or tag a search names, as a pill opening its page. */
export interface SearchNamed {
  key: string;
  name: string;
  songs: number;
  link: LinkTarget;
  lead: ReactNode;
}

/**
 * A search's header (the search pane): "Search" — "in <the page it was
 * narrowed to>" —, the query as its title, how many songs match, the
 * artists and tags it names as pills, and Play all / Shuffle.
 */
export function SearchHeader({
  query,
  within,
  songs,
  named,
}: {
  query: string;
  within: { name: string; link: LinkTarget } | null;
  /** How many songs match; undefined while counted. */
  songs: number | undefined;
  named: readonly SearchNamed[];
}): ReactNode {
  const play = usePlayScope();
  const playlistQuery = useViewPlaylistQuery();
  const { link, name } = useSongScope();
  return (
    <Stack gap="sm">
      <Stack gap="xs">
        <Cluster gap="2xs">
          <Text variant="eyebrow" tone="faint">
            Search
          </Text>
          {within !== null && (
            <>
              <Text variant="eyebrow" tone="faint">
                in
              </Text>
              <Text
                as="button"
                variant="eyebrow"
                tone="subtle"
                {...activationProps(within.link)}
              >
                {within.name}
              </Text>
            </>
          )}
        </Cluster>
        <Text as="h1" variant="display" className="break-words">
          “{query}”
        </Text>
        <Text variant="body" tone="muted">
          {songs === undefined ? "…" : plural(songs, "song")}
        </Text>
      </Stack>
      {named.length > 0 && (
        <ControlSizeProvider size="sm">
          <Cluster gap="xs">
            {named.map((n) => (
              <Button
                key={n.key}
                variant="outline"
                shape="pill"
                {...activationProps(n.link)}
              >
                {n.lead}
                {n.name}
                <Text variant="caption" tone="faint">
                  {n.songs.toLocaleString()}
                </Text>
              </Button>
            ))}
          </Cluster>
        </ControlSizeProvider>
      )}
      {songs !== 0 && (
        <Cluster gap="sm">
          <Button onClick={() => play({ query: playlistQuery(), name, link })}>
            <Icon icon={playIcon} />
            Play all
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              play({ query: playlistQuery(), name, link, mode: "shuffled" })
            }
          >
            <Icon icon={shuffleIcon} />
            Shuffle
          </Button>
        </Cluster>
      )}
    </Stack>
  );
}
