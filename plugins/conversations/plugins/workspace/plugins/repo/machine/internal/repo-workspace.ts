import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { exists } from "@plugins/packages/plugins/timed-fs/core";
import { servedGatewayPort } from "@plugins/infra/plugins/launcher/plugins/gateway-port/core";
import { endpointPath } from "@plugins/infra/plugins/endpoints/server";
import { mcpRequest } from "@plugins/infra/plugins/mcp/core";
import { namespaceUrl } from "@plugins/infra/plugins/namespace/core";
import { runtimeNamespace } from "@plugins/infra/plugins/runtime-identity/core";
import { REPO_ROOT } from "@plugins/infra/plugins/paths/plugins/repo-root/core";
import { GUARD_SCRIPTS } from "@plugins/framework/plugins/tooling/plugins/guards/plugins/agent-policy/core";
import {
  describeSetupStep,
  ensureAttemptCheckout,
  externalCheckoutState,
  type OnSetupStep,
} from "@plugins/infra/plugins/worktree/server";
import { defineLogSink } from "@plugins/primitives/plugins/log-channels/server";
import type { WorkspaceImpl } from "@plugins/conversations/plugins/workspace/server";
import { assertDirTrusted } from "@plugins/conversations/plugins/workspace/plugins/scratch/core";
import type { Project } from "@plugins/conversations/plugins/workspace/core";
import { repoWorkspacesDir } from "../../data-dirs";
import { repoLaunchFragment } from "./launch-fragment";
import { projectOf } from "@plugins/conversations/plugins/workspace/plugins/repo/plugins/project-runs/machine";

const prepareLog = defineLogSink({
  id: "workspace-repo-prepare",
  description:
    "Repo workspace checkouts: each attempt's git worktree of its project, and where its time went.",
});

// A git worktree of a registered external repository, at
// `<data>/state/repo-workspaces/<attemptId>`, on `claude-web/<attemptId>`
// branched from the repository's `main`. No DB fork, no install, no equin
// build: the repository's own CLAUDE.md is the agent's project context.
export function createRepoWorkspace(deps: {
  assertTrusted: (dir: string) => Promise<void>;
  /** The checkout the agent's guards run from (see `repoLaunchFragment`). */
  guardsRoot: string;
  /** Throws unless the guard scripts under `guardsRoot` are on disk. */
  assertGuards: () => Promise<void>;
  /** The registered project an id names (throws when none does). */
  projectOf: (id: string) => Project;
}): WorkspaceImpl<"repo"> {
  return {
    kind: "repo",

    async root() {
      return repoWorkspacesDir.path;
    },

    // Nothing beside the attempt row: no DB fork.
    async onCommit() {},

    // Idempotent, as the spawn job requires: an existing checkout is
    // converged (a cut-off add is written again), a finished one kept.
    async prepare({ attemptId, path, spec }, { signal, filesReady }) {
      // An untrusted dir holds the session at Claude Code's trust dialog,
      // silently — refuse here (the boot step trusts the root).
      await deps.assertTrusted(path);
      await deps.assertGuards();
      const project = deps.projectOf(spec.project);
      await mkdir(repoWorkspacesDir.path, { recursive: true });
      const steps: string[] = [];
      const onStep: OnSetupStep = (s) => steps.push(describeSetupStep(s));
      const made = await ensureAttemptCheckout(
        project.path,
        attemptId,
        path,
        onStep,
        signal,
      );
      prepareLog.publish(
        `${attemptId}: ${made.source} checkout of ${project.path} at ${path} (${steps.join(", ")})`,
      );
      await filesReady();
    },

    async onFinish() {},

    // The checkout is the whole workspace, and `checkResumable` refuses once
    // it is gone: nothing else is reclaimed.
    async onResume() {},

    launch({ spec }, { conversationId }) {
      return repoLaunchFragment({
        toolPlaces: declaredToolPlaces(deps.projectOf(spec.project)),
        mcpUrl: namespaceUrl(
          runtimeNamespace(),
          endpointPath(mcpRequest, { conversationId }),
          servedGatewayPort(),
        ),
        guardsRoot: deps.guardsRoot,
      });
    },

    async checkResumable({ attemptId, path, spec }) {
      const project = deps.projectOf(spec.project);
      const state = await externalCheckoutState(project.path, path);
      if (state === "complete") return { kind: "ok" };
      return {
        kind: "missing",
        message:
          state === "absent"
            ? `This conversation's checkout of ${project.name} is gone (${path}), so it cannot be resumed. ` +
              `Its branch claude-web/${attemptId} is still in ${project.path}; start a new conversation from the task instead.`
            : `This conversation's checkout of ${project.name} (${path}) was cut off while it was being written, so it cannot be resumed; start a new conversation from the task.`,
      };
    },
  };
}

/**
 * Checked at prepare, before any launch: this backend's checkout must have its
 * guard scripts — a launch must not install hooks that cannot run (a repo
 * agent's guards are the launch's).
 */
async function assertCheckoutGuards(): Promise<void> {
  // No flaw: the guard scripts are files of this backend's checkout that
  // Claude Code runs in another process at hook time — whether a file is on
  // disk has no type, so the launch boundary checks it, loudly.
  for (const rel of Object.values(GUARD_SCRIPTS)) {
    if (!(await exists(join(REPO_ROOT, rel)))) {
      throw new Error(
        `repo launch: guard script missing at ${join(REPO_ROOT, rel)} — refusing to launch an unguarded agent`,
      );
    }
  }
}

export const repoWorkspace = createRepoWorkspace({
  assertTrusted: (dir) => assertDirTrusted(dir),
  guardsRoot: REPO_ROOT,
  assertGuards: assertCheckoutGuards,
  projectOf,
});

/**
 * The folders the user declared for `project`'s tools, each without a
 * trailing slash. One that is not absolute refuses the launch by name: the
 * write list holds whole paths, and a `~/…` or an empty row would otherwise
 * fail deep in the launch with no setting to look at.
 */
export function declaredToolPlaces(project: Project): string[] {
  return project.writePlaces.map(({ path }) => {
    const folder = path.length > 1 ? path.replace(/\/+$/, "") : path;
    if (!folder.startsWith("/"))
      throw new Error(
        `Repository "${project.name}" (Settings → Config → projects → Folders its tools write): "${path}" is not an absolute folder — spell it in full, from /.`,
      );
    return folder;
  });
}
