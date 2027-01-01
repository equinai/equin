import { useMemo, type ReactNode } from "react";
import {
  Pane,
  PaneChrome,
  defineRoute,
  useOpenPane,
} from "@plugins/primitives/plugins/pane/web";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  matchResource,
  useCombinedResources,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import {
  Button,
  cn,
  ControlSizeProvider,
} from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Grid } from "@plugins/primitives/plugins/css/plugins/grid/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { Line } from "@plugins/primitives/plugins/css/plugins/line/web";
import {
  Part,
  type CardActivation,
} from "@plugins/primitives/plugins/css/plugins/surface-parts/web";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { Meter } from "@plugins/primitives/plugins/css/plugins/meter/web";
import { Cluster } from "@plugins/primitives/plugins/css/plugins/cluster/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { activationProps } from "@plugins/primitives/plugins/link-gesture/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { jukeboxApp } from "@plugins/apps/plugins/jukebox/plugins/shell/core";
import {
  EXPLORE_FIRST_YEAR,
  jukeboxExplore,
  type Explore,
  type JukeboxTag,
  type SavedViewId,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import {
  useJukeboxTags,
  useSweepVideos,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/web";
import {
  savedViewPane,
  useLibraryLinks,
  usePlayScope,
} from "@plugins/apps/plugins/jukebox/plugins/library/web";
import { Heatmap as ChartHeatmap } from "@plugins/primitives/plugins/metrics/plugins/chart-kit/web";

import { jukeboxStatTheme } from "../internal/stat-theme";

const checkIcon = symbol("travel-explore");

/** The library seen whole: when each genre was saved, who most, what to tidy. */
export const explorePane = Pane.define({
  title: "Explore",
  route: defineRoute({ id: "jukebox-explore", segment: "explore" }),
  app: jukeboxApp,
  component: ExplorePane,
});

function ExplorePane(): ReactNode {
  const explore = useLive(jukeboxExplore);
  const tags = useJukeboxTags();
  const reads = useCombinedResources({ explore, tags });
  return (
    <PaneChrome pane={explorePane} layout="page">
      {matchResource(reads, {
        loading: () => <Loading variant="rows" count={8} />,
        ready: ({ explore: e, tags: t }) => (
          <Stack gap="2xl">
            <Stack gap="lg">
              <Text as="h1" variant="headline">
                Your taste, mapped
              </Text>
              <Headline explore={e} />
            </Stack>
            <Stack gap="lg">
              <Heatmap explore={e} tags={t} />
              <Grid minCellWidth="22rem" mode="fit" gap="lg">
                <TopArtists explore={e} />
                <Housekeeping explore={e} />
              </Grid>
            </Stack>
          </Stack>
        ),
      })}
    </PaneChrome>
  );
}

/** A year column's name: the first one holds every earlier save ("≤'13"). */
function yearLabel(year: number, short: boolean): string {
  const y = short ? `'${String(year).slice(2)}` : String(year);
  return year === EXPLORE_FIRST_YEAR ? `≤${y}` : y;
}

function StatTile({
  value,
  label,
  activation,
}: {
  value: ReactNode;
  label: ReactNode;
  /** What the number opens; absent, the tile is a number alone. */
  activation?: CardActivation;
}): ReactNode {
  return (
    <Theme name={subThemeScope(jukeboxStatTheme)} surface="none">
      <Part.Card inset="compact" activation={activation}>
        <Stack gap="2xs">
          <Text variant="title" className="tabular-nums">
            {value}
          </Text>
          <Text variant="caption" tone="faint">
            {label}
          </Text>
        </Stack>
      </Part.Card>
    </Theme>
  );
}

function Headline({ explore }: { explore: Explore }): ReactNode {
  const busiest = explore.years.reduce<Explore["years"][number] | null>(
    (best, y) => (best === null || y.count > best.count ? y : best),
    null,
  );
  const playable =
    explore.songs === 0
      ? 0
      : Math.round((100 * explore.playable) / explore.songs);
  return (
    <Grid minCellWidth="9.375rem" mode="fit" gap="md">
      <StatTile value={explore.songs.toLocaleString()} label="songs" />
      <StatTile value={explore.artists.toLocaleString()} label="artists" />
      <StatTile
        value={busiest === null ? "—" : yearLabel(busiest.year, false)}
        label={
          busiest === null
            ? "busiest year"
            : `busiest year · ${busiest.count.toLocaleString()} saves`
        }
      />
      <StatTile value={`${playable}%`} label="playable here (YouTube)" />
    </Grid>
  );
}

function Heatmap({
  explore,
  tags,
}: {
  explore: Explore;
  tags: readonly JukeboxTag[];
}): ReactNode {
  const { tagLink } = useLibraryLinks();
  const play = usePlayScope();
  const here = useOpenPane().to(explorePane, {}, { mode: "root" });
  const names = useMemo(
    () => new Map(tags.map((t) => [t.id as string, t.name])),
    [tags],
  );
  const lastYear = Math.max(
    new Date().getUTCFullYear(),
    ...explore.years.map((y) => y.year),
  );
  const years: number[] = [];
  for (let y = EXPLORE_FIRST_YEAR; y <= lastYear; y++) years.push(y);
  const nameOf = (tagId: string) => names.get(tagId) ?? "Untitled genre";
  return (
    <Stack gap="md">
      <Stack direction="row" gap="sm" align="baseline">
        <Text as="h2" variant="heading">
          When each genre caught you
        </Text>
        <Text variant="group" tone="faint">
          songs saved per year
        </Text>
      </Stack>
      {explore.genres.length === 0 ? (
        <Text variant="body" tone="muted">
          No song is filed under a genre yet.
        </Text>
      ) : (
        <Part.Card>
          <ChartHeatmap
            label="Songs saved per genre and year"
            columns={years.map((year) => ({
              key: String(year),
              label: yearLabel(year, true),
              hint:
                year === EXPLORE_FIRST_YEAR
                  ? `Saved in ${year} or before: the bookmarks were imported on 18 Mar ${year}`
                  : undefined,
            }))}
            rows={explore.genres.map((genre) => ({
              key: genre.tagId,
              genre,
              head: (
                // The names read at the page's caption size; the chart draws
                // its own labels a step smaller.
                <ControlSizeProvider size="sm">
                  <Line
                    as="button"
                    className="w-full text-left hover:underline"
                    {...activationProps(tagLink(genre.tagId))}
                  >
                    <Text variant="caption" tone="muted">
                      {nameOf(genre.tagId)}
                    </Text>
                  </Line>
                </ControlSizeProvider>
              ),
            }))}
            cell={(row, column) => {
              const { genre } = row;
              const year = Number(column.key);
              const name = nameOf(genre.tagId);
              const cell = genre.years.find((y) => y.year === year);
              const count = cell?.count ?? 0;
              const playable = cell?.playable ?? 0;
              const when = yearLabel(year, false);
              const saved = `${name} · ${when} — ${count.toLocaleString()} song${count === 1 ? "" : "s"}`;
              // A cell whose songs are all off YouTube or dead plays
              // nothing: say so, and offer no press.
              const label =
                count === 0 || playable === count
                  ? saved
                  : `${saved}, ${playable.toLocaleString()} play${playable === 1 ? "s" : ""} here`;
              return {
                count,
                label,
                action:
                  playable === 0
                    ? undefined
                    : {
                        label: "shuffle them",
                        run: () =>
                          play({
                            query: {
                              scope: { kind: "tag", tagId: genre.tagId },
                              group: {
                                by: "addedAt",
                                from: new Date(
                                  year === EXPLORE_FIRST_YEAR
                                    ? 0
                                    : Date.UTC(year, 0, 1),
                                ).toISOString(),
                                to: new Date(
                                  Date.UTC(year + 1, 0, 1),
                                ).toISOString(),
                              },
                            },
                            name: `${name} in ${when}`,
                            link: here,
                            mode: "shuffled",
                          }),
                      },
              };
            }}
            legend={{ fewer: "fewer", more: "more" }}
          />
        </Part.Card>
      )}
    </Stack>
  );
}

function TopArtists({ explore }: { explore: Explore }): ReactNode {
  const { artistLink } = useLibraryLinks();
  const most = explore.topArtists[0]?.songs ?? 0;
  return (
    <Part.Card>
      <Stack gap="md">
        <Text as="h2" variant="heading">
          Most-saved artists
        </Text>
        {explore.topArtists.length === 0 ? (
          <Text variant="body" tone="muted">
            No artist yet.
          </Text>
        ) : (
          <Stack gap="xsm">
            {explore.topArtists.map((a) => (
              <Stack
                key={a.id}
                as="button"
                direction="row"
                gap="sm"
                align="center"
                className="group/artist w-full text-left"
                aria-label={`${a.name}, ${a.songs} songs`}
                {...activationProps(artistLink(a.id))}
              >
                <Line className={cn("w-35", rigidClass())}>
                  <Text
                    variant="group"
                    tone="muted"
                    className="group-hover/artist:text-foreground"
                  >
                    {a.name}
                  </Text>
                </Line>
                <Fill>
                  <Meter value={a.songs / most} label={a.name} />
                </Fill>
                <Text
                  variant="count"
                  tone="faint"
                  className={cn("w-9 text-right", rigidClass())}
                >
                  {a.songs}
                </Text>
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>
    </Part.Card>
  );
}

function Housekeeping({ explore }: { explore: Explore }): ReactNode {
  const h = explore.housekeeping;
  const sweep = useSweepVideos();
  return (
    <Part.Card>
      <Stack gap="md">
        <Text as="h2" variant="heading">
          Housekeeping
        </Text>
        <Grid minCellWidth="9.375rem" mode="fit" gap="md">
          <ChoreTile
            viewId="twice"
            count={h.savedTwice}
            label="songs saved twice"
          />
          <ChoreTile
            viewId="elsewhere"
            count={h.notOnYouTube}
            label="not on YouTube"
          />
          <ChoreTile viewId="dead" count={h.deleted} label="broken links" />
        </Grid>
        {h.unchecked === 0 ? (
          <Text variant="caption" tone="faint">
            Every video was checked with YouTube.
          </Text>
        ) : (
          <Cluster gap="sm" align="center">
            <Text variant="caption" tone="faint">
              {h.unchecked.toLocaleString()} video
              {h.unchecked === 1 ? " was" : "s were"} never checked with
              YouTube: more may be deleted.
            </Text>
            <Button variant="outline" onClick={() => sweep.mutateAsync({})}>
              <Icon icon={checkIcon} />
              Check them
            </Button>
          </Cluster>
        )}
      </Stack>
    </Part.Card>
  );
}

/** One chore: its count, opening the list of songs it counts. */
function ChoreTile({
  viewId,
  count,
  label,
}: {
  viewId: SavedViewId;
  count: number;
  label: string;
}): ReactNode {
  const openPane = useOpenPane();
  return (
    <StatTile
      value={count.toLocaleString()}
      label={label}
      // Nothing to tidy: the number alone.
      activation={
        count === 0
          ? undefined
          : {
              label: `${count.toLocaleString()} ${label}`,
              to: openPane.to(savedViewPane, { viewId }, { mode: "root" }),
            }
      }
    />
  );
}
