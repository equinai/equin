import { defineConfig } from "@plugins/config_v2/core";
import { boolField } from "@plugins/fields/plugins/bool/plugins/config/core";

/**
 * The Agent Bash sandbox switch, and its kill switch: read by the launching
 * backend at every agent start, so turning it off takes effect at an agent's
 * next start (a resume included) — never mid-session, since Claude Code reads
 * its sandbox settings once.
 */
export const agentSandboxConfig = defineConfig({
  name: "agent-sandbox",
  fields: {
    enabled: boolField({
      label: "Agent Bash sandbox",
      description:
        "Run the Bash of every worktree agent inside Claude Code's OS sandbox: a command, and everything it starts, can write only to the agent's own places (its worktree, its scratch folder and /tmp, the Agent output folder, the data root, the repository's git folder and tool caches). Reads stay open, and ./equin push runs outside. Applies to agents started or resumed after the change. macOS only: on another system a launch is refused while this is on. Inside the sandbox a script cannot start its own browser (the layout-geometry check, e2e scripts), and ps, pgrep and signals to outside processes do not work.",
      default: false,
    }),
  },
});
