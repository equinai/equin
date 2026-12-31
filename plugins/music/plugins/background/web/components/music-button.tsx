import { useEffect, useState } from "react";
import { usePluginScopeId } from "@plugins/framework/plugins/web-sdk/core";
import { ControlPanelPopover } from "@plugins/primitives/plugins/css/plugins/control-panel/web";
import { IconButton } from "@plugins/primitives/plugins/icon-button/web";
import { symbol } from "@plugins/ui/plugins/icons/core";
import { nowPlaying } from "../../shared/protocol";
import { labelOf, setWarm, useMusicSnapshot } from "../internal/store";
import { BackgroundMusic } from "../slots";
import { Equalizer } from "./equalizer";
import { MusicPanel } from "./music-panel";

const musicIcon = symbol("music-note");

/**
 * The global action bar's music button: a note while nothing plays, moving
 * bars while music plays (here, or in another browser tab). It opens the
 * background music panel; while the panel is open, every source's player
 * is mounted idle so a click on a source only resumes audio.
 */
export function MusicButton() {
  const scope = usePluginScopeId();
  const [open, setOpen] = useState(false);
  // Only an open panel says so: a second button mounting closed (on a phone,
  // the ⋯ menu's entry joining while the panel is open from More's row as
  // the music starts) must not cool the one that is open.
  useEffect(() => {
    if (!open) return;
    setWarm({ scope });
    return () => setWarm(null);
  }, [open, scope]);
  const { state, labels } = useMusicSnapshot();
  const sources = BackgroundMusic.Source.useContributions();
  const now = nowPlaying(state);
  const playing = now?.playing ?? false;
  const source = now ? sources.find((s) => s.id === now.sourceId) : undefined;
  const title = now ? labelOf(now, labels)?.title : undefined;
  const label =
    playing && source
      ? `${title ?? source.kind} — ${source.app.name}`
      : "Background music";

  return (
    <ControlPanelPopover
      open={open}
      onOpenChange={setOpen}
      align="end"
      side="bottom"
      label="Background music"
      trigger={
        // One IconButton in both states (the bars are a live glyph), so the
        // button keeps its row form wherever its host lists actions as rows.
        <IconButton
          icon={playing ? <Equalizer on /> : musicIcon}
          label={label}
          variant={open ? "secondary" : "ghost"}
        />
      }
    >
      <MusicPanel onLeave={() => setOpen(false)} />
    </ControlPanelPopover>
  );
}
