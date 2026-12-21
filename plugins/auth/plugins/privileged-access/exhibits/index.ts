import { appExhibit } from "@plugins/plugin-meta/plugins/exhibits/core";

// An app exhibit: the rows format their times with the user's date settings
// and draw the asking conversation's chip, which only the live app provides.
// Grants live on main only, so this is where the rows are seen on a worktree.
export default [
  appExhibit({
    id: "privileged-access/health-rows",
    label: "Health report: agent permissions (requests waiting, one open)",
    home: "chrome",
    widths: [400],
    load: () => import("./internal/health-rows"),
  }),
  appExhibit({
    id: "privileged-access/grant-card",
    label: "A permission request's card, at each level",
    home: "chrome",
    widths: [720],
    load: () => import("./internal/grant-card"),
  }),
  appExhibit({
    id: "privileged-access/permissions",
    label: "Settings: the declared permissions and the user's raise",
    home: "chrome",
    widths: [900],
    load: () => import("./internal/permissions"),
  }),
];
