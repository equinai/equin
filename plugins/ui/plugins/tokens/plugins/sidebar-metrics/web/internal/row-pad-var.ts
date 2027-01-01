import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";

/**
 * `--sidebar-row-pad-x`, this group's token, overridden from script for one
 * sidebar region (a style object on a row or a field). A theme token: declared
 * on the root and inherited, so an override reaches every row below it.
 */
export const sidebarRowPadXVar = defineScriptVar({
  name: "--sidebar-row-pad-x",
  reach: "subtree",
  why: "a theme token every sidebar row below inherits (px-sidebar-row); an override re-pads the rows under it (their start only, under a theme that sets sidebarRowPadEnd)",
});
