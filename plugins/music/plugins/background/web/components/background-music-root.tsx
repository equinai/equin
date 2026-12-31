import { useEffect, type ReactNode } from "react";
import type { Hook } from "@plugins/framework/plugins/hook-value/core";
import { usePluginScopeId } from "@plugins/framework/plugins/web-sdk/core";
import { useConfig } from "@plugins/config_v2/web";
import { PluginErrorBoundary } from "@plugins/primitives/plugins/error-boundary/web";
import { useReloadHold } from "@plugins/primitives/plugins/dom/plugins/reload-readiness/web";
import { useEventCallback } from "@plugins/primitives/plugins/latest-ref/web";
import { useElectedHost } from "@plugins/primitives/plugins/scope/plugins/host-election/web";
import { backgroundMusicConfig } from "../../shared/config";
import { isSource, type MusicSourceRef } from "../../shared/protocol";
import {
  BackgroundMusic,
  type BackgroundMusicPlayerProps,
  type BackgroundMusicSource,
  type BackgroundMusicTrackSkip,
} from "../slots";
import {
  connectPages,
  dispatch,
  setAcrossApps,
  setLabel,
  setTrackSkip,
  useMusicSnapshot,
} from "../internal/store";
import { gainOf, useVolume } from "../internal/volume";
import { ServiceMediaSession } from "./service-media-session";

/**
 * The service's root host, mounted at the page root and in every plugin scope
 * (`scope: "each"`). Each plays its OWN scope's sources: a source's player
 * reads its app's data through the scope it renders in, so the demo's Jukebox
 * played by the page's root would play the page's queue. What is one per page
 * — the store, and the link to the browser's other pages — is held by the
 * elected root (`useElectedHost`: the page's, else a scope's).
 */
export function BackgroundMusicRoot(): ReactNode {
  const holdsPageLink = useElectedHost("background-music");
  return (
    <>
      {holdsPageLink ? <PageLink /> : null}
      <ScopeMusicRoot />
    </>
  );
}

/** Joins the browser's other pages, once per page. */
function PageLink(): null {
  useEffect(() => connectPages(), []);
  return null;
}

/**
 * One scope's root: follows its across-apps setting, and plays — here, outside
 * every app, so the music outlives the app's views — the current source's
 * player when it is this scope's (and, idle, every source's of the scope while
 * its panel is open). A scope that goes away ends what it played.
 */
function ScopeMusicRoot(): ReactNode {
  const scope = usePluginScopeId();
  const { acrossApps } = useConfig(backgroundMusicConfig);
  useEffect(() => setAcrossApps(scope, acrossApps), [scope, acrossApps]);
  useEffect(() => () => dispatch({ kind: "scope-gone", scope }), [scope]);

  const sources = BackgroundMusic.Source.useContributions();
  const { state, warm: warmScope } = useMusicSnapshot();
  const gain = gainOf(useVolume());
  const current = state.current?.scope === scope ? state.current : null;
  const warm = warmScope !== null && warmScope.scope === scope;
  // The music stops with the page (and needs a gesture to start again).
  useReloadHold(current?.playing ?? false, { label: "Playback" });

  return sources.map((source) => {
    const ref = { scope, sourceId: source.id };
    const isCurrent = isSource(current, ref);
    // Not warmed while another scope plays the same source: a source's engine
    // may be one per page (Isle's), and an idle player would silence it.
    const playsElsewhere = !isCurrent && state.current?.sourceId === source.id;
    if (!isCurrent && (!warm || playsElsewhere)) return null;
    return (
      <PluginErrorBoundary
        key={source.id}
        slot={BackgroundMusic.Source.id}
        label={source._pluginId ?? source.id}
      >
        <SourcePlayer
          source={source}
          playing={isCurrent && (current?.playing ?? false)}
          gain={gain}
        />
        {isCurrent ? <LabelProbe scope={scope} source={source} /> : null}
        {isCurrent && source.useTrackSkip !== undefined ? (
          <TrackSkipProbe
            scope={scope}
            sourceId={source.id}
            useTrackSkip={source.useTrackSkip}
          />
        ) : null}
        {isCurrent && !source.ownsMediaSession ? (
          <ServiceMediaSession
            scope={scope}
            source={source}
            playing={current?.playing ?? false}
          />
        ) : null}
      </PluginErrorBoundary>
    );
  });
}

/**
 * One source's player: its component, or its hook in a component of its own
 * so the hook runs unconditionally.
 */
function SourcePlayer({
  source,
  playing,
  gain,
}: {
  source: BackgroundMusicSource;
  playing: boolean;
  gain: number;
}): ReactNode {
  if (source.Player !== undefined) {
    const Player = source.Player;
    return <Player playing={playing} gain={gain} />;
  }
  return (
    <SourcePlayerHook
      usePlayer={source.usePlayer}
      playing={playing}
      gain={gain}
    />
  );
}

function SourcePlayerHook({
  usePlayer,
  playing,
  gain,
}: {
  usePlayer: Hook<(props: BackgroundMusicPlayerProps) => void>;
  playing: boolean;
  gain: number;
}): ReactNode {
  usePlayer({ playing, gain });
  return null;
}

/** Reads what the current source plays (its title, its page) for this page's button and the other pages'. */
function LabelProbe({
  scope,
  source,
}: {
  scope: string | null;
  source: BackgroundMusicSource;
}): ReactNode {
  const useTitle = source.useTitle;
  const useHref = source.useHref ?? useNoHref;
  const title = useTitle();
  const href = useHref() ?? source.app.basePath;
  useEffect(
    () => setLabel({ scope, sourceId: source.id }, { title, href }),
    [scope, source.id, title, href],
  );
  return null;
}

function useNoHref(): string | undefined {
  return undefined;
}

/** Registers the current source's track skip, so this page's ⏮ / ⏭ and other pages' drive it. */
function TrackSkipProbe({
  scope,
  sourceId,
  useTrackSkip,
}: MusicSourceRef & {
  useTrackSkip: Hook<() => BackgroundMusicTrackSkip>;
}): ReactNode {
  const skip = useTrackSkip();
  const previous = useEventCallback(() => skip.previous());
  const next = useEventCallback(() => skip.next());
  useEffect(() => {
    setTrackSkip({ ref: { scope, sourceId }, skip: { previous, next } });
    return () => setTrackSkip(null);
  }, [scope, sourceId, previous, next]);
  return null;
}
