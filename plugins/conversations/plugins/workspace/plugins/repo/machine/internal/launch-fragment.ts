import type { LaunchFragment } from "@plugins/conversations/plugins/workspace/server";

/**
 * A repo session's launch, beyond the runtime's own options. Pure.
 *
 * - setting sources `user` + `project` + `local`: the checkout is the
 *   repository's own, so its `CLAUDE.md`, `.claude/settings.json` and local
 *   settings load as they would for anyone working in it; the user's own
 *   `~/.claude` applies too.
 * - the app's MCP server for this conversation (`land`, `exit_clean`, the
 *   task tools), not strictly: a repository's own `.mcp.json` servers stay.
 * - guards carried by the launch, rooted at the launching backend's checkout:
 *   the repository has no copy of this app's agent policy, so the launch's
 *   policy hooks are the agent's guards, as for a scratch workspace.
 * - the Agent Bash sandbox, when its switch is on: the standard write list
 *   (the checkout, the repository's git dir, scratch and temp, the output
 *   folder, the tool caches) plus the folders the user declared for this
 *   repository (`writePlaces`). Nothing runs outside it: work lands through
 *   the `land` tool and declared commands through `run_project_command`,
 *   both run by the backend. Measured on a Godot project
 *   (task-1797786288-aqkydx): git and a headless import work inside; the
 *   project's check fails until Godot's data folder is declared.
 */
export function repoLaunchFragment(opts: {
  mcpUrl: string;
  guardsRoot: string;
  /** The project's declared `writePlaces`, absolute. */
  toolPlaces: readonly string[];
}): LaunchFragment {
  return {
    settingSources: ["user", "project", "local"],
    mcpServers: { equin: { type: "http", url: opts.mcpUrl } },
    strictMcpConfig: false,
    guards: { from: "launch", root: opts.guardsRoot },
    settings: {},
    bashSandboxBySwitch: { pushOutside: false, toolPlaces: opts.toolPlaces },
  };
}
