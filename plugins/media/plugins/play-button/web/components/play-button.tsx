import type { ReactNode } from "react";
import { Halo } from "@plugins/primitives/plugins/css/plugins/halo/web";
import { cn } from "@plugins/primitives/plugins/css/plugins/ui-kit/web";
import {
  IconButton,
  PrimaryActionLook,
} from "@plugins/primitives/plugins/icon-button/web";
import { symbol } from "@plugins/ui/plugins/icons/core";

const playIcon = symbol("play-arrow");
const pauseIcon = symbol("pause");

export interface PlayButtonProps {
  /** The music runs (a count-in included): the button shows Pause. */
  playing: boolean;
  /** Play when it is paused, pause when it plays. */
  onToggle: () => void;
  /** What Play starts, when it is not simply "Play" ("Play recently saved"). */
  playLabel?: string;
  /** The key that does the same, shown in the tooltip (`"space"`). The button
   *  only names it: the player registers it. */
  shortcut?: string;
  /** Nothing to play yet, or the player is not ready. */
  disabled?: boolean;
  /** A ring of the accent around the disc while it plays. Its room is held at
   *  rest too, so the disc never moves when play starts. */
  ring?: boolean;
}

/** The disc answers the pointer by size, its fill being the theme's; with a
 *  ring, both scale as one, so the ring stays on the disc's edge. A touch has
 *  no hover to answer, and a button that does nothing answers nothing. */
const DISC_MOTION =
  "duration-300 hover:scale-105 touch:hover:scale-100 active:scale-95";
const RINGED_MOTION =
  "transition-[scale] duration-300 has-[button:hover]:scale-105 touch:has-[button:hover]:scale-100 has-[button:active]:scale-95";

/**
 * The round Play / Pause of a player's transport. Its paint and size are the
 * theme's (`PrimaryActionLook`), so a player that draws it differently sets
 * tokens — on its app's theme, or on a sub-theme around its transport.
 */
export function PlayButton({
  playing,
  onToggle,
  playLabel = "Play",
  shortcut,
  disabled = false,
  ring = false,
}: PlayButtonProps): ReactNode {
  const button = (
    <PrimaryActionLook>
      <IconButton
        icon={playing ? pauseIcon : playIcon}
        active
        label={playing ? "Pause" : playLabel}
        shortcut={shortcut}
        // Not the button's own `disabled`: that one keeps the focus (for its
        // tooltip) and takes every key but Tab with it, so after a click on
        // Play the player's shortcuts would be dead while it is not ready.
        // Compensates for: ui-kit's disabled Button (task-1798848409-te6djv).
        // Spread, as an undefined one would erase the button's own while an
        // async `onToggle` runs.
        {...(disabled ? { "aria-disabled": true } : {})}
        onClick={disabled ? undefined : onToggle}
        className={cn(
          !ring && !disabled && DISC_MOTION,
          playing && "shadow-cast-primary-action-playing",
        )}
      />
    </PrimaryActionLook>
  );
  if (!ring) return button;
  return (
    <Halo
      spread={6}
      ringClassName={cn(
        "transition-[outline-color] duration-300",
        playing ? "outline-primary/22" : "outline-transparent",
      )}
      className={cn(!disabled && RINGED_MOTION)}
    >
      {button}
    </Halo>
  );
}
