import {
  asPluginId,
  type PluginId,
} from "@plugins/framework/plugins/plugin-id/core";

/**
 * What a marker armed from a filed task's Auto-start control says in
 * `armedFrom`, and so what the conversation it launches says in
 * `launchedFrom`. Taken as a person's: an agent arms through
 * `add_task` / `edit_task` / `adopt_task`, which name their own plugin, and its
 * browser may not write on main. Provenance, not a security boundary.
 */
export const AUTO_START_CONTROL: PluginId = asPluginId(
  "tasks.auto-start.launch-option",
);

/**
 * Whether a person chose the model on the filed task itself, over whatever it
 * was filed with. An agent told only the model reads such a launch as a fault
 * and reverses the person's pick (task-1797876698-ffhu8e, 2026-12-21).
 */
export function pickedByPerson(armedFrom: string): boolean {
  return armedFrom === AUTO_START_CONTROL;
}
