import { configDir } from "@plugins/config_v2/data-dirs";
import { servedConfigDir } from "@plugins/config_v2/plugins/disk-read/core";
import { MAIN_WORKTREE_NAME } from "@plugins/infra/plugins/namespace/core";
import { resolveAgentOutputDir } from "../../core";

/**
 * The Agent output folder, absolute: where files meant to last go, each in a
 * topic-named subfolder. The main instance's setting, from any backend; throws
 * `AgentOutputFolderError` on a folder agents must not be handed. Does not
 * create it.
 */
export async function agentOutputDir(): Promise<string> {
  return resolveAgentOutputDir(
    await servedConfigDir(configDir.file(MAIN_WORKTREE_NAME)),
  );
}
