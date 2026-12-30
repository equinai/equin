import { useMemo, useState, type ReactNode } from "react";
import {
  Pane,
  PaneChrome,
  defineRoute,
} from "@plugins/primitives/plugins/pane/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  foldResource,
  matchResource,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { Button, cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Scroll } from "@plugins/primitives/plugins/css/plugins/scroll/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import { Clip } from "@plugins/primitives/plugins/css/plugins/clip/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { paintClass } from "@plugins/primitives/plugins/css/plugins/badge/core";
import { Badge } from "@plugins/primitives/plugins/css/plugins/badge/web";
import { Pin } from "@plugins/primitives/plugins/css/plugins/pin/web";
import { Part } from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { coverHoverGroup } from "@plugins/primitives/plugins/data-view/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import {
  IconButton,
  PrimaryActionLook,
} from "@plugins/primitives/plugins/icon-button/web";
import {
  hoverRevealGroup,
  hoverRevealTarget,
} from "@plugins/primitives/plugins/hover-reveal/web";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import type { LinkTarget } from "@plugins/primitives/plugins/link-gesture/core";
import { useOpenPane } from "@plugins/primitives/plugins/pane/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { mulberry32 } from "@plugins/packages/plugins/seeded-random/core";
import { youtubeThumbnailUrl } from "@plugins/integrations/plugins/youtube/core";
import { jukeboxApp } from "@plugins/apps/plugins/jukebox/plugins/shell/core";
import {
  FORGOTTEN_BEFORE_YEAR,
  jukeboxPlaylist,
  jukeboxSongs,
  SAVED_VIEWS,
  type JukeboxArtist,
  type JukeboxTag,
  type LibraryShape,
  type Playlist,
  type SavedViewId,
  type SongsWhere,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import {
  Mosaic,
  savedViewPane,
  useLibraryLinks,
  useLibraryReads,
  usePlayScope,
  useSavedViewFilters,
} from "@plugins/apps/plugins/jukebox/plugins/library/web";
import {
  SongNames,
  useJukeboxPlayer,
} from "@plugins/apps/plugins/jukebox/plugins/player/web";

import { jukeboxHeroTheme } from "../internal/hero-theme";

/** A shelf cover's year: white on a dark wash, over any still. */
const yearPaint = paintClass("bg-black/70 text-white");

/** The songs a shelf shows. */
const SHELF_SIZE = 12;

/** Rediscover plays what was saved before this year. */
const REDISCOVER_BEFORE_YEAR = FORGOTTEN_BEFORE_YEAR + 1;

const shuffleIcon = symbol("shuffle");
const playIcon = symbol("play-arrow");
const rediscoverIcon = symbol("replay");

/** The Jukebox's home: what to listen to now. */
export const listenPane = Pane.define({
  title: "Listen",
  route: defineRoute({ id: "jukebox-home", segment: "" }),
  app: jukeboxApp,
  appIndex: true,
  component: ListenPane,
});

function ListenPane(): ReactNode {
  const reads = useLibraryReads();
  return (
    <PaneChrome pane={listenPane} layout="page">
      {matchResource(reads, {
        loading: () => <Loading variant="rows" count={8} />,
        ready: ({ tags, artists, shape }) => (
          <Stack gap="2xl">
            <Hero tags={tags} artists={artists} shape={shape} />
            <Stations tags={tags} shape={shape} />
            <Shelves />
          </Stack>
        ),
      })}
    </PaneChrome>
  );
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
}

function Hero({
  tags,
  artists,
  shape,
}: {
  tags: JukeboxTag[];
  artists: JukeboxArtist[];
  shape: LibraryShape;
}): ReactNode {
  const play = usePlayScope();
  const openPane = useOpenPane();
  const here = openPane.to(listenPane, {}, { mode: "root" });
  const songs = useLive(jukeboxSongs, { count: true });
  const roots = tags.filter((t) => t.parentId === null).length;
  const rediscoverTo = new Date(
    Date.UTC(REDISCOVER_BEFORE_YEAR, 0, 1),
  ).toISOString();
  return (
    <Theme name={subThemeScope(jukeboxHeroTheme)} surface="none">
      <Part.Card wash="accent" inset="roomy">
        <Cluster gap="xl" align="end">
          <Fill className="min-w-60">
            <Stack gap="xsm">
              <Text variant="eyebrow" tone="muted">
                Your library ·{" "}
                {foldResource(songs, {
                  loading: () => "…",
                  error: () => "songs could not be counted",
                  ready: (n) => plural(n, "song"),
                })}
              </Text>
              <Text as="h1" variant="display">
                What are we listening to?
              </Text>
              <Text variant="body" tone="muted">
                {plural(roots, "genre")} ·{" "}
                {plural(tags.length - roots, "sub-tag")} ·{" "}
                {plural(artists.length, "artist")}
              </Text>
            </Stack>
          </Fill>
          <Cluster gap="smd">
            <Button
              disabled={shape.tags.length === 0 && artists.length === 0}
              onClick={() =>
                play({
                  query: { scope: { kind: "all" } },
                  name: "Everything",
                  link: here,
                  mode: "shuffled",
                })
              }
            >
              <Icon icon={shuffleIcon} />
              Shuffle everything
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                play({
                  query: {
                    scope: { kind: "all" },
                    group: {
                      by: "addedAt",
                      from: new Date(0).toISOString(),
                      to: rediscoverTo,
                    },
                  },
                  name: "Rediscover",
                  link: here,
                  mode: "shuffled",
                })
              }
            >
              <Icon icon={rediscoverIcon} />
              Rediscover
            </Button>
          </Cluster>
        </Cluster>
      </Part.Card>
    </Theme>
  );
}

/** A card per genre (root tag), the largest first: opens it, ▶ on hover shuffles it. */
function Stations({
  tags,
  shape,
}: {
  tags: JukeboxTag[];
  shape: LibraryShape;
}): ReactNode {
  const counts = useMemo(
    () => new Map(shape.tags.map((t) => [t.id as string, t])),
    [shape],
  );
  const roots = tags
    .filter((t) => t.parentId === null && counts.has(t.id))
    .sort(
      (a, b) => (counts.get(b.id)?.songs ?? 0) - (counts.get(a.id)?.songs ?? 0),
    );
  return (
    <Stack gap="md">
      <Text as="h2" variant="heading">
        Stations
      </Text>
      <Grid minCellWidth="10.625rem" gap="lg">
        {roots.map((t) => {
          const stats = counts.get(t.id);
          return (
            <Station
              key={t.id}
              tag={t}
              songs={stats?.songs ?? 0}
              covers={stats?.covers ?? []}
            />
          );
        })}
      </Grid>
    </Stack>
  );
}

function Station({
  tag,
  songs,
  covers,
}: {
  tag: JukeboxTag;
  songs: number;
  covers: readonly string[];
}): ReactNode {
  const { tagLink } = useLibraryLinks();
  const play = usePlayScope();
  return (
    <Part.Card inset="compact">
      <div className={cn("relative", hoverRevealGroup)}>
        <Stack
          as="button"
          gap="sm"
          className="w-full text-left"
          aria-label={tag.name}
          {...activationProps(tagLink(tag.id))}
        >
          <Mosaic covers={covers} size="fill" />
          <Stack gap="2xs">
            <Line>
              <Text variant="label" strong>
                {tag.name}
              </Text>
            </Line>
            <Text variant="caption" tone="faint">
              {plural(songs, "song")}
            </Text>
          </Stack>
        </Stack>
        <Pin to="top-right" offset="xsm" className={hoverRevealTarget}>
          <PrimaryActionLook>
            <IconButton
              icon={playIcon}
              label={`Shuffle ${tag.name}`}
              onClick={() =>
                play({
                  query: { scope: { kind: "tag", tagId: tag.id } },
                  name: tag.name,
                  link: tagLink(tag.id),
                  mode: "shuffled",
                })
              }
            />
          </PrimaryActionLook>
        </Pin>
      </div>
    </Part.Card>
  );
}

/** The saved views' shelves, each under a title that opens the whole view. */
function Shelves(): ReactNode {
  const filters = useSavedViewFilters();
  return matchResource(filters, {
    loading: () => <Loading variant="rows" count={3} />,
    ready: (f) => (
      <Stack gap="2xl">
        <Shelf viewId="month" where={f.month} pick="daily" hideWhenEmpty />
        <Shelf viewId="forgotten" where={f.forgotten} pick="daily" />
        <Shelf viewId="recent" where={f.recent} pick="latest" />
      </Stack>
    ),
  });
}

/** Today's seed: the same pick all day, another tomorrow. */
function daySeed(now: number): number {
  const d = new Date(now);
  return d.getFullYear() * 10_000 + (d.getMonth() + 1) * 100 + d.getDate();
}

/** A seeded shuffle's first `n` (Fisher–Yates on a copy). */
function seededPick<T>(items: readonly T[], seed: number, n: number): T[] {
  const rnd = mulberry32(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out.slice(0, n);
}

function Shelf({
  viewId,
  where,
  pick,
  hideWhenEmpty = false,
}: {
  viewId: SavedViewId;
  where: SongsWhere;
  /** `daily`: a pick that changes each day; `latest`: the view's first songs, in order. */
  pick: "daily" | "latest";
  hideWhenEmpty?: boolean;
}): ReactNode {
  const view = SAVED_VIEWS[viewId];
  const [now] = useState(() => Date.now());
  const openPane = useOpenPane();
  const count = useLive(jukeboxSongs, { count: true, where });
  const playlist = useLive(jukeboxPlaylist, {
    scope: { kind: "view", viewId },
  });
  if (hideWhenEmpty && count.status === "ready" && count.data === 0) {
    return null;
  }
  const title = view.title(now);
  const viewLink = openPane.to(savedViewPane, { viewId }, { mode: "root" });
  return (
    <Stack gap="md">
      <Cluster gap="smd" align="baseline">
        <Cluster
          as="button"
          gap="smd"
          align="baseline"
          className="text-left"
          {...activationProps(viewLink)}
        >
          <Text as="h2" variant="heading">
            {title}
          </Text>
          <Text variant="caption" tone="faint">
            See all{" "}
            {foldResource(count, {
              loading: () => "…",
              error: () => "?",
              ready: (n) => n.toLocaleString(),
            })}{" "}
            ›
          </Text>
        </Cluster>
        {view.note === undefined ? null : (
          <Text variant="group" tone="faint">
            {view.note}
          </Text>
        )}
      </Cluster>
      {matchResource(playlist, {
        loading: () => <Loading variant="cards" count={4} />,
        ready: (p) => (
          <SongNames>
            <ShelfSongs
              songs={
                pick === "daily"
                  ? seededPick(p.songs, daySeed(now), SHELF_SIZE)
                  : p.songs.slice(0, SHELF_SIZE)
              }
              name={title}
              link={viewLink}
            />
          </SongNames>
        ),
      })}
    </Stack>
  );
}

type ShelfSong = Playlist["songs"][number];

function ShelfSongs({
  songs,
  name,
  link,
}: {
  songs: readonly ShelfSong[];
  name: string;
  /** The shelf's whole view: where "Playing from …" leads back to. */
  link: LinkTarget;
}): ReactNode {
  const { playList, nowPlayingSongId } = useJukeboxPlayer();
  if (songs.length === 0) {
    return (
      <Text variant="body" tone="muted">
        Nothing here plays on YouTube yet.
      </Text>
    );
  }
  return (
    <Scroll axis="x">
      <Stack direction="row" gap="lg" align="start">
        {songs.map((s, i) => (
          <div key={s.id} className={cn("w-50", coverHoverGroup, rigidClass())}>
            <Stack gap="sm">
              <Button
                variant="link"
                aspect="inline"
                className="h-auto w-full"
                aria-label={`Play ${s.title}`}
                onClick={() => playList(songs, i, { name, href: link.href() })}
              >
                <Clip className="relative aspect-video w-full rounded-cover bg-cover-fill">
                  <img
                    src={youtubeThumbnailUrl(s.youtubeId, "mq")}
                    alt=""
                    className="size-full object-cover transition-transform group-hover/cover:scale-cover-zoom"
                  />
                  <Pin to="bottom-left" offset="sm" decorative>
                    <Badge colorClass={yearPaint}>{s.yearSaved}</Badge>
                  </Pin>
                </Clip>
              </Button>
              <Stack gap="2xs">
                <Text
                  variant="label"
                  tone={nowPlayingSongId === s.id ? "primary" : "default"}
                  className="line-clamp-2"
                >
                  {s.title}
                </Text>
                <Line>
                  <Text variant="caption" tone="faint">
                    {s.artist ?? "Unknown artist"}
                  </Text>
                </Line>
              </Stack>
            </Stack>
          </div>
        ))}
      </Stack>
    </Scroll>
  );
}
