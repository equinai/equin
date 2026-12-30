import type { ComponentType } from "react";
import { agentManagerApp } from "@plugins/apps/plugins/agent-manager/plugins/shell/core";
import { appExhibit } from "@plugins/plugin-meta/plugins/exhibits/core";

type SceneName = Exclude<
  keyof typeof import("./internal/activity-panel"),
  "default"
>;

// App exhibits: the panel is a DataView, which reads its view config. The ops
// and the clock are fixed, so each is the same picture every time — the
// prototype's scenes, to compare the panel with it.
const scene = (id: string, label: string, name: SceneName) =>
  appExhibit({
    id: `op-status/${id}`,
    label: `Activity panel: ${label}`,
    home: agentManagerApp,
    // The prototype's column (760 of an 800px stage), and its phone.
    widths: [760, 374],
    load: async (): Promise<{ default: ComponentType }> => ({
      default: (await import("./internal/activity-panel"))[name],
    }),
  });

export default [
  scene("busy", "open, a push next to land among many others", "Busy"),
  scene("sections", "open, a row in every section", "Sections"),
  scene("small", "open, two short runs of its own", "Small"),
  scene("crowded", "open, more than a screen holds", "Crowded"),
  scene("tooltips", "what each kind of row says on hover", "Tooltips"),
  scene("collapsed", "folded, the same moment", "Collapsed"),
  scene("calm", "open, the own push alone", "Calm"),
  scene("calm-collapsed", "folded, the own push landing", "CalmCollapsed"),
  scene("build", "folded, the own build", "OwnBuild"),
  scene("test", "folded, the own test run waiting", "OwnTest"),
  scene("untold", "folded, a push whose phase is not known", "OwnUntold"),
];
