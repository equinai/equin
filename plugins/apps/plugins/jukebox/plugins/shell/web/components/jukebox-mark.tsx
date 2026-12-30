import { symbol } from "@plugins/ui/plugins/icons/core";
import { Icon } from "@plugins/ui/plugins/icons/web";

const noteIcon = symbol("music-note");

/** The app's brand mark (`Apps.App`'s `mark`): a note, on the theme's accent tile. */
export function JukeboxMark({ className }: { className?: string }) {
  return <Icon icon={noteIcon} className={className} />;
}
