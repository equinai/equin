import type { MachinePluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { IgnoreFiles } from "../server";
import { ignoreFilesOnDisk } from "./internal/ignore-files";

export default {
  description:
    "Reads git's ignore files (the repo's info/exclude and the user's global one) from the computer's disk, so index-refresh can tell whether git would still use an index's untracked cache.",
  contributions: [IgnoreFiles.provide(ignoreFilesOnDisk)],
} satisfies MachinePluginDefinition;
