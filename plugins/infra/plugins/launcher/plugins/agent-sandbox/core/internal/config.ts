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
        "Run the Bash of every agent working in a worktree or in a registered repository inside Claude Code's OS sandbox: a command, and everything it starts, can write only to the agent's own places (its checkout, its scratch folder and the temp folders, the Agent output folder, the data root, the repository's git folder, tool caches, and for a registered repository the folders declared in its entry under projects). Reads stay open, and in a worktree ./equin push runs outside. Applies to agents started or resumed after the change. macOS only: on another system a launch is refused while this is on. Inside the sandbox a script cannot start its own browser (the layout-geometry check, e2e scripts), and ps, pgrep and signals to outside processes do not work.",
      default: false,
    }),
  },
});
