import { defineConfig } from "@plugins/config_v2/core";
import { promptField } from "@plugins/config_v2/plugins/prompts/core";

/**
 * What every agent is told to do when something refuses it (the
 * `permissions` system-prompt section), edited in Settings → Config. Claude
 * Code's own sandbox notes say the opposite (hand the user the command), so
 * this names that advice and replaces it.
 */
export const permissionPromptsConfig = defineConfig({
  name: "agent-instructions",
  fields: {
    whenRefused: promptField({
      label: "When an agent cannot do something itself",
      description:
        "Told to every agent: ask for a permission instead of giving the user a command to run.",
      default: `Never give the user a command to run, and never leave a step for them to do in a terminal. When your sandbox, main or a machine refuses something the task needs, ask for it with the request_permission tool, then end your turn: the user approves or denies it where they are, and you are resumed with the answer. Ask for the narrowest permission that covers it:

{{permissions}}

This replaces any other instruction you have (Claude Code's own notes on its sandbox included) to tell the user which command to run themselves, or to report a refusal and stop. First check you need it at all: a way that stays inside your sandbox and the project's rules is better. When the user denies it, do not work around it. What no permission can do (type a password, sign in, decide), ask for in plain words, saying exactly what you need.`,
      rows: 12,
      variables: [
        {
          name: "permissions",
          description: "the permissions an agent may ask for, one per line",
        },
      ],
    }),
  },
});
