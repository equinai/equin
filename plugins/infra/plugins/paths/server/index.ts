export {
  repoConfigDir,
  PLUGINS_DIR,
  WEB_CORE_RELATIVE,
  SERVER_CORE_RELATIVE,
  webDistDir,
  backupsDir,
  worktreesDir,
  worktreeDataDir,
  worktreeArtifacts,
  RUN_TRANSCRIPT_SUFFIX,
  RUN_TERMINAL_SUFFIX,
  CLAUDE_DIR,
  CLAUDE_PROJECTS_DIR,
  CLAUDE_SESSIONS_DIR,
  claudeProjectDirName,
  claudeTranscriptPath,
  isRelease,
  isHostSingleton,
  releaseIdentity,
  releaseIdentityEnv,
  checkoutWorktreeName,
} from "../core/internal/paths";
export type { ReleaseIdentity } from "../core/internal/paths";

// The declared-directory registry for the data root, re-exported from the
// server barrel exactly as the core barrel exports it — same module, so a
// declaration made through either specifier lands in the one registry. Server
// plugins are the bulk of the writers under the root, and a server file that
// had to reach into `…/paths/core` for `defineDataDir` while taking every other
// path from `…/paths/server` is the friction that keeps people joining the root
// by hand. There is no `EQUIN_DIR` above any more: `dataRoot()` is the
// only spelling of the root, and `paths:data-root-not-joined` fails on joining
// it or on re-reading its environment variable.
export {
  DATA_DIR_KINDS,
  dataRoot,
  defineAppDataDir,
  defineDataDir,
  getDataDirs,
  relativeToDataRoot,
} from "../core/internal/data-dir";
export type {
  AppIdentity,
  CacheSweep,
  DataDir,
  DataDirArea,
  DataDirInput,
  DataDirKind,
  DataDirRef,
  DataDirSpec,
  InProgressEntries,
  MovedFrom,
  ReclaimPolicy,
} from "../core/internal/data-dir";

export {
  GETCONF,
  GIT,
  LSAPPINFO,
  MACOS_LOG,
  LSOF,
  MACOS_TRASH,
  SYSTEM_ZIP,
  MKFIFO,
  NOTIFYUTIL,
  PGREP,
  PS,
  SAMPLE,
  SYSCTL,
  SANDBOX_EXEC,
} from "./internal/bins";

export {
  listWorktreeDirsSync,
  listWorktreeDirsAsync,
} from "../core/internal/worktree-dirs";

// The checkout half of a namespace, and the namespace that mints from it.
// Answering the first means asking git which root owns `.git`, not comparing a
// basename to a literal — which is why it is a function and not an expression.
// It lives in `core` now, where the CLI and an e2e script can reach it (neither
// may import a `server` barrel from every runtime they run in), and is
// re-exported here so the server-side callers that take every other path from
// this barrel keep one import.
export {
  actAsCheckoutNamespace,
  checkoutRef,
  checkoutNamespace,
} from "../core/internal/checkout-ref";

export {
  pruneWorktreeBuildArtifactsSync,
  pruneWorktreeCheckArtifactsSync,
  pruneWorktreeRunArtifacts,
  pruneWorktreeRunArtifactsSync,
  BUILD_ARTIFACTS_RETENTION,
  CHECK_ARTIFACTS_RETENTION,
  RUN_ARTIFACTS_RETENTION,
} from "../core/internal/prune-artifacts";

// A namespace's removal records the directories only it may have declared
// (`removeWorktreeSpec`: read before its manifest goes, record after); main's
// boot settles them — quarantined into `deprecated/` after a week unowned — so
// a branch that never merged, or a directory main retired, does not become an
// hourly `paths:no-undeclared-data-dirs` report once its last owner is reaped.
export {
  readSoleDeclarations,
  recordOrphanedDataDirs,
} from "./internal/orphaned-dirs";
export type { SoleDeclarations } from "../core/internal/data-dirs-manifest";

import type { ServerPluginDefinition } from "@plugins/framework/plugins/server-core/core";
import { publishDataDirsManifest } from "./internal/publish-data-dirs";
import {
  describeOrphanSettlements,
  settleOrphanedDataDirs,
} from "./internal/orphaned-dirs";

export { publishDataDirsManifest } from "./internal/publish-data-dirs";
// Every data dir this checkout declares, each owner's declaration loaded.
export { loadDeclaredDataDirs } from "./internal/declared-data-dirs";

export default {
  description:
    "Canonical machine paths, plus the boot-time publication of this namespace's declared data-dir set so an audit running in another checkout can tell one of this branch's directories from an orphan.",
  onReady: async () => {
    await publishDataDirsManifest();
    // After publishing: main's manifest is current, and the settlement
    // judges each tombstone by main's own registry anyway.
    // Only a move is said: it is the one outcome a person may come looking
    // for (stderr, like a declared move's split copy; a log channel here
    // would be an import cycle — log-channels' files sit under this plugin).
    const settled = await settleOrphanedDataDirs();
    if (settled === "not-the-mover") return;
    const moved = settled.filter((s) => s.outcome === "quarantined");
    if (moved.length > 0)
      console.warn(
        `[paths] orphaned data dirs: ${describeOrphanSettlements(moved)}`,
      );
  },
} satisfies ServerPluginDefinition;
