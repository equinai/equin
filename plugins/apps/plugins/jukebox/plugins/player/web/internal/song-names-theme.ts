import { both, defineSubTheme } from "@plugins/ui/plugins/theme-engine/core";
import { typeScaleGroup } from "@plugins/ui/plugins/tokens/plugins/type-scale/core";

/**
 * Song names outside a DataView (the mockup's `.tile .t` and `.qrow .t`): the
 * app's 14px label, medium. The label at rest is a sidebar row's, normal.
 */
export const jukeboxSongNamesTheme = defineSubTheme({
  id: "jukebox-song-names",
  label: "Jukebox song names",
  fragments: [typeScaleGroup.fragment(both({ fontWeightLabel: "500" }))],
});
