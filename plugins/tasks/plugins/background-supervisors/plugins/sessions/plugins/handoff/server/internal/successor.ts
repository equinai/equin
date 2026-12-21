import {
  isSessionRoot,
  supervisorOfTask,
  getBackgroundSupervisor,
} from "@plugins/tasks/plugins/background-supervisors/server";
import { openRoleSession } from "@plugins/tasks/plugins/background-supervisors/plugins/sessions/server";
import { Handoff } from "@plugins/tasks/plugins/orchestration/plugins/handoff/server";

/**
 * A background supervisor's session hands off to the role's NEXT session — a new
 * root task the role owns, with the role's prompt and its one-live-session
 * rule — rather than to the default continuation: `openRoleSession` takes
 * the pending note, as any launch of the role does.
 */
export const roleSessionSuccessor = Handoff.Successor({
  id: "background-supervisor",
  async claim(fromTaskId) {
    if (!(await isSessionRoot(fromTaskId))) return null;
    const roleId = await supervisorOfTask(fromTaskId);
    if (roleId === null)
      throw new Error(
        `Task ${fromTaskId} states the background-supervisor mandate but no background supervisor owns it (tasks_ext_supervisor).`,
      );
    return {
      async open() {
        const role = await getBackgroundSupervisor(roleId);
        if (!role) throw new Error(`No background supervisor "${roleId}".`);
        await openRoleSession(role, null);
      },
    };
  },
});
