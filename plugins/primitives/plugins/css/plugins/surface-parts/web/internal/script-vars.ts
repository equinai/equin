import { defineScriptVar } from "@plugins/primitives/plugins/css/plugins/script-var/web";

/**
 * What is still owed where it is read, for an inline style: what the nearest
 * region says, else (outside every surface) the chrome pad of the theme scope
 * it stands in. The stylesheets spell the same read.
 */
export const PART_OWED_START = "var(--part-owed-start, var(--chrome-pad-x))";
export const PART_OWED_END = "var(--part-owed-end, var(--chrome-pad-x))";

/**
 * The edge protocol's variables a region publishes from script (a style
 * object on its box — a table's grid handing its edge back to its rows).
 * Inherited distances (`parts.css`): every element below reads where its
 * region's edges are.
 */
export const partOutEdgeStartVar = defineScriptVar({
  name: "--part-out-edge-start",
  reach: "subtree",
  why: "the edge protocol: every Full or bleeding block below reads how far out its region's edge is",
});
export const partOutEdgeEndVar = defineScriptVar({
  name: "--part-out-edge-end",
  reach: "subtree",
  why: "the edge protocol: every Full or bleeding block below reads how far out its region's edge is",
});
export const partOwedStartVar = defineScriptVar({
  name: "--part-owed-start",
  reach: "subtree",
  why: "the edge protocol: every band below that follows pays the inset owed",
});
export const partOwedEndVar = defineScriptVar({
  name: "--part-owed-end",
  reach: "subtree",
  why: "the edge protocol: every band below that follows pays the inset owed",
});
