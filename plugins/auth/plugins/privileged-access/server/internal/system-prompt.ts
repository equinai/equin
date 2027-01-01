import { renderConfigPrompt } from "@plugins/config_v2/plugins/prompts/server";
import { SystemPrompt } from "@plugins/conversations/plugins/system-prompt/server";
import { permissionPromptsConfig } from "../../core";
import { listPermissions } from "./permissions";

/** What an agent does when something refuses it: ask, never hand the user a command. */
export const permissionsSection = SystemPrompt.Section({
  id: "permissions",
  label: "Permissions",
  heading: "When you cannot do something yourself",
  followsMandate: false,
  render: () =>
    Promise.resolve(
      renderConfigPrompt(permissionPromptsConfig, "whenRefused", {
        permissions: listPermissions()
          // A noted one is not asked for.
          .filter((p) => p.level !== "noted")
          .map((p) => `- \`${p.id}\`: ${p.summary}`)
          .join("\n"),
      }),
    ),
});
