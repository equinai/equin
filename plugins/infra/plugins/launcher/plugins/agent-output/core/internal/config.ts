import { defineConfig } from "@plugins/config_v2/core";
import { dirPathField } from "@plugins/fields/plugins/directory-path/plugins/config/core";

/** The default folder: neutral, since every fork lays its home out its own way. */
export const DEFAULT_AGENT_OUTPUT_FOLDER = "~/equin-agents";

/**
 * Where agents put files meant to last. One folder for the whole machine: the
 * value read is always the main instance's ({@link resolveAgentOutputDir}),
 * so a worktree's own copy of this setting is never what its agents get.
 */
export const agentOutputConfig = defineConfig({
  name: "agent-output",
  fields: {
    folder: dirPathField({
      label: "Agent output folder",
      description:
        "Where agents put files meant to last (films, exports, generated documents), each in a subfolder named after its topic. One folder for the whole machine, read from the main instance's setting and handed to every agent at launch. Not your home folder itself, and not a folder that holds a checkout or sits inside one.",
      default: DEFAULT_AGENT_OUTPUT_FOLDER,
    }),
  },
});
