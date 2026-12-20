import { configDir } from "@plugins/config_v2/data-dirs";
import { servedConfigDirSync } from "@plugins/config_v2/plugins/disk-read/core";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import { resolveAgentOutputDirSync } from "../core";

/**
 * The Agent output folder, absolute: where a script's files meant to last go,
 * each in a topic-named subfolder. The main instance's setting, from any
 * checkout, whoever runs the script (an agent or a person's terminal); throws
 * `AgentOutputFolderError` on a folder agents must not be handed. Does not
 * create it.
 */
export function agentOutputDirSync(): string {
  return resolveAgentOutputDirSync(
    servedConfigDirSync(configDir.file(MAIN_WORKTREE_NAME)),
  );
}
