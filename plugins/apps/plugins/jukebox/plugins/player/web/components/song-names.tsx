import type { ReactNode } from "react";
import { Theme } from "@plugins/primitives/plugins/css/plugins/theme-boundary/web";
import { subThemeScope } from "@plugins/primitives/plugins/css/plugins/ui-kit/core";
import { jukeboxSongNamesTheme } from "../internal/song-names-theme";

/** A run of songs drawn outside a DataView (a shelf, the queue): each name in
 *  the weight the song lists give theirs. */
export function SongNames({ children }: { children: ReactNode }): ReactNode {
  return (
    <Theme name={subThemeScope(jukeboxSongNamesTheme)} surface="none">
      {children}
    </Theme>
  );
}
