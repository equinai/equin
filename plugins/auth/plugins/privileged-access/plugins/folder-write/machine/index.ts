import { Permissions } from "@plugins/auth/plugins/privileged-access/server";
import { WorkspaceReclaimed } from "@plugins/conversations/plugins/workspace/server";
import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { dropRecordsOf } from "@plugins/infra/plugins/launcher/plugins/granted-folders/machine";
import { removeAlwaysFolder } from "../core";
import { folderWrite } from "./internal/permission";
import {
  alwaysFoldersServed,
  handleRemoveAlwaysFolder,
} from "./internal/served";

export default {
  description:
    "The folder.write permission: an agent asks to write in a folder outside its write list, and the user answers Deny, Allow (that agent, for up to 12 h) or Always allow (every agent, from its next start on). Approved by a click; ~ itself, ~/.ssh, ~/Library and ~/.claude take Touch ID and are never allowed for good. An answer is a line of launcher/granted-folders' record, which every agent start adds to the one write list the Bash sandbox and the Write/Edit guard read; the turn telling the agent restarts it. Serves the always-allowed folders (privileged-access.always-folders) and POST …/always-folders/remove, which only the user's own browser may call; a deleted worktree's record goes with it.",
  contributions: [
    ...alwaysFoldersServed.declare,
    Permissions.Permission(folderWrite),
    WorkspaceReclaimed({
      id: "folder-write.records",
      onReclaimed: dropRecordsOf,
    }),
  ],
  httpRoutes: {
    [removeAlwaysFolder.route]: handleRemoveAlwaysFolder,
  },
} satisfies MachinePluginDefinition;
