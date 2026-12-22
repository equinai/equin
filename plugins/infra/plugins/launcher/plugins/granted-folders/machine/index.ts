import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";

export {
  allowAlways,
  alwaysFolders,
  alwaysFoldersInForce,
  closeFolderWindow,
  folderGrantsPlaces,
  foldersClosedOn,
  FolderUnreachable,
  realFolder,
  stillThatFolder,
  dropRecordsOf,
  FolderGrantsUnreadable,
  grantedFoldersOf,
  joinAlways,
  openFolderWindow,
  removeAlways,
} from "./internal/store";

export default {
  description:
    "The folders the user let agents write in outside their own, kept in a file no agent may write (one per instance, under agent-write-places' folderGrantsDir): always-allowed folders and one agent's time-limited ones. grantedFoldersOf(conversation) is what a launch adds to its write list; allowAlways / removeAlways / openFolderWindow / closeFolderWindow change this instance's record, for the folder.write permission alone.",
} satisfies MachinePluginDefinition;
