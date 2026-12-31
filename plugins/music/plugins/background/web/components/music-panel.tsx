import { usePluginScopeId } from "@plugins/framework/plugins/web-sdk/core";
import { useConfigResult, useSetConfig } from "@plugins/config_v2/web";
import { useAppLinkProps } from "@plugins/apps-core/plugins/tabs/web";
import { AppIconTile } from "@plugins/apps-core/plugins/app-icon/web";
import { appIcon } from "@plugins/apps-core/plugins/app-icon/core";
import { ControlPanel } from "@plugins/primitives/plugins/css/plugins/control-panel/web";
import { Row } from "@plugins/primitives/plugins/css/plugins/row/web";
import {
  hoverRevealGroup,
  hoverRevealTarget,
} from "@plugins/primitives/plugins/hover-reveal/web";
import { Fill } from "@plugins/primitives/plugins/css/plugins/fill/web";
import { Slider } from "@plugins/primitives/plugins/css/plugins/slider/web";
import { Stack } from "@plugins/primitives/plugins/css/plugins/spacing/web";
import { Text } from "@plugins/primitives/plugins/css/plugins/text/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { Loading } from "@plugins/primitives/plugins/loading/web";
import { foldResource } from "@plugins/network/plugins/live/plugins/live-state/web";
import { Icon } from "@plugins/ui/plugins/icons/web";
import { withActiveRoutePrefix } from "@plugins/primitives/plugins/pane/plugins/route-prefix/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { backgroundMusicConfig } from "../../shared/config";
import { isSource, nowPlaying, type NowPlaying } from "../../shared/protocol";
import { BackgroundMusic, type BackgroundMusicSource } from "../slots";
import {
  command,
  dispatch,
  labelOf,
  skipTrack,
  useMusicSnapshot,
} from "../internal/store";
import { setVolume, useVolume } from "../internal/volume";
import { Equalizer } from "./equalizer";

const playIcon = symbol("play-arrow");
const pauseIcon = symbol("pause");
const stopIcon = symbol("stop");
const previousIcon = symbol("skip-previous");
const nextIcon = symbol("skip-next");
const openIcon = symbol("chevron-right");
const volumeOffIcon = symbol("volume-off");
const volumeDownIcon = symbol("volume-down");
const volumeUpIcon = symbol("volume-up");

function tileOf(source: BackgroundMusicSource) {
  return appIcon(source.app.icon, { color: source.app.iconColor });
}

/** Pause / stop what plays — on this page, or on the page playing it. */
function control(now: NowPlaying, cmd: "pause" | "stop") {
  if (now.where === "here") dispatch({ kind: cmd });
  else command(now.pageId, cmd);
}

/**
 * Play what is paused — on this page, the one the user pressed Play in. Music
 * another tab holds paused moves here (as the source's own "Play here" does:
 * the Jukebox picks up where that tab is), unless this page cannot play it (a
 * source with no music here — a Sonata song only that tab adopted, or music of another scope: the demo's
 * Jukebox): then that tab resumes it.
 */
function resume(now: NowPlaying, playableHere: boolean, scope: string | null) {
  if (now.where === "here") dispatch({ kind: "resume" });
  else if (playableHere && now.scope === scope)
    dispatch({ kind: "play", scope, sourceId: now.sourceId });
  else command(now.pageId, "resume");
}

/** Skip to the track before or the next one — on this page, or on the page playing it. */
function skip(now: NowPlaying, direction: "previous" | "next") {
  if (now.where === "here") skipTrack(direction);
  else command(now.pageId, direction);
}

/**
 * The music button's panel: what plays (with its app, play / pause, the
 * volume and stop), the music each app offers, and whether music keeps playing
 * across apps.
 */
export function MusicPanel({ onLeave }: { onLeave: () => void }) {
  const scope = usePluginScopeId();
  const { state, labels } = useMusicSnapshot();
  const sources = BackgroundMusic.Source.useContributions();
  const now = nowPlaying(state);
  const source = now ? sources.find((s) => s.id === now.sourceId) : undefined;
  const label = now ? labelOf(now, labels) : undefined;

  return (
    <ControlPanel aria-label="Background music">
      <ControlPanel.Section label="Now playing">
        {now && source ? (
          <NowPlayingCard
            key={source.id}
            now={now}
            source={source}
            title={label?.title ?? ""}
            href={label?.href || source.app.basePath}
            onLeave={onLeave}
          />
        ) : (
          <ControlPanel.Empty>Nothing playing</ControlPanel.Empty>
        )}
      </ControlPanel.Section>
      {sources.length > 0 ? (
        <ControlPanel.Section label="From your apps">
          {sources.map((s) => (
            <SourceRow
              key={s.id}
              source={s}
              playing={
                isSource(state.current, { scope, sourceId: s.id }) &&
                (state.current?.playing ?? false)
              }
            />
          ))}
        </ControlPanel.Section>
      ) : null}
      <ControlPanel.Section>
        <AcrossAppsRow />
      </ControlPanel.Section>
    </ControlPanel>
  );
}

function NowPlayingCard({
  now,
  source,
  title,
  href,
  onLeave,
}: {
  now: NowPlaying;
  source: BackgroundMusicSource;
  title: string;
  /** The page of what plays (a song's), the tile's and the title's link. */
  href: string;
  onLeave: () => void;
}) {
  const scope = usePluginScopeId();
  const appLinkProps = useAppLinkProps();
  const volume = useVolume();
  // Keyed by source at the call site, so this hook stays one per mount.
  const useAvailable = source.useAvailable ?? useAlwaysAvailable;
  const playableHere = useAvailable();
  const skips =
    now.where === "here" ? source.useTrackSkip !== undefined : now.skips;
  const pageLink = appLinkProps(href);
  return (
    <Stack gap="sm">
      {/* One link row for the whole header — tile, title and caption: the
          row's own hover fill and a revealed arrow say it opens, instead of an
          underline on the title alone. Row with href is a real <a href>, so it
          gets the hand cursor and the browser's own link gestures. */}
      <Row
        {...pageLink}
        href={withActiveRoutePrefix(href)}
        onClick={(e) => {
          pageLink.onClick(e);
          onLeave();
        }}
        title={`Open in ${source.app.name}`}
        className={hoverRevealGroup}
      >
        <Stack direction="row" gap="md" align="center">
          <AppIconTile
            icon={tileOf(source)}
            appId={source.app.id}
            className="size-12"
          />
          <Fill>
            <Stack gap="none">
              <Text variant="label" tone="strong" className="line-clamp-2">
                {title}
              </Text>
              <Text variant="caption" tone="muted">
                {source.kind} · {source.app.name}
                {now.where === "remote" ? " · in another tab" : null}
              </Text>
            </Stack>
          </Fill>
          <Icon
            icon={openIcon}
            className={`text-muted-foreground ${hoverRevealTarget}`}
          />
        </Stack>
      </Row>
      <Stack direction="row" gap="xs" align="center">
        {skips ? (
          <IconButton
            icon={previousIcon}
            label="Previous"
            onClick={() => skip(now, "previous")}
          />
        ) : null}
        <IconButton
          icon={now.playing ? pauseIcon : playIcon}
          label={now.playing ? "Pause" : "Play"}
          onClick={() =>
            now.playing
              ? control(now, "pause")
              : resume(now, playableHere, scope)
          }
        />
        {skips ? (
          <IconButton
            icon={nextIcon}
            label="Next"
            onClick={() => skip(now, "next")}
          />
        ) : null}
        {source.ownVolume ? (
          <Fill />
        ) : (
          <>
            <Icon
              icon={
                volume === 0
                  ? volumeOffIcon
                  : volume < 0.5
                    ? volumeDownIcon
                    : volumeUpIcon
              }
            />
            <Fill>
              <Slider
                value={volume}
                min={0}
                max={1}
                step={0.01}
                onValueChange={setVolume}
                aria-label="Volume"
              />
            </Fill>
          </>
        )}
        <IconButton
          icon={stopIcon}
          label="Stop"
          onClick={() => control(now, "stop")}
        />
      </Stack>
    </Stack>
  );
}

/** One app's music: click to play it here (taking over), or to pause it. */
function SourceRow({
  source,
  playing,
}: {
  source: BackgroundMusicSource;
  playing: boolean;
}) {
  const useAvailable = source.useAvailable ?? useAlwaysAvailable;
  return useAvailable() ? (
    <AvailableSourceRow source={source} playing={playing} />
  ) : null;
}

function useAlwaysAvailable(): boolean {
  return true;
}

function AvailableSourceRow({
  source,
  playing,
}: {
  source: BackgroundMusicSource;
  playing: boolean;
}) {
  const scope = usePluginScopeId();
  const useTitle = source.useTitle;
  const title = useTitle();
  return (
    <ControlPanel.Row
      icon={
        <AppIconTile
          icon={tileOf(source)}
          appId={source.app.id}
          className="size-5"
        />
      }
      hint={`${source.app.name} · ${source.kind}`}
      trailing={playing ? <Equalizer on /> : source.app.name}
      onSelect={() =>
        dispatch(
          playing
            ? { kind: "pause" }
            : { kind: "play", scope, sourceId: source.id },
        )
      }
    >
      {title}
    </ControlPanel.Row>
  );
}

function AcrossAppsRow() {
  const config = useConfigResult(backgroundMusicConfig);
  const setConfig = useSetConfig(backgroundMusicConfig);
  return foldResource(config, {
    loading: () => <Loading variant="text" />,
    error: (error) => {
      throw error;
    },
    ready: ({ acrossApps }) => (
      <ControlPanel.Row
        select="switch"
        checked={acrossApps}
        hint="Off, leaving the app stops its music. Clicking between windows on the desktop never does."
        onSelect={() => setConfig("acrossApps", !acrossApps)}
      >
        Keep playing across apps
      </ControlPanel.Row>
    ),
  });
}
