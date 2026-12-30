import { both, defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { densityGroup } from "@plugins/ui/plugins/tokens/plugins/density/core";
import { dataViewGroup } from "@plugins/ui/plugins/tokens/plugins/data-view/core";

/**
 * The Inbox's rows (the mockup's `.inbox-row`): a song to recognise and file,
 * so its still is 96px wide (72 in the library) in 10px of padding; and no
 * rule under the toolbar, 16px over it and 8px under.
 */
export const jukeboxInboxTheme = defineSubTheme({
  id: "jukebox-inbox",
  label: "Jukebox inbox",
  fragments: [
    densityGroup.fragment(
      both({
        coverThumbW: "6rem",
        coverThumbH: "3.375rem",
        padRowX: "0.625rem",
        padRowY: "0.625rem",
      }),
    ),
    dataViewGroup.fragment(
      both({
        toolbarPadTop: "1rem",
        toolbarPadBottom: "0.5rem",
        toolbarRuleBottom: "0px",
      }),
    ),
  ],
});
