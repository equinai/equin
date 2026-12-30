import { useMemo, useState, type ReactNode } from "react";
import {
  Pane,
  PaneChrome,
  defineRoute,
  useOpenPane,
} from "@plugins/primitives/plugins/pane/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import type { CountSource } from "@plugins/primitives/plugins/app-shell/plugins/nav-count/web";
import type { Counts } from "@plugins/primitives/plugins/app-shell/plugins/nav-count/core";
import { useLive } from "@plugins/network/plugins/live/web";
import {
  combineResources,
  foldResource,
  mapResource,
  ResourceView,
  type ResourceResult,
} from "@plugins/network/plugins/live/plugins/live-state/web";
import { jukeboxApp } from "@plugins/apps/plugins/jukebox/plugins/shell/core";
import {
  isSavedViewId,
  jukeboxLibraryShape,
  jukeboxSongs,
  savedViewFilter,
  SAVED_VIEWS,
  type SavedViewContext,
  type SavedViewId,
  type SongsWhere,
} from "@plugins/apps/plugins/jukebox/plugins/library-core/core";
import { SavedViewHeader } from "./headers";
import { useLibraryLinks } from "./panes";
import { SongView } from "./song-view";
import type { SongScope } from "./song-scope";

/**
 * What every saved view's filter reads: the clock — read once per mount, so
 * a view does not change under the reader while it is open — and the
 * library's shape (where "Recently saved" starts). Loading until the shape is.
 */
export function useSavedViewContext(): ResourceResult<SavedViewContext> {
  const [now] = useState(() => Date.now());
  const shape = useLive(jukeboxLibraryShape);
  return useMemo(
    () => mapResource(shape, (s) => ({ now, recentSince: s.recentSince })),
    [shape, now],
  );
}

/** Each saved view's filter, once its context is known. */
export function useSavedViewFilters(): ResourceResult<
  Record<SavedViewId, SongsWhere>
> {
  const context = useSavedViewContext();
  return useMemo(
    () =>
      mapResource(context, (ctx) => ({
        month: savedViewFilter("month", ctx),
        forgotten: savedViewFilter("forgotten", ctx),
        recent: savedViewFilter("recent", ctx),
        elsewhere: savedViewFilter("elsewhere", ctx),
        dead: savedViewFilter("dead", ctx),
        twice: savedViewFilter("twice", ctx),
        most: savedViewFilter("most", ctx),
        stale: savedViewFilter("stale", ctx),
        never: savedViewFilter("never", ctx),
      })),
    [context],
  );
}

/** One saved view's songs, as a whole song view. */
export const savedViewPane = Pane.define({
  route: defineRoute({ id: "jukebox-view", segment: "view/:viewId" }),
  app: jukeboxApp,
  title: { useText: useSavedViewTitle, fallback: "View" },
  useResolve: useResolveSavedView,
  component: SavedViewBody,
});

function useResolveSavedView({ viewId }: { viewId: string }) {
  // A closed list: known at once, never loading.
  return isSavedViewId(viewId)
    ? ({ status: "found" } as const)
    : ({ status: "missing" } as const);
}

function useSavedViewTitle({ viewId }: { viewId: string }): string | undefined {
  return isSavedViewId(viewId) ? SAVED_VIEWS[viewId].short : undefined;
}

function SavedViewBody(): ReactNode {
  const { viewId } = savedViewPane.useParams();
  const context = useSavedViewContext();
  // The pane's guard (useResolveSavedView) answered absence.
  if (!isSavedViewId(viewId)) {
    throw new Error(`SavedViewBody: no saved view ${viewId}`);
  }
  return (
    <PaneChrome pane={savedViewPane} layout="page">
      <ResourceView
        resource={context}
        fallback={<Loading variant="rows" count={6} />}
      >
        {(ctx) => <SavedViewSongs key={viewId} viewId={viewId} ctx={ctx} />}
      </ResourceView>
    </PaneChrome>
  );
}

function SavedViewSongs({
  viewId,
  ctx,
}: {
  viewId: SavedViewId;
  ctx: SavedViewContext;
}): ReactNode {
  const { artistLink } = useLibraryLinks();
  const openPane = useOpenPane();
  const view = SAVED_VIEWS[viewId];
  const where = useMemo(() => savedViewFilter(viewId, ctx), [viewId, ctx]);
  const count = useLive(jukeboxSongs, { count: true, where });
  const songScope = useMemo<SongScope>(
    () => ({
      scope: { kind: "view", viewId },
      name: view.title(ctx.now),
      link: openPane.to(savedViewPane, { viewId }, { mode: "root" }),
      artistLink,
    }),
    [viewId, view, ctx.now, openPane, artistLink],
  );
  return (
    <SongView
      songScope={songScope}
      filter={{ kind: "view", viewId, where }}
      header={
        <SavedViewHeader
          view={view}
          now={ctx.now}
          where={where}
          songs={foldResource(count, {
            loading: () => undefined,
            error: () => undefined,
            ready: (n) => n,
          })}
        />
      }
    />
  );
}

/** A sidebar entry's count: how many songs the view holds, once counted. */
export function savedViewCount(viewId: SavedViewId): CountSource {
  return function useSavedViewCount(): ResourceResult<Counts> {
    const filters = useSavedViewFilters();
    const where = filters.status === "ready" ? filters.data[viewId] : null;
    const count = useLive(
      where === null ? null : jukeboxSongs,
      where === null ? null : { count: true, where },
    );
    // Both reads at once: the count is only asked once the filters are known.
    return mapResource(
      combineResources({ filters, count }),
      (both): Counts => both.count,
    );
  };
}
