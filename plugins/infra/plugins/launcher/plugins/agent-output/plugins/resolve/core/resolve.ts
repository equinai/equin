import { asPath, asPluginId } from "@plugins/framework/plugins/plugin-id/core";
import {
  readEffectiveConfigFromDisk,
  readEffectiveConfigFromDiskSync,
} from "@plugins/config_v2/plugins/disk-read/core";
import type { AppPath } from "@plugins/infra/plugins/host-fs/plugins/user-path/core";
import {
  dataRoot,
  mainWorkingTree,
  mainWorkingTreeSync,
} from "@plugins/infra/plugins/paths/core";
import { HOME_DIR } from "@plugins/infra/plugins/paths/plugins/data-root-layout/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import {
  agentOutputConfig,
  checkedAgentOutputFolder,
} from "@plugins/infra/plugins/launcher/plugins/agent-output/core";

// The config's owning plugin — where its jsonc files live under `config/` and
// in a namespace's user config dir.
const HIERARCHY_PATH = asPath(asPluginId("infra.launcher.agent-output"));

function diskRead(mainUserConfigDir: AppPath) {
  return {
    root: REPO_ROOT,
    userConfigDir: mainUserConfigDir,
    hierarchyPath: HIERARCHY_PATH,
  };
}

/**
 * What the folder may neither hold nor sit in: this checkout, the
 * repository's main checkout (every agent worktree sits inside it) and the
 * data root (main's slots sit inside it).
 */
function checked(folder: string, mainTree: AppPath | null): string {
  return checkedAgentOutputFolder(folder, {
    home: HOME_DIR,
    closed: [
      { path: REPO_ROOT, what: "the checkout" },
      ...(mainTree === null ? [] : [{ path: mainTree, what: "the checkout" }]),
      { path: dataRoot(), what: "the data root" },
    ],
  });
}

/**
 * The Agent output folder, absolute: the MAIN instance's setting, read off
 * disk (no config runtime needed), checked ({@link checkedAgentOutputFolder}).
 *
 * `mainUserConfigDir` is main's served user config layer
 * (`servedConfigDir(configDir.file(MAIN_WORKTREE_NAME))`). Main's, from every
 * checkout: the folder is one for the whole machine, and a worktree's own
 * config layer — forked from main's when the worktree was made — would hand
 * its agents a stale value, or the default.
 *
 * Reached through `agent-output`'s `machine` and `e2e` barrels
 * (`agentOutputDir` / `agentOutputDirSync`), which are where a data-dir
 * declaration can be named; this takes the directory so `core/` names none. A
 * plugin of its own because it reads the disk: `agent-output/core` holds the
 * setting the browser registers, and must stay loadable there.
 *
 * Does not create the folder.
 */
export async function resolveAgentOutputDir(
  mainUserConfigDir: AppPath,
): Promise<string> {
  const [{ folder }, mainTree] = await Promise.all([
    readEffectiveConfigFromDisk(agentOutputConfig, diskRead(mainUserConfigDir)),
    mainWorkingTree(REPO_ROOT),
  ]);
  return checked(folder, mainTree);
}

/** {@link resolveAgentOutputDir}, holding the thread: for a script or a CLI step. */
export function resolveAgentOutputDirSync(mainUserConfigDir: AppPath): string {
  const { folder } = readEffectiveConfigFromDiskSync(
    agentOutputConfig,
    diskRead(mainUserConfigDir),
  );
  return checked(folder, mainWorkingTreeSync(REPO_ROOT));
}
