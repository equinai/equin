import { useSession } from "@plugins/apps/plugins/sonata/plugins/session/web";
import { scoreEndBeat } from "@plugins/apps/plugins/sonata/plugins/score/core";
import { PlayButton } from "@plugins/media/plugins/play-button/web";
import { rigidClass } from "@plugins/primitives/plugins/css/plugins/rigid/web";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { sonataTransportTheme } from "../internal/transport-theme";

/**
 * Play / pause at the head of the player's transport strip
 * (`SonataPlayer.Transport`). It drives the shared transport's `togglePlay` —
 * the deliberate-play path, with the metronome's count-in lead-in — the same
 * verb as the Space key, so button and keyboard always agree.
 *
 * A pending count-in reads as playing: the button shows Pause and a click
 * cancels the lead-in (`togglePlay` stops it). Nothing to play until a source
 * has loaded a score with span, and a frozen 0% speed cannot play either.
 */
export function TransportPlay() {
  const { isPlaying, countIn, togglePlay, tempoScale, score } = useSession();
  const active = isPlaying || countIn !== null;
  const canPlay = scoreEndBeat(score) > 0 && tempoScale > 0;
  return (
    <Theme
      name={subThemeScope(sonataTransportTheme)}
      surface="none"
      className={rigidClass()}
    >
      <PlayButton
        playing={active}
        ring
        shortcut="space"
        disabled={!active && !canPlay}
        onToggle={togglePlay}
      />
    </Theme>
  );
}
